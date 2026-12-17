#!/usr/bin/env node
/**
 * Zero-dependency, k-anonymized community aggregate builder for exile-mcp telemetry JSONL logs.
 *
 * Usage:
 *   node scripts/build-community-aggregates.mjs --dir /var/lib/exile-mcp-telemetry --days 30 --min-k 5 --out community.json
 *   cat events.jsonl | node scripts/build-community-aggregates.mjs --days 30 --min-k 5
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FORBIDDEN_LABEL_RE = /(?:https?:\/\/|poe\.ninja|mobalytics\.gg|poesessid|accountname=|charactername=|\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b)/i;

export function parseArgs(argv) {
  let dir = null;
  let days = 30;
  let minK = 5;
  let out = null;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dir" && argv[i + 1]) {
      dir = argv[++i];
    } else if (a.startsWith("--dir=")) {
      dir = a.slice("--dir=".length);
    } else if (a === "--days" && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed >= 0) days = Math.floor(parsed);
    } else if (a.startsWith("--days=")) {
      const parsed = Number(a.slice("--days=".length));
      if (Number.isFinite(parsed) && parsed >= 0) days = Math.floor(parsed);
    } else if (a === "--min-k" && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed >= 1) minK = Math.floor(parsed);
    } else if (a.startsWith("--min-k=")) {
      const parsed = Number(a.slice("--min-k=".length));
      if (Number.isFinite(parsed) && parsed >= 1) minK = Math.floor(parsed);
    } else if (a === "--out" && argv[i + 1]) {
      out = argv[++i];
    } else if (a.startsWith("--out=")) {
      out = a.slice("--out=".length);
    }
  }
  return { dir, days, minK, out };
}

function parseJsonlLines(raw) {
  const events = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        events.push(parsed);
      }
    } catch {
      // Skip malformed JSONL lines
    }
  }
  return events;
}

function readEventsFromDir(dir, cutoffMs) {
  if (!fs.existsSync(dir)) return [];
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".jsonl"))
    .sort();
  const events = [];
  for (const file of files) {
    const full = path.join(dir, file);
    try {
      const st = fs.statSync(full);
      if (cutoffMs > 0 && st.mtimeMs < cutoffMs - 24 * 60 * 60 * 1000) continue;
      const raw = fs.readFileSync(full, "utf8");
      events.push(...parseJsonlLines(raw));
    } catch {
      // Ignore unreadable files
    }
  }
  return events;
}

function cleanLabel(value, maxLen = 80) {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (!trimmed) return null;
  if (FORBIDDEN_LABEL_RE.test(trimmed)) return null;
  return trimmed.slice(0, maxLen);
}

function toIlvlBand(ilvl) {
  if (typeof ilvl !== "number" || !Number.isFinite(ilvl)) return null;
  if (ilvl < 65) return "<65";
  if (ilvl <= 74) return "65-74";
  if (ilvl <= 80) return "75-80";
  if (ilvl <= 82) return "81-82";
  return "83+";
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function quantile(sorted, p) {
  const n = sorted.length;
  if (n === 0) return null;
  if (n === 1) return sorted[0];
  const pos = (n - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function addInstallBucket(map, categoryInstalls, key, installId) {
  const label = cleanLabel(key);
  if (!label) return;
  categoryInstalls.add(installId);
  let set = map.get(label);
  if (!set) {
    set = new Set();
    map.set(label, set);
  }
  set.add(installId);
}

function addCountInstallBucket(map, key, installId) {
  const label = cleanLabel(key);
  if (!label) return;
  let entry = map.get(label);
  if (!entry) {
    entry = { installs: new Set(), count: 0 };
    map.set(label, entry);
  }
  entry.installs.add(installId);
  entry.count += 1;
}

function emitShareList(map, denominator, minK) {
  if (denominator < minK) return [];
  const out = [];
  for (const [name, installs] of map.entries()) {
    if (installs.size < minK) continue;
    out.push({
      name,
      uniqueInstalls: installs.size,
      sharePct: Math.round((installs.size / denominator) * 1000) / 10,
    });
  }
  out.sort((a, b) => b.uniqueInstalls - a.uniqueInstalls || a.name.localeCompare(b.name));
  return out;
}

function emitCountList(map, fieldName, minK) {
  const out = [];
  for (const [label, entry] of map.entries()) {
    if (entry.installs.size < minK) continue;
    out.push({
      [fieldName]: label,
      uniqueInstalls: entry.installs.size,
      count: entry.count,
    });
  }
  out.sort(
    (a, b) =>
      b.uniqueInstalls - a.uniqueInstalls ||
      b.count - a.count ||
      String(a[fieldName]).localeCompare(String(b[fieldName])),
  );
  return out;
}

function emptyAggregates(generatedDate, windowDays, minK) {
  return {
    schemaVersion: 1,
    generatedDate,
    windowDays,
    minK,
    totalUniqueInstalls: 0,
    meta: {
      ascendancies: [],
      mainSkills: [],
      supportGems: [],
      uniques: [],
      levelBands: [],
    },
    pricing: {
      benchmarks: [],
    },
    crafting: {
      topBases: [],
      unreachableReasons: [],
      expectedCostBands: [],
      empiricalCraftWeights: [],
    },
    clients: [],
  };
}

function parseEventTimestampMs(ev) {
  if (typeof ev.timestamp === "string") return Date.parse(ev.timestamp);
  if (typeof ev.receivedAt === "string") return Date.parse(ev.receivedAt);
  if (typeof ev.receivedDate === "string") return Date.parse(`${ev.receivedDate}T00:00:00.000Z`);
  return NaN;
}

/**
 * Computes strictly k-anonymized community aggregates from exile-mcp telemetry events.
 * Every bucket tracks a Set of distinct `installId`s and drops any bucket with `< minK`.
 * Never emits `installId`, raw events, raw timestamps, URLs, account/character names, or item payloads.
 */
export function buildCommunityAggregates(events, opts = {}) {
  const nowMs = typeof opts.nowMs === "number" && Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const rawDays = opts.days ?? 30;
  const windowDays = Number.isFinite(Number(rawDays)) && Number(rawDays) >= 0 ? Math.floor(Number(rawDays)) : 30;
  const rawMinK = opts.minK ?? 5;
  const minK = Number.isFinite(Number(rawMinK)) && Number(rawMinK) >= 1 ? Math.floor(Number(rawMinK)) : 5;
  const generatedDate = new Date(nowMs).toISOString().slice(0, 10);
  const cutoffMs = windowDays > 0 ? nowMs - windowDays * 24 * 60 * 60 * 1000 : 0;

  if (!Array.isArray(events) || events.length === 0) {
    return emptyAggregates(generatedDate, windowDays, minK);
  }

  const totalInstalls = new Set();

  const ascendancyMap = new Map();
  const ascendancyInstalls = new Set();
  const mainSkillMap = new Map();
  const mainSkillInstalls = new Set();
  const supportGemMap = new Map();
  const supportGemInstalls = new Set();
  const uniqueMap = new Map();
  const uniqueInstalls = new Set();
  const levelBandMap = new Map();
  const levelBandInstalls = new Set();

  const pricingGroups = new Map();

  const craftBasesMap = new Map();
  const craftUnreachableMap = new Map();
  const craftCostBandsMap = new Map();
  const empiricalCraftMap = new Map();

  const clientMap = new Map();
  const clientInstalls = new Set();

  const recordEmpiricalCraftOutcome = (src, installId) => {
    const itemClass = cleanLabel(src.itemClass, 40);
    const ilvlBand = cleanLabel(src.ilvlBand ?? toIlvlBand(src.ilvl), 24);
    const lever = cleanLabel(src.lever, 40);
    const targetFamily = cleanLabel(src.targetFamily, 40);
    const hit = typeof src.hit === "boolean" ? src.hit : null;
    if (!itemClass || !ilvlBand || !lever || !targetFamily || hit === null) return;
    const key = `${itemClass}|${ilvlBand}|${lever}|${targetFamily}`;
    let group = empiricalCraftMap.get(key);
    if (!group) {
      group = {
        itemClass,
        ilvlBand,
        lever,
        targetFamily,
        installs: new Set(),
        totalTrials: 0,
        hits: 0,
      };
      empiricalCraftMap.set(key, group);
    }
    group.installs.add(installId);
    group.totalTrials += 1;
    if (hit) group.hits += 1;
  };

  for (const ev of events) {
    if (!ev || typeof ev !== "object" || Array.isArray(ev)) continue;
    const installId = typeof ev.installId === "string" ? ev.installId.trim() : "";
    if (!installId) continue;

    if (cutoffMs > 0) {
      const ts = parseEventTimestampMs(ev);
      if (Number.isFinite(ts) && ts < cutoffMs) continue;
    }

    totalInstalls.add(installId);

    const payload = ev.payload && typeof ev.payload === "object" && !Array.isArray(ev.payload) ? ev.payload : null;
    if (!payload) continue;

    if (ev.kind === "tool_outcome") {
      const tool = typeof payload.tool === "string" ? payload.tool : "";
      const summary =
        payload.summary && typeof payload.summary === "object" && !Array.isArray(payload.summary)
          ? payload.summary
          : {};
      const envObj =
        payload.env && typeof payload.env === "object" && !Array.isArray(payload.env) ? payload.env : {};

      if (typeof envObj.clientName === "string") {
        addInstallBucket(clientMap, clientInstalls, envObj.clientName, installId);
      }

      // Meta signals (from PoB / build tools)
      if (typeof summary.ascendancy === "string") {
        addInstallBucket(ascendancyMap, ascendancyInstalls, summary.ascendancy, installId);
      }
      if (typeof summary.mainSkill === "string") {
        addInstallBucket(mainSkillMap, mainSkillInstalls, summary.mainSkill, installId);
      }
      if (typeof summary.levelBand === "string") {
        addInstallBucket(levelBandMap, levelBandInstalls, summary.levelBand, installId);
      }
      if (Array.isArray(summary.supportGems)) {
        for (const gem of summary.supportGems) {
          if (typeof gem === "string") {
            addInstallBucket(supportGemMap, supportGemInstalls, gem, installId);
          }
        }
      }
      const uniquesArr = Array.isArray(summary.equippedUniques)
        ? summary.equippedUniques
        : Array.isArray(summary.uniques)
          ? summary.uniques
          : null;
      if (uniquesArr) {
        for (const uniq of uniquesArr) {
          if (typeof uniq === "string") {
            addInstallBucket(uniqueMap, uniqueInstalls, uniq, installId);
          }
        }
      }

      // Pricing benchmarks
      if (tool === "poe2_price_item") {
        const baseType = cleanLabel(summary.baseType, 80);
        const ilvlBand = cleanLabel(summary.ilvlBand ?? toIlvlBand(summary.ilvl), 24);
        const rarity = cleanLabel(summary.rarity, 24);
        const liveMidDiv =
          typeof summary.liveMidDiv === "number" && Number.isFinite(summary.liveMidDiv) && summary.liveMidDiv >= 0
            ? summary.liveMidDiv
            : null;
        if (baseType && ilvlBand && rarity && liveMidDiv !== null) {
          const key = `${baseType}|${ilvlBand}|${rarity}`;
          let group = pricingGroups.get(key);
          if (!group) {
            group = {
              baseType,
              ilvlBand,
              rarity,
              installs: new Set(),
              liveDivs: [],
              calibrationRatios: [],
            };
            pricingGroups.set(key, group);
          }
          group.installs.add(installId);
          group.liveDivs.push(liveMidDiv);
          if (
            typeof summary.calibrationRatio === "number" &&
            Number.isFinite(summary.calibrationRatio) &&
            summary.calibrationRatio > 0
          ) {
            group.calibrationRatios.push(summary.calibrationRatio);
          }
        }
      }

      // Crafting demand & diagnostics
      if (tool.startsWith("poe2_craft_")) {
        if (typeof summary.base === "string") {
          addCountInstallBucket(craftBasesMap, summary.base, installId);
        }
        if (typeof summary.unreachableReason === "string") {
          addCountInstallBucket(craftUnreachableMap, summary.unreachableReason, installId);
        }
        if (typeof summary.expectedCostBand === "string") {
          addCountInstallBucket(craftCostBandsMap, summary.expectedCostBand, installId);
        }
      }

      if (tool === "craft_outcome" || tool === "poe2_craft_outcome") {
        recordEmpiricalCraftOutcome({ ...payload, ...summary }, installId);
      }
    } else if (ev.kind === "craft_outcome") {
      const summary =
        payload.summary && typeof payload.summary === "object" && !Array.isArray(payload.summary)
          ? payload.summary
          : {};
      recordEmpiricalCraftOutcome({ ...payload, ...summary }, installId);
    }
  }

  if (totalInstalls.size < minK) {
    return emptyAggregates(generatedDate, windowDays, minK);
  }

  const benchmarks = [];
  for (const group of pricingGroups.values()) {
    if (group.installs.size < minK) continue;
    const sortedLive = [...group.liveDivs].sort((a, b) => a - b);
    const sortedCal = [...group.calibrationRatios].sort((a, b) => a - b);
    benchmarks.push({
      baseType: group.baseType,
      ilvlBand: group.ilvlBand,
      rarity: group.rarity,
      sampleCount: sortedLive.length,
      uniqueInstalls: group.installs.size,
      medianLiveDiv: round2(quantile(sortedLive, 0.5)),
      p25LiveDiv: round2(quantile(sortedLive, 0.25)),
      p75LiveDiv: round2(quantile(sortedLive, 0.75)),
      medianCalibrationRatio: sortedCal.length > 0 ? round2(quantile(sortedCal, 0.5)) : null,
    });
  }
  benchmarks.sort(
    (a, b) =>
      b.uniqueInstalls - a.uniqueInstalls ||
      b.sampleCount - a.sampleCount ||
      a.baseType.localeCompare(b.baseType),
  );

  const minEmpiricalK = Math.max(minK, 5);
  const empiricalCraftWeights = [];
  for (const group of empiricalCraftMap.values()) {
    if (group.installs.size < minEmpiricalK || group.totalTrials < 50) continue;
    empiricalCraftWeights.push({
      itemClass: group.itemClass,
      ilvlBand: group.ilvlBand,
      lever: group.lever,
      targetFamily: group.targetFamily,
      distinctInstalls: group.installs.size,
      totalTrials: group.totalTrials,
      hits: group.hits,
      hitRate: Math.round((group.hits / group.totalTrials) * 10000) / 10000,
    });
  }
  empiricalCraftWeights.sort(
    (a, b) =>
      b.totalTrials - a.totalTrials ||
      b.distinctInstalls - a.distinctInstalls ||
      a.itemClass.localeCompare(b.itemClass) ||
      a.lever.localeCompare(b.lever),
  );

  return {
    schemaVersion: 1,
    generatedDate,
    windowDays,
    minK,
    totalUniqueInstalls: totalInstalls.size,
    meta: {
      ascendancies: emitShareList(ascendancyMap, ascendancyInstalls.size, minK),
      mainSkills: emitShareList(mainSkillMap, mainSkillInstalls.size, minK),
      supportGems: emitShareList(supportGemMap, supportGemInstalls.size, minK),
      uniques: emitShareList(uniqueMap, uniqueInstalls.size, minK),
      levelBands: emitShareList(levelBandMap, levelBandInstalls.size, minK),
    },
    pricing: {
      benchmarks,
    },
    crafting: {
      topBases: emitCountList(craftBasesMap, "base", minK),
      unreachableReasons: emitCountList(craftUnreachableMap, "reason", minK),
      expectedCostBands: emitCountList(craftCostBandsMap, "band", minK),
      empiricalCraftWeights,
    },
    clients: emitShareList(clientMap, clientInstalls.size, minK),
  };
}

async function main() {
  const { dir, days, minK, out } = parseArgs(process.argv.slice(2));
  const cutoffMs = days > 0 ? Date.now() - days * 24 * 60 * 60 * 1000 : 0;
  let events = [];
  if (dir) {
    events = readEventsFromDir(dir, cutoffMs);
  } else {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    events = parseJsonlLines(Buffer.concat(chunks).toString("utf8"));
  }
  const result = buildCommunityAggregates(events, { days, minK });
  const json = `${JSON.stringify(result, null, 2)}\n`;
  if (out) {
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, json, "utf8");
  } else {
    process.stdout.write(json);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
