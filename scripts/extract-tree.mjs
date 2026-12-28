#!/usr/bin/env node
/**
 * Extracts a compact PoE2 1.0 passive tree index from Path of Building (PoE2)
 * `TreeData/1_0/tree.lua` into `data/tree-1.0.json.gz`.
 *
 * Usage:
 *   node scripts/extract-tree.mjs [--input <path/to/tree.lua>] [--repoe-tree <Default.json>] [--out <path/to/tree-1.0.json.gz>]
 *
 * PoB `tree.lua` drops image-only nodes and the quest-reward passives (free, not drawn on the graph).
 * Those come from the pinned repoe-fork/poe2 export of GGG's tree (`passive_skill_trees/Default.json`),
 * downloaded (or read from --repoe-tree / REPOE_TREE_JSON) and merged in. Small nodes keep name + stats.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

const REPOE_REPO = "https://github.com/repoe-fork/poe2";
const REPOE_COMMIT = "7e93110c833f3308300521bae822862e9f1c1c44";
const REPOE_TREE_URL = `https://raw.githubusercontent.com/repoe-fork/poe2/${REPOE_COMMIT}/data/passive_skill_trees/Default.json`;

// Quest-reward stat ids have no English stat description in the export; plain templates cover all of them.
const QUEST_STAT_TEXT = {
  base_spirit: "+# to Spirit",
  base_maximum_life: "+# to maximum Life",
  "maximum_life_+%": "#% increased maximum Life",
  "maximum_mana_+%": "#% increased maximum Mana",
  "base_cold_damage_resistance_%": "+#% to Cold Resistance",
  "base_fire_damage_resistance_%": "+#% to Fire Resistance",
  "base_lightning_damage_resistance_%": "+#% to Lightning Resistance",
  "base_resist_all_elements_%": "+#% to all Elemental Resistances",
};
function questStatLines(stats) {
  return Object.entries(stats || {}).map(([id, v]) =>
    QUEST_STAT_TEXT[id] ? QUEST_STAT_TEXT[id].replace("#", String(v)) : `${id}: ${v}`,
  );
}

async function loadRepoeTree(path) {
  if (path) return JSON.parse(readFileSync(path, "utf8"));
  const res = await fetch(REPOE_TREE_URL);
  if (!res.ok) throw new Error(`Failed to fetch ${REPOE_TREE_URL}: ${res.status}`);
  return JSON.parse(await res.text());
}

function parseArgs(argv) {
  let input = process.env.POB2_TREE_LUA;
  let repoeTree = process.env.REPOE_TREE_JSON;
  let out = resolve(ROOT, "data/tree-1.0.json.gz");
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--input" && argv[i + 1]) {
      input = argv[++i];
    } else if (argv[i] === "--repoe-tree" && argv[i + 1]) {
      repoeTree = resolve(process.cwd(), argv[++i]);
    } else if (argv[i] === "--out" && argv[i + 1]) {
      out = resolve(process.cwd(), argv[++i]);
    }
  }
  if (!input) {
    const appData = process.env.APPDATA || join(process.env.USERPROFILE || process.env.HOME || "", "AppData", "Roaming");
    const candidates = [
      join(appData, "Path of Building Community (PoE2)", "TreeData", "1_0", "tree.lua"),
      join(process.env.HOME || "", ".local", "share", "Path of Building Community (PoE2)", "TreeData", "1_0", "tree.lua"),
    ];
    input = candidates.find((p) => p && existsSync(p)) || candidates[0];
  }
  return { input, out, repoeTree };
}

/**
 * Minimal deterministic recursive-descent Lua table literal parser for PoB `tree.lua`.
 */
function parseLuaTableFile(source) {
  let pos = 0;
  const len = source.length;

  function skipWsAndComments() {
    while (pos < len) {
      const ch = source.charCodeAt(pos);
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
        pos++;
        continue;
      }
      if (ch === 45 && source.charCodeAt(pos + 1) === 45) {
        // Lua comment
        pos += 2;
        if (source.charCodeAt(pos) === 91 && source.charCodeAt(pos + 1) === 91) {
          pos += 2;
          const endIdx = source.indexOf("]]", pos);
          pos = endIdx >= 0 ? endIdx + 2 : len;
        } else {
          while (pos < len && source.charCodeAt(pos) !== 10) pos++;
        }
        continue;
      }
      break;
    }
  }

  function parseString() {
    const quote = source[pos++];
    let out = "";
    while (pos < len) {
      const ch = source[pos++];
      if (ch === quote) return out;
      if (ch === "\\") {
        const next = source[pos++];
        if (next === "n") out += "\n";
        else if (next === "r") out += "\r";
        else if (next === "t") out += "\t";
        else if (next === "\\" || next === '"' || next === "'") out += next;
        else if (next >= "0" && next <= "9") {
          let digits = next;
          if (source[pos] >= "0" && source[pos] <= "9") digits += source[pos++];
          if (source[pos] >= "0" && source[pos] <= "9") digits += source[pos++];
          out += String.fromCharCode(Number(digits));
        } else {
          out += next;
        }
      } else {
        out += ch;
      }
    }
    throw new Error("Unterminated Lua string");
  }

  function parseNumber() {
    const start = pos;
    if (source[pos] === "-") pos++;
    if (source[pos] === "0" && (source[pos + 1] === "x" || source[pos + 1] === "X")) {
      pos += 2;
      while (pos < len && /[0-9a-fA-F]/.test(source[pos])) pos++;
      return Number(source.slice(start, pos));
    }
    while (pos < len && /[0-9.]/.test(source[pos])) pos++;
    if (source[pos] === "e" || source[pos] === "E") {
      pos++;
      if (source[pos] === "+" || source[pos] === "-") pos++;
      while (pos < len && /[0-9]/.test(source[pos])) pos++;
    }
    return Number(source.slice(start, pos));
  }

  function parseIdent() {
    const start = pos;
    while (pos < len && /[A-Za-z0-9_]/.test(source[pos])) pos++;
    return source.slice(start, pos);
  }

  function parseValue() {
    skipWsAndComments();
    const ch = source[pos];
    if (ch === "{") return parseTable();
    if (ch === '"' || ch === "'") return parseString();
    if (ch === "-" || (ch >= "0" && ch <= "9")) return parseNumber();
    const ident = parseIdent();
    if (ident === "true") return true;
    if (ident === "false") return false;
    if (ident === "nil") return null;
    throw new Error(`Unexpected token "${ident}" at offset ${pos}`);
  }

  function parseTable() {
    pos++; // '{'
    const map = {};
    let arrayIdx = 1;
    let isArrayLike = true;
    let hasEntries = false;

    while (pos < len) {
      skipWsAndComments();
      if (source[pos] === "}") {
        pos++;
        if (!hasEntries) return {};
        if (isArrayLike) {
          const arr = [];
          for (let i = 1; i < arrayIdx; i++) arr.push(map[i]);
          return arr;
        }
        return map;
      }

      hasEntries = true;
      let key;
      if (source[pos] === "[") {
        pos++;
        skipWsAndComments();
        key = source[pos] === '"' || source[pos] === "'" ? parseString() : parseNumber();
        skipWsAndComments();
        if (source[pos] !== "]") throw new Error(`Expected ']' at offset ${pos}`);
        pos++;
        skipWsAndComments();
        if (source[pos] !== "=") throw new Error(`Expected '=' at offset ${pos}`);
        pos++;
        if (typeof key === "number" && key === arrayIdx) {
          arrayIdx++;
        } else {
          isArrayLike = false;
        }
      } else {
        // Look ahead for `ident =`
        const saved = pos;
        const ch = source[pos];
        if ((ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z") || ch === "_") {
          const ident = parseIdent();
          skipWsAndComments();
          if (source[pos] === "=" && ident !== "true" && ident !== "false" && ident !== "nil") {
            pos++;
            key = ident;
            isArrayLike = false;
          } else {
            pos = saved;
          }
        }
        if (key === undefined) {
          key = arrayIdx++;
        }
      }

      const val = parseValue();
      map[key] = val;

      skipWsAndComments();
      if (source[pos] === "," || source[pos] === ";") {
        pos++;
      }
    }
    throw new Error("Unterminated Lua table");
  }

  skipWsAndComments();
  if (source.startsWith("return", pos)) {
    pos += 6;
  }
  return parseValue();
}

function toStringArray(stats) {
  if (!stats) return undefined;
  const arr = Array.isArray(stats) ? stats : Object.values(stats);
  const cleaned = arr.filter((s) => typeof s === "string" && s.trim().length > 0);
  return cleaned.length > 0 ? cleaned : undefined;
}

async function main() {
  const { input, out, repoeTree } = parseArgs(process.argv.slice(2));
  if (!existsSync(input)) {
    console.error(`tree.lua not found at: ${input}`);
    process.exit(1);
  }

  console.log(`Parsing ${input}...`);
  const raw = readFileSync(input, "utf8");
  const tree = parseLuaTableFile(raw);

  const classes = {};
  const rawClasses = Array.isArray(tree.classes) ? tree.classes : Object.values(tree.classes || {});
  for (const cls of rawClasses) {
    if (!cls || typeof cls !== "object" || !cls.name) continue;
    const ascList = Array.isArray(cls.ascendancies)
      ? cls.ascendancies
      : Object.values(cls.ascendancies || {});
    classes[cls.name] = {
      integerId: Number(cls.integerId ?? 0),
      ascendancies: ascList.map((a) => a?.name).filter((n) => typeof n === "string"),
    };
  }

  const rawGroups = tree.groups || {};
  const constants = tree.constants || {};
  const orbitRadii = Array.isArray(constants.orbitRadii)
    ? constants.orbitRadii
    : Object.values(constants.orbitRadii || {});
  const skillsPerOrbit = Array.isArray(constants.skillsPerOrbit)
    ? constants.skillsPerOrbit
    : Object.values(constants.skillsPerOrbit || {});
  const orbitAnglesByOrbit = Array.isArray(constants.orbitAnglesByOrbit)
    ? constants.orbitAnglesByOrbit
    : Object.values(constants.orbitAnglesByOrbit || {});

  // Exact PoB2 PassiveTree:ProcessNode polar formula:
  //   angle = orbitAnglesByOrbit[orbit + 1][orbitIndex + 1] (1-based in Lua, 0-based in JS)
  //   x = group.x + sin(angle) * orbitRadii[orbit + 1]
  //   y = group.y - cos(angle) * orbitRadii[orbit + 1]
  // Stored as quantized integers (tree coordinates span ~[-25000, 25000]).
  function computeNodeCoords(node) {
    if (node.group === undefined || node.group === null) return null;
    const groupId = Number(node.group);
    const group = rawGroups[String(node.group)] ?? (Array.isArray(rawGroups) ? rawGroups[groupId - 1] : undefined);
    if (!group || typeof group.x !== "number" || typeof group.y !== "number") return null;
    const orbit = Number(node.orbit ?? 0);
    const orbitIndex = Number(node.orbitIndex ?? 0);
    const radius = Number(orbitRadii[orbit] ?? 0);
    const anglesRow = orbitAnglesByOrbit[orbit];
    const anglesArr = Array.isArray(anglesRow) ? anglesRow : anglesRow ? Object.values(anglesRow) : null;
    let angle = 0;
    if (anglesArr && typeof anglesArr[orbitIndex] === "number") {
      angle = anglesArr[orbitIndex];
    } else {
      const perOrbit = Number(skillsPerOrbit[orbit] ?? 1) || 1;
      angle = (2 * Math.PI * orbitIndex) / perOrbit;
    }
    const x = Math.round(group.x + Math.sin(angle) * radius);
    const y = Math.round(group.y - Math.cos(angle) * radius);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return {
      x,
      y,
      g: Number.isFinite(groupId) ? groupId : undefined,
      orb: Number.isFinite(orbit) ? orbit : undefined,
      gx: Math.round(group.x),
      gy: Math.round(group.y),
    };
  }

  const rawNodes = tree.nodes || {};
  const nodeEntries = Object.entries(rawNodes);
  const nodes = {};
  const groups = {};
  const curvedEdges = {};
  const smallNodeIds = [];
  const classStartIds = [];
  const adjSets = new Map();

  function recordGroupCoords(coords) {
    if (!coords) return {};
    const out = { x: coords.x, y: coords.y };
    if (coords.g !== undefined && coords.orb !== undefined && coords.orb > 0) {
      out.g = coords.g;
      out.orb = coords.orb;
      const gk = String(coords.g);
      if (!groups[gk]) {
        groups[gk] = [coords.gx, coords.gy];
      }
    }
    return out;
  }

  const validNodeSet = new Set();
  for (const [idStr, node] of nodeEntries) {
    const id = Number(idStr);
    if (!Number.isFinite(id) || id <= 0 || !node || typeof node !== "object") continue;
    if (node.isOnlyImage) continue;
    validNodeSet.add(id);
  }

  for (const [idStr, node] of nodeEntries) {
    const id = Number(idStr);
    if (!validNodeSet.has(id)) continue;

    if (node.classesStart) {
      classStartIds.push(id);
    }

    const conns = Array.isArray(node.connections)
      ? node.connections
      : Object.values(node.connections || {});
    for (const c of conns) {
      const targetId = Number(c && typeof c === "object" ? c.id : c);
      if (!Number.isFinite(targetId) || targetId <= 0 || targetId === id || !validNodeSet.has(targetId)) {
        continue;
      }
      const tgtNode = rawNodes[String(targetId)];
      if (!tgtNode || tgtNode.isOnlyImage) continue;
      // Keep main tree and ascendancy graphs clean: if both belong to different ascendancies, skip
      const ascA = typeof node.ascendancyName === "string" ? node.ascendancyName : "";
      const ascB = typeof tgtNode.ascendancyName === "string" ? tgtNode.ascendancyName : "";
      if (ascA && ascB && ascA !== ascB) continue;

      if (!adjSets.has(id)) adjSets.set(id, new Set());
      if (!adjSets.has(targetId)) adjSets.set(targetId, new Set());
      adjSets.get(id).add(targetId);
      adjSets.get(targetId).add(id);

      const connOrbit = c && typeof c === "object" ? Number(c.orbit ?? 0) : 0;
      if (
        Number.isInteger(connOrbit) &&
        connOrbit !== 0 &&
        Math.abs(connOrbit) < orbitRadii.length &&
        Number(orbitRadii[Math.abs(connOrbit)] ?? 0) > 0
      ) {
        const lo = id < targetId ? id : targetId;
        const hi = id < targetId ? targetId : id;
        const canonicalOrb = id < targetId ? connOrbit : -connOrbit;
        const eKey = `${lo}:${hi}`;
        if (curvedEdges[eKey] === undefined) {
          curvedEdges[eKey] = canonicalOrb;
        }
      }
    }

    const isNotable = Boolean(node.isNotable);
    const isKeystone = Boolean(node.isKeystone);
    const ascendancyName = typeof node.ascendancyName === "string" ? node.ascendancyName : undefined;
    const isJewelSocket = Boolean(node.isJewelSocket || node.containJewelSocket || node.aliasPassiveSocket);

    const coords = computeNodeCoords(node);
    const coordFields = recordGroupCoords(coords);

    if (!isNotable && !isKeystone && !ascendancyName && !isJewelSocket) {
      smallNodeIds.push(id);
      const smallStats = toStringArray(node.stats);
      nodes[String(id)] = {
        n: String(node.name || ""),
        k: "small",
        ...coordFields,
        ...(smallStats ? { s: smallStats } : {}),
      };
      // PoB 0.27+ ships the quest-reward passives itself; mark them like the RePoE-merged ones below.
      if (node.isQuestReward) Object.assign(nodes[String(id)], { fa: 1, q: 1 });
      continue;
    }

    let kind = "small";
    if (isKeystone) kind = "keystone";
    else if (isJewelSocket && !ascendancyName) kind = "jewel";
    else if (ascendancyName) kind = "ascendancy";
    else if (isNotable) kind = "notable";

    const compact = {
      n: String(node.name || ""),
      k: kind,
      ...coordFields,
    };
    if (ascendancyName) compact.a = ascendancyName;
    if (isNotable && ascendancyName) compact.nb = 1;
    if (node.isAscendancyStart) compact.as = 1;
    if (node.isFreeAllocate) compact.fa = 1;
    if (node.isMultipleChoiceOption) compact.mc = 1;
    if (node.isMultipleChoiceVariant) compact.mv = 1;
    if (isJewelSocket) compact.js = 1;

    const stats = toStringArray(node.stats);
    if (stats) compact.s = stats;

    if (node.isSwitchable && node.options && !Array.isArray(node.options)) {
      const opts = {};
      for (const [optKey, optVal] of Object.entries(node.options)) {
        if (!optVal || typeof optVal !== "object") continue;
        // PoB omits the name when an option only swaps ascendancy (Lich -> Abyssal Lich): keep the node's.
        const oEntry = { n: String(optVal.name || node.name || "") };
        if (typeof optVal.ascendancyName === "string") oEntry.a = optVal.ascendancyName;
        const oStats = toStringArray(optVal.stats);
        if (oStats) oStats.length && (oEntry.s = oStats);
        opts[optKey] = oEntry;
      }
      if (Object.keys(opts).length > 0) compact.o = opts;
    }

    if (node.isMultipleChoiceVariant && node.options) {
      const optList = Array.isArray(node.options) ? node.options : Object.values(node.options);
      const variants = [];
      for (const v of optList) {
        if (!v || typeof v !== "object") continue;
        const vEntry = { n: String(v.name || "") };
        if (typeof v.effectId === "number") vEntry.eid = v.effectId;
        const vStats = toStringArray(v.stats);
        if (vStats) vEntry.s = vStats;
        variants.push(vEntry);
      }
      if (variants.length > 0) compact.v = variants;
    }

    nodes[String(id)] = compact;
  }

  // Quest-reward passives (free, off-graph) that PoB omits; every other missing node is image-only/unused.
  const repoe = await loadRepoeTree(repoeTree);
  let questCount = 0;
  for (const p of Object.values(repoe.passives || {})) {
    if (!/^QuestFlagReward/.test(p.id) || nodes[String(p.hash)]) continue;
    const stats = questStatLines(p.stats);
    nodes[String(p.hash)] = { n: p.name, k: "small", fa: 1, q: 1, ...(stats.length ? { s: stats } : {}) };
    smallNodeIds.push(p.hash);
    questCount++;
  }

  smallNodeIds.sort((a, b) => a - b);
  classStartIds.sort((a, b) => a - b);

  const adj = {};
  const sortedAdjIds = [...adjSets.keys()].sort((a, b) => a - b);
  for (const id of sortedAdjIds) {
    adj[String(id)] = [...adjSets.get(id)].sort((a, b) => a - b);
  }

  const pobDir = resolve(dirname(input), "..", "..");
  const pobVersion = existsSync(join(pobDir, "manifest.xml"))
    ? (readFileSync(join(pobDir, "manifest.xml"), "utf8").match(/<Version[^>]*number="([^"]+)"/) || [])[1]
    : undefined;
  const sortedGroups = {};
  for (const gk of Object.keys(groups).sort((a, b) => Number(a) - Number(b))) {
    sortedGroups[gk] = groups[gk];
  }
  const sortedCurvedEdges = {};
  for (const ek of Object.keys(curvedEdges).sort()) {
    sortedCurvedEdges[ek] = curvedEdges[ek];
  }

  const pack = {
    version: "1_0",
    sourceVersion: pobVersion ? `PoB2 ${pobVersion}` : "PoB2 (unknown version)",
    fetchedAt: new Date().toISOString().slice(0, 10),
    source: {
      pob: `PathOfBuilding-PoE2 TreeData/1_0/tree.lua${pobVersion ? ` (v${pobVersion})` : ""}`,
      quest_nodes: { url: REPOE_REPO, commit: REPOE_COMMIT, file: "data/passive_skill_trees/Default.json" },
      generated: new Date().toISOString().slice(0, 10),
    },
    nodeCount: nodeEntries.length,
    orbitRadii: orbitRadii.map((r) => Number(r ?? 0)),
    groups: sortedGroups,
    curvedEdges: sortedCurvedEdges,
    classes,
    nodes,
    smallNodeIds,
    classStartIds,
    adj,
  };

  // Spot checks against PoE2 1.0 tree invariants
  const spotChecks = [
    ["42781", (n) => n?.n === "Clean Shot" && n?.o?.Huntress?.n === "Stalk and Leap"],
    ["30695", (n) => n?.n === "Vile Wounds" && n?.o?.Huntress?.n === "Eagle Eye"],
    ["30", (n) => n?.n === "Gathering Winds" && n?.a === "Deadeye" && typeof n?.x === "number" && typeof n?.y === "number"],
    ["55193", (n) => n?.n === "Subterfuge Mask" && n?.k === "notable" && typeof n?.x === "number" && typeof n?.y === "number"],
    ["17788", (n) => n?.n === "Crystalline Phylactery" && n?.js === 1],
    ["11184", (n) => n?.n === "Zarokh's Gift" && n?.js === 1],
  ];
  for (const [id, check] of spotChecks) {
    if (!check(nodes[id])) {
      throw new Error(`Spot check failed for node #${id}: ${JSON.stringify(nodes[id])}`);
    }
  }
  if (!Array.isArray(adj["55193"]) || adj["55193"].length === 0) {
    throw new Error("Spot check failed: node #55193 missing adjacency edges");
  }

  const json = JSON.stringify(pack);
  const gz = gzipSync(Buffer.from(json, "utf8"), { level: 9 });
  if (gz.byteLength >= 260 * 1024) {
    throw new Error(`Bundled tree gzipped size (${gz.byteLength} B) exceeds 260 KB budget!`);
  }

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, gz);

  console.log(
    `Extracted ${Object.keys(nodes).length} nodes, ${Object.keys(sortedGroups).length} orbital groups, ${Object.keys(sortedCurvedEdges).length} curved edges (${smallNodeIds.length} small, ${Object.values(nodes).filter((n) => n.q).length} quest-reward, ${questCount} from RePoE) (${nodeEntries.length} total).`,
  );
  console.log(`Wrote ${out} (${json.length} B raw / ${gz.byteLength} B gzipped)`);
}

await main();
