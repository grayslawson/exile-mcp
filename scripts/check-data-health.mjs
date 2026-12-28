#!/usr/bin/env node
/**
 * Unified offline data structural & graph-health gate for exile-mcp.
 *
 * Validates bundled data files in <rootDir>/data/:
 *   - tree-1.0.json.gz (adjacency validity, symmetry, classStartIds, BFS reachability)
 *   - mod-pools-1.0.json.gz (tier weights, text, side, ilvl, group)
 *   - entities-1.0.json.gz (names, levelStats, area references)
 *   - skill-scaling-1.0.json (optional: row widths, strictly increasing integer levels)
 *
 * Usage:
 *   node scripts/check-data-health.mjs
 *   node scripts/check-data-health.mjs --json
 *   node scripts/check-data-health.mjs --root /path/to/repo
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const DEFAULT_ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const MAX_SAMPLE_ERRORS = 20;
const MAX_UNREACHABLE_MAIN_TREE_RATIO = 0.01;
const LEVEL_STAT_FIELDS = ["life", "armour", "evasion", "accuracy", "damage"];

function readJsonFile(filePath) {
  const raw = readFileSync(filePath);
  const text = filePath.endsWith(".gz") ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");
  return JSON.parse(text);
}

function pushSample(list, msg) {
  if (list.length < MAX_SAMPLE_ERRORS) {
    list.push(msg);
  }
}

function checkTree(dataDir) {
  const filePath = join(dataDir, "tree-1.0.json.gz");
  const errors = [];
  const warnings = [];
  if (!existsSync(filePath)) {
    return {
      status: "fail",
      errors: [`Missing required file: ${filePath}`],
      warnings,
    };
  }

  let tree;
  try {
    tree = readJsonFile(filePath);
  } catch (err) {
    return {
      status: "fail",
      errors: [`Failed to parse tree-1.0.json.gz: ${err instanceof Error ? err.message : String(err)}`],
      warnings,
    };
  }

  const nodes = tree?.nodes;
  const adj = tree?.adj;
  if (!nodes || typeof nodes !== "object" || Array.isArray(nodes)) {
    errors.push("tree-1.0.json.gz: missing or invalid 'nodes' object.");
  }
  if (!adj || typeof adj !== "object" || Array.isArray(adj)) {
    errors.push("tree-1.0.json.gz: missing or invalid 'adj' object.");
  }
  if (errors.length > 0) {
    return { status: "fail", errors, warnings };
  }

  const nodeIds = Object.keys(nodes);
  if (nodeIds.length === 0) {
    errors.push("tree-1.0.json.gz: 'nodes' is empty.");
    return { status: "fail", errors, warnings };
  }

  // Adjacency validity & symmetry
  let missingAdjKeys = 0;
  let missingNeighbors = 0;
  let asymmetricEdges = 0;
  let selfLoops = 0;
  const adjSets = new Map();

  for (const [id, nbrs] of Object.entries(adj)) {
    if (!Object.prototype.hasOwnProperty.call(nodes, id)) {
      missingAdjKeys += 1;
      pushSample(errors, `tree: adj key "${id}" does not exist in nodes.`);
      continue;
    }
    if (!Array.isArray(nbrs)) {
      errors.push(`tree: adj["${id}"] is not an array.`);
      continue;
    }
    const set = new Set();
    for (const nb of nbrs) {
      const nbKey = String(nb);
      set.add(nbKey);
      if (nbKey === id) {
        selfLoops += 1;
        pushSample(errors, `tree: self-loop on node "${id}".`);
      }
      if (!Object.prototype.hasOwnProperty.call(nodes, nbKey)) {
        missingNeighbors += 1;
        pushSample(errors, `tree: adj["${id}"] references missing node "${nbKey}".`);
      }
    }
    adjSets.set(id, set);
  }

  for (const [id, nbrSet] of adjSets.entries()) {
    for (const nbKey of nbrSet) {
      if (!Object.prototype.hasOwnProperty.call(nodes, nbKey)) continue;
      const rev = adjSets.get(nbKey);
      if (!rev || !rev.has(id)) {
        asymmetricEdges += 1;
        pushSample(errors, `tree: asymmetric edge "${id}" -> "${nbKey}" (missing reverse edge).`);
      }
    }
  }

  // classStartIds validity
  const rawStarts = Array.isArray(tree.classStartIds)
    ? tree.classStartIds
    : tree.classStartIds && typeof tree.classStartIds === "object"
      ? Object.values(tree.classStartIds)
      : [];
  const startIds = rawStarts.map(String);
  let invalidStarts = 0;
  if (startIds.length === 0) {
    errors.push("tree: 'classStartIds' is missing or empty.");
  } else {
    for (const s of startIds) {
      if (!Object.prototype.hasOwnProperty.call(nodes, s)) {
        invalidStarts += 1;
        pushSample(errors, `tree: classStartId "${s}" does not exist in nodes.`);
      }
    }
  }

  // BFS reachability from class start nodes
  const visited = new Set();
  const queue = [];
  for (const s of startIds) {
    if (Object.prototype.hasOwnProperty.call(nodes, s) && !visited.has(s)) {
      visited.add(s);
      queue.push(s);
    }
  }
  for (let i = 0; i < queue.length; i += 1) {
    const cur = queue[i];
    const nbrSet = adjSets.get(cur);
    if (!nbrSet) continue;
    for (const nbKey of nbrSet) {
      if (Object.prototype.hasOwnProperty.call(nodes, nbKey) && !visited.has(nbKey)) {
        visited.add(nbKey);
        queue.push(nbKey);
      }
    }
  }

  // Exclude quest nodes (q === 1), ascendancy nodes (k === "ascendancy" or `a` set),
  // and degree-0 off-tree jewel sockets (e.g. Sinister Jewel Socket / Zarokh's Gift).
  let questExcluded = 0;
  let ascendancyExcluded = 0;
  let offTreeJewelsExcluded = 0;
  let mainTreeCount = 0;
  let unreachableAll = 0;
  let unreachableMainTree = 0;
  const unreachableMainSamples = [];

  for (const id of nodeIds) {
    const node = nodes[id];
    const deg = adjSets.get(id)?.size ?? 0;
    const isQuest = Boolean(node?.q);
    const isAscendancy = node?.k === "ascendancy" || Boolean(node?.a);
    const isOffTreeJewel = node?.k === "jewel" && deg === 0;
    const reachable = visited.has(id);

    if (!reachable) unreachableAll += 1;

    if (isQuest) {
      questExcluded += 1;
      continue;
    }
    if (isAscendancy) {
      ascendancyExcluded += 1;
      continue;
    }
    if (isOffTreeJewel) {
      offTreeJewelsExcluded += 1;
      continue;
    }

    mainTreeCount += 1;
    if (!reachable) {
      unreachableMainTree += 1;
      if (unreachableMainSamples.length < 10) {
        unreachableMainSamples.push(`${id} (${node?.n ?? "unnamed"}, k=${node?.k ?? "unknown"}, deg=${deg})`);
      }
    }
  }

  const unreachableMainTreeRatio = mainTreeCount > 0 ? unreachableMainTree / mainTreeCount : 0;
  if (unreachableMainTreeRatio > MAX_UNREACHABLE_MAIN_TREE_RATIO) {
    errors.push(
      `tree: unreachable main-tree ratio ${(unreachableMainTreeRatio * 100).toFixed(2)}% (${unreachableMainTree}/${mainTreeCount}) exceeds ${(MAX_UNREACHABLE_MAIN_TREE_RATIO * 100).toFixed(2)}%. Samples: ${unreachableMainSamples.join(", ")}`,
    );
  } else if (unreachableMainTree > 0) {
    warnings.push(
      `tree: ${unreachableMainTree}/${mainTreeCount} (${(unreachableMainTreeRatio * 100).toFixed(2)}%) main-tree nodes are unreachable (off-tree degree-0/anoint/relic notables).`,
    );
  }

  return {
    status: errors.length === 0 ? "pass" : "fail",
    nodeCount: nodeIds.length,
    adjCount: Object.keys(adj).length,
    classStartCount: startIds.length,
    invalidStarts,
    missingAdjKeys,
    missingNeighbors,
    asymmetricEdges,
    selfLoops,
    reachableCount: visited.size,
    unreachableAll,
    excluded: {
      quest: questExcluded,
      ascendancy: ascendancyExcluded,
      offTreeJewels: offTreeJewelsExcluded,
    },
    mainTreeCount,
    unreachableMainTree,
    unreachableMainTreeRatio: Number(unreachableMainTreeRatio.toFixed(6)),
    errors,
    warnings,
  };
}

function checkModPools(dataDir) {
  const filePath = join(dataDir, "mod-pools-1.0.json.gz");
  const errors = [];
  const warnings = [];
  if (!existsSync(filePath)) {
    return {
      status: "fail",
      errors: [`Missing required file: ${filePath}`],
      warnings,
    };
  }

  let pack;
  try {
    pack = readJsonFile(filePath);
  } catch (err) {
    return {
      status: "fail",
      errors: [`Failed to parse mod-pools-1.0.json.gz: ${err instanceof Error ? err.message : String(err)}`],
      warnings,
    };
  }

  const classes = pack?.classes;
  if (!classes || typeof classes !== "object" || Array.isArray(classes) || Object.keys(classes).length === 0) {
    return {
      status: "fail",
      errors: ["mod-pools-1.0.json.gz: missing or empty 'classes' object."],
      warnings,
    };
  }

  let classCount = 0;
  let tierCount = 0;
  let badWeight = 0;
  let badText = 0;
  let badSide = 0;
  let badIlvl = 0;
  let badGroup = 0;

  for (const [clsName, spec] of Object.entries(classes)) {
    classCount += 1;
    const tiers = spec?.tiers;
    if (!Array.isArray(tiers)) {
      pushSample(errors, `mod-pools: class "${clsName}" is missing a 'tiers' array.`);
      continue;
    }
    for (let i = 0; i < tiers.length; i += 1) {
      const t = tiers[i];
      tierCount += 1;
      const label = `${clsName}[${i}] (${t?.id ?? "no-id"})`;
      if (typeof t?.weight !== "number" || !Number.isFinite(t.weight) || t.weight < 0) {
        badWeight += 1;
        pushSample(errors, `mod-pools: ${label} has invalid weight ${String(t?.weight)}.`);
      }
      if (typeof t?.text !== "string" || !t.text.trim()) {
        badText += 1;
        pushSample(errors, `mod-pools: ${label} has empty text.`);
      }
      if (t?.side !== "prefix" && t?.side !== "suffix") {
        badSide += 1;
        pushSample(errors, `mod-pools: ${label} has invalid side "${String(t?.side)}".`);
      }
      if (typeof t?.ilvl !== "number" || !Number.isFinite(t.ilvl)) {
        badIlvl += 1;
        pushSample(errors, `mod-pools: ${label} has invalid ilvl ${String(t?.ilvl)}.`);
      }
      if (typeof t?.group !== "string" || !t.group.trim()) {
        badGroup += 1;
        pushSample(errors, `mod-pools: ${label} has empty group.`);
      }
    }
  }

  if (tierCount === 0) {
    errors.push("mod-pools-1.0.json.gz: zero mod tiers found.");
  }

  return {
    status: errors.length === 0 ? "pass" : "fail",
    classCount,
    tierCount,
    invalid: { badWeight, badText, badSide, badIlvl, badGroup },
    errors,
    warnings,
  };
}

function checkEntities(dataDir) {
  const filePath = join(dataDir, "entities-1.0.json.gz");
  const errors = [];
  const warnings = [];
  if (!existsSync(filePath)) {
    return {
      status: "fail",
      errors: [`Missing required file: ${filePath}`],
      warnings,
    };
  }

  let pack;
  try {
    pack = readJsonFile(filePath);
  } catch (err) {
    return {
      status: "fail",
      errors: [`Failed to parse entities-1.0.json.gz: ${err instanceof Error ? err.message : String(err)}`],
      warnings,
    };
  }

  const collections = ["uniques", "bases", "gems", "areas", "keyItems", "monsters"];
  const counts = {};
  let missingNames = 0;

  for (const col of collections) {
    const arr = pack?.[col];
    if (!Array.isArray(arr)) {
      pushSample(errors, `entities: "${col}" is missing or not an array.`);
      counts[col] = 0;
      continue;
    }
    counts[col] = arr.length;
    for (let i = 0; i < arr.length; i += 1) {
      const entry = arr[i];
      if (typeof entry?.n !== "string" || !entry.n.trim()) {
        missingNames += 1;
        pushSample(errors, `entities: ${col}[${i}] is missing a non-empty name 'n'.`);
      }
    }
  }

  // Validate area definitions & keyItem -> area references
  const areaIds = new Set();
  let invalidAreas = 0;
  let invalidAreaRefs = 0;
  if (Array.isArray(pack?.areas)) {
    for (let i = 0; i < pack.areas.length; i += 1) {
      const area = pack.areas[i];
      if (typeof area?.id !== "string" || !area.id.trim()) {
        invalidAreas += 1;
        pushSample(errors, `entities: areas[${i}] (${area?.n ?? "unnamed"}) is missing id.`);
      } else {
        areaIds.add(area.id);
      }
      if (typeof area?.lv !== "number" || !Number.isFinite(area.lv) || area.lv < 0) {
        invalidAreas += 1;
        pushSample(errors, `entities: areas[${i}] (${area?.n ?? "unnamed"}) has invalid lv ${String(area?.lv)}.`);
      }
      if (area?.b !== undefined && (!Array.isArray(area.b) || area.b.some((b) => typeof b !== "string" || !b.trim()))) {
        invalidAreas += 1;
        pushSample(errors, `entities: areas[${i}] (${area?.n ?? "unnamed"}) has invalid boss labels 'b'.`);
      }
    }
  }

  if (Array.isArray(pack?.keyItems)) {
    for (let i = 0; i < pack.keyItems.length; i += 1) {
      const ki = pack.keyItems[i];
      if (ki?.ar !== undefined && ki.ar !== null) {
        if (typeof ki.ar !== "string" || !areaIds.has(ki.ar)) {
          invalidAreaRefs += 1;
          pushSample(errors, `entities: keyItems[${i}] (${ki?.n ?? "unnamed"}) references unknown area id "${String(ki?.ar)}".`);
        }
      }
    }
  }

  // Validate levelStats where present
  let levelStatCount = 0;
  let invalidLevelStats = 0;
  if (pack?.levelStats !== undefined) {
    if (!pack.levelStats || typeof pack.levelStats !== "object" || Array.isArray(pack.levelStats)) {
      invalidLevelStats += 1;
      pushSample(errors, "entities: 'levelStats' is not an object.");
    } else {
      for (const [lvlKey, stats] of Object.entries(pack.levelStats)) {
        levelStatCount += 1;
        if (!/^\d+$/.test(lvlKey)) {
          invalidLevelStats += 1;
          pushSample(errors, `entities: levelStats key "${lvlKey}" is not an integer.`);
          continue;
        }
        if (!stats || typeof stats !== "object" || Array.isArray(stats)) {
          invalidLevelStats += 1;
          pushSample(errors, `entities: levelStats["${lvlKey}"] is not an object.`);
          continue;
        }
        for (const field of LEVEL_STAT_FIELDS) {
          const val = stats[field];
          if (typeof val !== "number" || !Number.isFinite(val) || val < 0) {
            invalidLevelStats += 1;
            pushSample(errors, `entities: levelStats["${lvlKey}"].${field} is invalid (${String(val)}).`);
          }
        }
      }
    }
  }

  return {
    status: errors.length === 0 ? "pass" : "fail",
    counts,
    missingNames,
    areaCount: areaIds.size,
    invalidAreas,
    invalidAreaRefs,
    levelStatCount,
    invalidLevelStats,
    errors,
    warnings,
  };
}

function checkSkillScaling(dataDir) {
  const filePath = join(dataDir, "skill-scaling-1.0.json");
  const errors = [];
  const warnings = [];
  if (!existsSync(filePath)) {
    return {
      status: "skipped",
      skillCount: 0,
      errors,
      warnings: ["skill-scaling-1.0.json not present; check skipped."],
    };
  }

  let data;
  try {
    data = readJsonFile(filePath);
  } catch (err) {
    return {
      status: "fail",
      errors: [`Failed to parse skill-scaling-1.0.json: ${err instanceof Error ? err.message : String(err)}`],
      warnings,
    };
  }

  const skills = data?.skills;
  if (!skills || typeof skills !== "object" || Array.isArray(skills)) {
    return {
      status: "fail",
      errors: ["skill-scaling-1.0.json: missing or invalid 'skills' object."],
      warnings,
    };
  }

  const entries = Object.entries(skills);
  if (typeof data.skillCount === "number" && data.skillCount !== entries.length) {
    errors.push(`skill-scaling: skillCount (${data.skillCount}) does not match skills object length (${entries.length}).`);
  }

  let badLevelOrders = 0;
  let badRowWidths = 0;
  let badValues = 0;
  let defaultBaseMultiplierOmissions = 0;
  let emptyLevelSkills = 0;
  let populatedLevelSkills = 0;
  const emptyLevelSamples = [];

  for (const [skillName, skill] of entries) {
    const levels = skill?.levels;
    if (!levels || typeof levels !== "object" || Array.isArray(levels)) {
      badRowWidths += 1;
      pushSample(errors, `skill-scaling: "${skillName}" is missing a 'levels' object.`);
      continue;
    }

    const levelKeys = Object.keys(levels);
    if (levelKeys.length === 0) {
      emptyLevelSkills += 1;
      if (emptyLevelSamples.length < 10) emptyLevelSamples.push(skillName);
      continue;
    }
    populatedLevelSkills += 1;

    let prevLvl = 0;
    const baseSignatures = new Set();
    let hasBaseMultiplier = false;
    let omittedBaseMultiplierCount = 0;

    for (const lvlKey of levelKeys) {
      if (!/^[1-9]\d*$/.test(lvlKey)) {
        badLevelOrders += 1;
        pushSample(errors, `skill-scaling: "${skillName}" has non-integer level key "${lvlKey}".`);
        continue;
      }
      const lvlNum = Number(lvlKey);
      if (lvlNum <= prevLvl) {
        badLevelOrders += 1;
        pushSample(errors, `skill-scaling: "${skillName}" level ${lvlNum} is not strictly greater than ${prevLvl}.`);
      }
      prevLvl = lvlNum;

      const row = levels[lvlKey];
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        badRowWidths += 1;
        pushSample(errors, `skill-scaling: "${skillName}" level ${lvlKey} is not an object.`);
        continue;
      }

      const rowKeys = Object.keys(row).sort();
      for (const rk of rowKeys) {
        const val = row[rk];
        if (typeof val !== "number" || !Number.isFinite(val)) {
          badValues += 1;
          pushSample(errors, `skill-scaling: "${skillName}" level ${lvlKey}.${rk} is not a finite number (${String(val)}).`);
        }
      }

      // PoB2 omits baseMultiplier on the single level where it equals the default 1.00.
      if (Object.prototype.hasOwnProperty.call(row, "baseMultiplier")) {
        hasBaseMultiplier = true;
      } else {
        omittedBaseMultiplierCount += 1;
      }
      const nonDefaultSig = rowKeys.filter((k) => k !== "baseMultiplier").join(",");
      baseSignatures.add(nonDefaultSig);
    }

    if (baseSignatures.size > 1) {
      badRowWidths += 1;
      pushSample(
        errors,
        `skill-scaling: "${skillName}" has inconsistent level row columns: ${[...baseSignatures].map((s) => `[${s}]`).join(" vs ")}.`,
      );
    }
    if (hasBaseMultiplier && omittedBaseMultiplierCount > 1) {
      badRowWidths += 1;
      pushSample(
        errors,
        `skill-scaling: "${skillName}" omits baseMultiplier on ${omittedBaseMultiplierCount} levels (expected at most 1 default 1.0 crossing).`,
      );
    } else if (hasBaseMultiplier && omittedBaseMultiplierCount === 1) {
      defaultBaseMultiplierOmissions += 1;
    }
  }

  if (entries.length === 0 || populatedLevelSkills === 0) {
    errors.push("skill-scaling: no skills with populated level scaling rows found.");
  }
  if (emptyLevelSkills > 0) {
    warnings.push(
      `skill-scaling: ${emptyLevelSkills} skill(s) have empty levels (${emptyLevelSamples.join(", ")}).`,
    );
  }
  if (defaultBaseMultiplierOmissions > 0) {
    warnings.push(
      `skill-scaling: ${defaultBaseMultiplierOmissions} skill(s) omit baseMultiplier on 1 level (PoB2 default 1.0 crossing).`,
    );
  }

  return {
    status: errors.length === 0 ? "pass" : "fail",
    skillCount: entries.length,
    populatedLevelSkills,
    emptyLevelSkills,
    badLevelOrders,
    badRowWidths,
    badValues,
    defaultBaseMultiplierOmissions,
    errors,
    warnings,
  };
}

/**
 * Runs the unified offline data health check against `<rootDir>/data`.
 */
export function runDataHealthCheck(rootDir = DEFAULT_ROOT) {
  const dataDir = join(rootDir, "data");
  const tree = checkTree(dataDir);
  const modPools = checkModPools(dataDir);
  const entities = checkEntities(dataDir);
  const skillScaling = checkSkillScaling(dataDir);

  const checks = { tree, modPools, entities, skillScaling };
  const errors = [
    ...tree.errors,
    ...modPools.errors,
    ...entities.errors,
    ...skillScaling.errors,
  ];
  const warnings = [
    ...tree.warnings,
    ...modPools.warnings,
    ...entities.warnings,
    ...skillScaling.warnings,
  ];

  return {
    ok: errors.length === 0,
    rootDir,
    checkedAt: new Date().toISOString(),
    errors,
    warnings,
    checks,
  };
}

export function formatHealthReport(report) {
  const lines = [
    `Data Health Check: ${report.ok ? "PASS" : "FAIL"} (${report.errors.length} error(s), ${report.warnings.length} warning(s))`,
    `  tree:          ${report.checks.tree.status} (${report.checks.tree.nodeCount ?? 0} nodes, unreachable main-tree ${report.checks.tree.unreachableMainTree ?? 0}/${report.checks.tree.mainTreeCount ?? 0})`,
    `  modPools:      ${report.checks.modPools.status} (${report.checks.modPools.classCount ?? 0} classes, ${report.checks.modPools.tierCount ?? 0} tiers)`,
    `  entities:      ${report.checks.entities.status} (uniques=${report.checks.entities.counts?.uniques ?? 0}, bases=${report.checks.entities.counts?.bases ?? 0}, gems=${report.checks.entities.counts?.gems ?? 0}, areas=${report.checks.entities.counts?.areas ?? 0})`,
    `  skillScaling:  ${report.checks.skillScaling.status} (${report.checks.skillScaling.skillCount ?? 0} skills)`,
  ];
  if (report.warnings.length > 0) {
    lines.push("Warnings:");
    for (const w of report.warnings) lines.push(`  - ${w}`);
  }
  if (report.errors.length > 0) {
    lines.push("Errors:");
    for (const e of report.errors) lines.push(`  - ${e}`);
  }
  return lines.join("\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const asJson = process.argv.includes("--json");
  const rootArgIdx = process.argv.indexOf("--root");
  const rootDir = rootArgIdx >= 0 && process.argv[rootArgIdx + 1] ? resolve(process.argv[rootArgIdx + 1]) : DEFAULT_ROOT;
  const report = runDataHealthCheck(rootDir);
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatHealthReport(report));
  }
  process.exitCode = report.ok ? 0 : 1;
}
