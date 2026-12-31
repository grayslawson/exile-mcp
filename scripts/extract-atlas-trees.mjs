#!/usr/bin/env node
/**
 * Extracts all 7 PoE2 1.0.1.2.3 Atlas passive trees from the pinned
 * repoe-fork/poe2 `Atlas.json` export into `website/public/data/atlas-trees.json`.
 *
 * Usage:
 *   node scripts/extract-atlas-trees.mjs [--input <Atlas.json>] [--out <atlas-trees.json>]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

const SOURCE_VERSION = "1.0.1.2.3";
const REPOE_COMMIT = "b2956487d3a34dfc09f4a6c02b5e8dbb93b1e60d";
const ATLAS_JSON_URL = `https://raw.githubusercontent.com/repoe-fork/poe2/${REPOE_COMMIT}/data/passive_skill_trees/Atlas.json`;
const INT32_MAX = 2147483647;
const BOUNDS_PADDING = 160;

const TREE_SPECS = [
  { key: "core", root: 25703, label: "Core Atlas", maxPoints: 75, accent: "#d6ad60" },
  { key: "abyss", root: 63227, label: "Abyss", maxPoints: 8, accent: "#58d6a3" },
  { key: "breach", root: 5477, label: "Breach", maxPoints: 8, accent: "#e04f7f" },
  { key: "delirium", root: 30679, label: "Delirium", maxPoints: 8, accent: "#a970ff" },
  { key: "expedition", root: 25844, label: "Expedition", maxPoints: 24, accent: "#5ad2c5" },
  { key: "ritual", root: 18887, label: "Ritual", maxPoints: 8, accent: "#f07167" },
  { key: "incursion", root: 14255, label: "Vaal Temple (Incursion)", maxPoints: 8, accent: "#e8bc68" },
];

function parseArgs(argv) {
  let input = process.env.REPOE_ATLAS_JSON || null;
  let out = resolve(ROOT, "website/public/data/atlas-trees.json");
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--input" && argv[i + 1]) {
      input = resolve(process.cwd(), argv[++i]);
    } else if (argv[i] === "--out" && argv[i + 1]) {
      out = resolve(process.cwd(), argv[++i]);
    }
  }
  return { input, out };
}

async function loadAtlasJson(inputPath) {
  if (inputPath) {
    return JSON.parse(readFileSync(inputPath, "utf8"));
  }
  const res = await fetch(ATLAS_JSON_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${ATLAS_JSON_URL}: ${res.status} ${res.statusText}`);
  }
  return JSON.parse(await res.text());
}

/**
 * Strip PoE2 rich-text link tags:
 *   [Tag|Display Text] -> Display Text
 *   [Tag] -> Tag
 */
function cleanStatText(lines) {
  if (!Array.isArray(lines)) return [];
  const out = [];
  for (const raw of lines) {
    if (typeof raw !== "string") continue;
    const cleaned = raw
      .replace(/\[[^\]|]+\|([^\]]+)\]/g, "$1")
      .replace(/\[([^\]]+)\]/g, "$1")
      .replace(/\r\n/g, "\n")
      .trim();
    if (cleaned.length > 0) out.push(cleaned);
  }
  return out;
}

function classifyNode(hash, rootHash, passive) {
  if (hash === rootHash) return "start";
  if (passive.is_keystone) return "keystone";
  if (passive.is_notable) return "notable";
  return "small";
}

function extractTrees(data) {
  const orbitRadii = Array.isArray(data.orbit_radii) ? data.orbit_radii : [];
  const skillsPerOrbit = Array.isArray(data.skills_per_orbit) ? data.skills_per_orbit : [];
  const passives = data.passives || {};
  const groups = Array.isArray(data.groups) ? data.groups : [];

  // Map every placed node to its computed coordinates and outgoing connections.
  const placed = new Map();
  const adj = new Map();
  const rawEdges = [];

  for (const g of groups) {
    if (!g || !Array.isArray(g.passives)) continue;
    for (const np of g.passives) {
      const hash = Number(np.hash);
      const radiusIdx = Number(np.radius) || 0;
      const r = orbitRadii[radiusIdx] || 0;
      const count = skillsPerOrbit[radiusIdx] || 1;
      const posCw = Number(np.position_clockwise) || 0;
      const angle = (2 * Math.PI * posCw) / count;
      const x = Math.round(g.x + r * Math.sin(angle));
      const y = Math.round(g.y - r * Math.cos(angle));

      placed.set(hash, { hash, x, y });
      if (!adj.has(hash)) adj.set(hash, new Set());

      const conns = Array.isArray(np.connections) ? np.connections : [];
      const splines = Array.isArray(np.splines) ? np.splines : [];
      for (let i = 0; i < conns.length; i++) {
        const to = Number(conns[i]);
        const spRaw = splines[i] ?? 0;
        const splineOrbit = spRaw === INT32_MAX ? 0 : Number(spRaw) || 0;

        adj.get(hash).add(to);
        if (!adj.has(to)) adj.set(to, new Set());
        adj.get(to).add(hash);

        rawEdges.push([hash, to, splineOrbit]);
      }
    }
  }

  // Deduplicate undirected edges while preserving source direction for arc sweep sign.
  const edgeMap = new Map();
  for (const [from, to, splineOrbit] of rawEdges) {
    if (from === to) continue;
    const a = Math.min(from, to);
    const b = Math.max(from, to);
    const key = `${a}:${b}`;
    if (!edgeMap.has(key)) {
      edgeMap.set(key, [from, to, splineOrbit]);
    } else if (edgeMap.get(key)[2] === 0 && splineOrbit !== 0) {
      edgeMap.set(key, [from, to, splineOrbit]);
    }
  }

  const allVisited = new Set();
  const trees = {};
  let totalSelectorKeystones = 0;
  let totalVariantChoices = 0;
  let totalMissingNonStartStats = 0;

  for (const spec of TREE_SPECS) {
    if (!placed.has(spec.root)) {
      throw new Error(`Root hash ${spec.root} (${spec.key}) not found in Atlas.json placements`);
    }

    // BFS from subtree root
    const visited = new Set([spec.root]);
    const queue = [spec.root];
    while (queue.length > 0) {
      const cur = queue.shift();
      const neighbors = adj.get(cur);
      if (!neighbors) continue;
      for (const nxt of neighbors) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }

    const sortedHashes = [...visited].sort((a, b) => a - b);
    const nodes = {};
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let treeSelectors = 0;
    let treeVariants = 0;
    let treeMissingStats = 0;

    for (const hash of sortedHashes) {
      if (allVisited.has(hash)) {
        throw new Error(`Node ${hash} belongs to multiple Atlas subtrees (duplicate in ${spec.key})`);
      }
      allVisited.add(hash);

      const pos = placed.get(hash);
      if (!pos) {
        throw new Error(`Node ${hash} in ${spec.key} has no placement coordinates`);
      }
      const pd = passives[String(hash)];
      if (!pd) {
        throw new Error(`Node ${hash} in ${spec.key} missing from passives table`);
      }

      if (pos.x < minX) minX = pos.x;
      if (pos.y < minY) minY = pos.y;
      if (pos.x > maxX) maxX = pos.x;
      if (pos.y > maxY) maxY = pos.y;

      const type = classifyNode(hash, spec.root, pd);
      const stats = cleanStatText(pd.stat_text);
      if (type !== "start" && stats.length === 0) {
        treeMissingStats++;
        totalMissingNonStartStats++;
      }

      const nodeObj = {
        hash,
        name: type === "start" ? `${spec.label} Start` : (pd.name || String(hash)),
        type,
        x: pos.x,
        y: pos.y,
        stats,
      };
      if (pd.is_free) {
        nodeObj.free = true;
      }

      if (Array.isArray(pd.variants) && pd.variants.length > 0) {
        const variants = [];
        for (const vh of pd.variants) {
          const vp = passives[String(vh)];
          if (!vp) {
            throw new Error(`Variant ${vh} for node ${hash} (${pd.name}) missing from passives table`);
          }
          variants.push({
            id: vp.id || String(vh),
            name: vp.name || String(vh),
            stats: cleanStatText(vp.stat_text),
          });
        }
        nodeObj.variants = variants;
        treeSelectors++;
        treeVariants += variants.length;
        totalSelectorKeystones++;
        totalVariantChoices += variants.length;
      }

      nodes[String(hash)] = nodeObj;
    }

    const edges = [];
    for (const [from, to, splineOrbit] of edgeMap.values()) {
      if (visited.has(from) && visited.has(to)) {
        edges.push([from, to, splineOrbit]);
      }
    }
    edges.sort((e1, e2) => e1[0] - e2[0] || e1[1] - e2[1]);

    trees[spec.key] = {
      key: spec.key,
      label: spec.label,
      root: spec.root,
      maxPoints: spec.maxPoints,
      accent: spec.accent,
      bounds: {
        minX: minX - BOUNDS_PADDING,
        minY: minY - BOUNDS_PADDING,
        maxX: maxX + BOUNDS_PADDING,
        maxY: maxY + BOUNDS_PADDING,
      },
      nodeCount: sortedHashes.length,
      edgeCount: edges.length,
      nodes,
      edges,
    };

    console.log(
      `  ${spec.key.padEnd(11)} root=${String(spec.root).padEnd(6)} nodes=${String(sortedHashes.length).padStart(3)} edges=${String(edges.length).padStart(3)} selectors=${String(treeSelectors).padStart(2)} variants=${String(treeVariants).padStart(2)} missingStats=${treeMissingStats}`,
    );
  }

  const orphans = [...placed.keys()].filter((h) => !allVisited.has(h));
  if (orphans.length > 0) {
    throw new Error(`Found ${orphans.length} orphan placed nodes: ${orphans.slice(0, 10).join(", ")}`);
  }
  if (totalMissingNonStartStats > 0) {
    throw new Error(`Found ${totalMissingNonStartStats} non-start nodes missing stat_text`);
  }

  return {
    output: {
      version: SOURCE_VERSION,
      source: ATLAS_JSON_URL,
      orbitRadii,
      trees,
    },
    stats: {
      treeCount: TREE_SPECS.length,
      placedNodes: placed.size,
      visitedNodes: allVisited.size,
      orphans: orphans.length,
      selectorKeystones: totalSelectorKeystones,
      variantChoices: totalVariantChoices,
      missingNonStartStats: totalMissingNonStartStats,
    },
  };
}

async function main() {
  const { input, out } = parseArgs(process.argv.slice(2));
  console.log(`Loading Atlas.json from ${input || ATLAS_JSON_URL} ...`);
  const data = await loadAtlasJson(input);
  const { output, stats } = extractTrees(data);

  mkdirSync(dirname(out), { recursive: true });
  const json = JSON.stringify(output);
  writeFileSync(out, json, "utf8");

  console.log(
    `Verified: ${stats.treeCount} trees, ${stats.visitedNodes}/${stats.placedNodes} placed nodes, ${stats.orphans} orphans, ${stats.selectorKeystones} selector keystones (${stats.variantChoices} variants), ${stats.missingNonStartStats} missing non-start stats.`,
  );
  console.log(`Wrote ${out} (${json.length} bytes / ${(json.length / 1024).toFixed(1)} KiB).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
