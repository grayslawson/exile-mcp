#!/usr/bin/env node
/**
 * Clean-room MIT GameDB builder for PoE2 1.0.1.
 *
 * Extracts compact game reference tables strictly from:
 *   - Local MIT-licensed Path of Building Community (PoE2) `Data/` files
 *   - Bundled `data/tree-1.0.json.gz`
 *   - Bundled `data/emotions-1.0.json`
 *
 * Writes `data/gamedb-1.0.json.gz` (target < 2 MB gzipped).
 * Zero runtime dependencies (pure Node built-ins).
 *
 * Usage:
 *   node scripts/build-gamedb-1.0.mjs [--pob-dir <path>] [--out <path>]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

const KEY_GEM_LEVELS = [1, 5, 10, 15, 18, 19, 20, 21, 22, 24, 26, 28, 30];
const SKILL_FILES = [
  "act_dex.lua",
  "act_int.lua",
  "act_str.lua",
  "sup_dex.lua",
  "sup_int.lua",
  "sup_str.lua",
  "minion.lua",
  "other.lua",
];
const DAMAGE_ELEMENTS = ["physical", "fire", "cold", "lightning", "chaos"];

function parseArgs(argv) {
  let pobDir = process.env.POB2_DATA_DIR;
  let out = resolve(ROOT, "data/gamedb-1.0.json.gz");
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--pob-dir" && argv[i + 1]) {
      pobDir = resolve(process.cwd(), argv[++i]);
    } else if (argv[i] === "--out" && argv[i + 1]) {
      out = resolve(process.cwd(), argv[++i]);
    }
  }
  if (!pobDir) {
    const appData =
      process.env.APPDATA ||
      join(process.env.USERPROFILE || process.env.HOME || "", "AppData", "Roaming");
    const candidates = [
      join(appData, "Path of Building Community (PoE2)"),
      join(process.env.HOME || "", ".local", "share", "Path of Building Community (PoE2)"),
    ];
    pobDir = candidates.find((p) => p && existsSync(p)) || candidates[0];
  }
  return { pobDir, out };
}

/**
 * Deterministic Lua literal/table parser for PoB2 MIT data files.
 * Handles dotted enum keys (`[SkillType.Attack]`), function-call values (`mod(...)`),
 * comments, long strings, and simple arithmetic/string concatenation expressions.
 */
function createLuaParser(source, startPos = 0) {
  let pos = startPos;
  const len = source.length;

  function skipWsAndComments() {
    while (pos < len) {
      const ch = source.charCodeAt(pos);
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
        pos++;
        continue;
      }
      if (ch === 45 && source.charCodeAt(pos + 1) === 45) {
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
        else if (next === "\r") {
          if (source[pos] === "\n") pos++;
          out += "\n";
        } else if (next >= "0" && next <= "9") {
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

  function parseLongString() {
    pos += 2; // [[
    const endIdx = source.indexOf("]]", pos);
    const out = endIdx >= 0 ? source.slice(pos, endIdx) : source.slice(pos);
    pos = endIdx >= 0 ? endIdx + 2 : len;
    return out;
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

  function skipBalancedParens() {
    let depth = 1;
    pos++; // '('
    while (pos < len && depth > 0) {
      const ch = source[pos];
      if (ch === '"' || ch === "'") {
        parseString();
      } else if (ch === "-" && source[pos + 1] === "-") {
        skipWsAndComments();
      } else if (ch === "(") {
        depth++;
        pos++;
      } else if (ch === ")") {
        depth--;
        pos++;
      } else {
        pos++;
      }
    }
  }

  function skipLuaFunction() {
    skipWsAndComments();
    if (source[pos] === "(") skipBalancedParens();
    let depth = 1;
    while (pos < len && depth > 0) {
      skipWsAndComments();
      const ch = source[pos];
      if (!ch) break;
      if (ch === '"' || ch === "'") {
        parseString();
        continue;
      }
      if (ch === "[" && source[pos + 1] === "[") {
        parseLongString();
        continue;
      }
      if ((ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z") || ch === "_") {
        const word = parseIdent();
        if (word === "function" || word === "if" || word === "for" || word === "while") {
          depth++;
        } else if (word === "end") {
          depth--;
        }
        continue;
      }
      pos++;
    }
    return { __luaFn: true };
  }

  function parsePrimary() {
    skipWsAndComments();
    const ch = source[pos];
    if (ch === "{") return parseTable();
    if (ch === '"' || ch === "'") return parseString();
    if (ch === "[" && source[pos + 1] === "[") return parseLongString();
    if (ch === "-" || (ch >= "0" && ch <= "9")) return parseNumber();
    if (ch === "(") {
      pos++;
      const inner = parseValue();
      skipWsAndComments();
      if (source[pos] === ")") pos++;
      return inner;
    }
    const ident = parseIdent();
    if (ident === "true") return true;
    if (ident === "false") return false;
    if (ident === "nil") return null;
    if (ident === "function") return skipLuaFunction();
    if (!ident) {
      throw new Error(
        `Unexpected char "${source[pos]}" at offset ${pos} near: ${JSON.stringify(
          source.slice(Math.max(0, pos - 60), pos + 60),
        )}`,
      );
    }

    let full = ident;
    while (true) {
      skipWsAndComments();
      if (source[pos] === "." || source[pos] === ":") {
        const sep = source[pos++];
        const part = parseIdent();
        full += sep + part;
      } else if (source[pos] === "(") {
        skipBalancedParens();
        return { __luaCall: full };
      } else {
        break;
      }
    }
    return full;
  }

  function parseValue() {
    let val = parsePrimary();
    while (true) {
      skipWsAndComments();
      if (source[pos] === "." && source[pos + 1] === ".") {
        pos += 2;
        const rhs = parsePrimary();
        val = typeof val === "string" && typeof rhs === "string" ? val + rhs : val;
        continue;
      }
      const ch = source[pos];
      if (ch === "+" || ch === "-" || ch === "*" || ch === "/") {
        pos++;
        const rhs = parsePrimary();
        if (typeof val === "number" && typeof rhs === "number") {
          if (ch === "+") val += rhs;
          else if (ch === "-") val -= rhs;
          else if (ch === "*") val *= rhs;
          else if (ch === "/") val /= rhs;
        }
        continue;
      }
      break;
    }
    return val;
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
        key = parseValue();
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

  return {
    parseReturn() {
      skipWsAndComments();
      if (source.startsWith("return", pos)) pos += 6;
      return parseValue();
    },
    parseTableAt(offset) {
      pos = offset;
      return parseTable();
    },
    getPos() {
      return pos;
    },
  };
}

function parseLuaReturn(source) {
  return createLuaParser(source).parseReturn();
}

function extractNamedTableAssignments(source, tableVarName) {
  const out = {};
  const needle = `${tableVarName}[`;
  let idx = 0;
  while (idx < source.length) {
    const hit = source.indexOf(needle, idx);
    if (hit < 0) break;
    const prevCh = hit > 0 ? source[hit - 1] : "\n";
    if (/[A-Za-z0-9_.]/.test(prevCh)) {
      idx = hit + needle.length;
      continue;
    }
    const lineStart = source.lastIndexOf("\n", hit) + 1;
    const prefix = source.slice(lineStart, hit).trim();
    if (prefix.startsWith("--")) {
      idx = hit + needle.length;
      continue;
    }
    const parser = createLuaParser(source, hit + tableVarName.length + 1);
    const key = parser.parseReturn();
    const rest = source.slice(parser.getPos());
    const eqMatch = rest.match(/^\s*\]\s*=\s*\{/);
    if (!eqMatch) {
      idx = hit + needle.length;
      continue;
    }
    const bracePos = parser.getPos() + eqMatch[0].length - 1;
    const val = createLuaParser(source).parseTableAt(bracePos);
    out[String(key)] = val;
    idx = bracePos + 1;
  }
  return out;
}

function roundNum(value, decimals = 4) {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

function toStringArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter((x) => typeof x === "string" && x.trim().length > 0).map((s) => s.trim());
  if (typeof val === "object") {
    return Object.keys(val)
      .filter((k) => /^\d+$/.test(k) && typeof val[k] === "string" && val[k].trim().length > 0)
      .sort((a, b) => Number(a) - Number(b))
      .map((k) => val[k].trim());
  }
  return [];
}

function extractAscendancies(tree) {
  const ascToClass = {};
  for (const [className, info] of Object.entries(tree.classes || {})) {
    for (const asc of info?.ascendancies || []) {
      ascToClass[asc] = className;
    }
  }

  const byAsc = {};
  for (const [idStr, node] of Object.entries(tree.nodes || {})) {
    const ascName = node?.a;
    if (!ascName) continue;
    if (!byAsc[ascName]) {
      byAsc[ascName] = {
        name: ascName,
        baseClass: ascToClass[ascName] || null,
        startNodeId: null,
        notables: [],
        smallNodes: [],
      };
    }
    const id = Number(idStr);
    const stats = Array.isArray(node.s) ? node.s : [];
    if (node.nb === 1) {
      byAsc[ascName].notables.push({ id, name: node.n, stats });
    } else if (node.n === ascName) {
      byAsc[ascName].startNodeId = id;
    } else {
      byAsc[ascName].smallNodes.push({ id, name: node.n, stats });
    }
  }

  const sorted = {};
  for (const name of Object.keys(byAsc).sort((a, b) => a.localeCompare(b))) {
    const entry = byAsc[name];
    entry.notables.sort((a, b) => a.name.localeCompare(b.name));
    entry.smallNodes.sort((a, b) => a.name.localeCompare(b.name));
    sorted[name] = entry;
  }
  return sorted;
}

function extractGemsAndScaling(pobDir) {
  const gemsPath = join(pobDir, "Data", "Gems.lua");
  const gemsRaw = parseLuaReturn(readFileSync(gemsPath, "utf8"));

  const skillDefs = {};
  for (const file of SKILL_FILES) {
    const skillPath = join(pobDir, "Data", "Skills", file);
    if (!existsSync(skillPath)) continue;
    const src = readFileSync(skillPath, "utf8");
    const parsed = extractNamedTableAssignments(src, "skills");
    for (const [k, v] of Object.entries(parsed)) {
      if (!skillDefs[k]) skillDefs[k] = v;
    }
  }

  function getLuaIndex(tableObj, oneBasedIdx) {
    if (!tableObj || typeof tableObj !== "object") return undefined;
    if (Array.isArray(tableObj)) return tableObj[oneBasedIdx - 1];
    return tableObj[String(oneBasedIdx)] ?? tableObj[oneBasedIdx];
  }

  function getLuaNumericKeys(tableObj) {
    if (!tableObj || typeof tableObj !== "object") return [];
    if (Array.isArray(tableObj)) {
      return tableObj.map((_, i) => i + 1);
    }
    return Object.keys(tableObj)
      .filter((k) => /^\d+$/.test(k))
      .map(Number)
      .sort((a, b) => a - b);
  }

  const entries = [];

  for (const [gemId, g] of Object.entries(gemsRaw || {})) {
    if (!g || typeof g !== "object" || !g.name) continue;
    const effectId = typeof g.grantedEffectId === "string" ? g.grantedEffectId : "";
    const def = effectId ? skillDefs[effectId] : undefined;

    const tagsObj = g.tags && typeof g.tags === "object" ? g.tags : {};
    const tags = Object.entries(tagsObj)
      .filter(([, v]) => v === true)
      .map(([k]) => k)
      .sort();

    const isSupport = Boolean(tagsObj.support || def?.support);
    const kind = isSupport ? "support" : "active";

    const rawLevels = def?.levels && typeof def.levels === "object" ? def.levels : {};
    const statSet1 = getLuaIndex(def?.statSets, 1);
    const statNames = toStringArray(statSet1?.stats);
    const ssLevels = statSet1?.levels && typeof statSet1.levels === "object" ? statSet1.levels : {};

    const constantStats = {};
    if (Array.isArray(statSet1?.constantStats)) {
      for (const pair of statSet1.constantStats) {
        if (Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "number") {
          constantStats[pair[0]] = roundNum(pair[1]);
        }
      }
    } else if (statSet1?.constantStats && typeof statSet1.constantStats === "object") {
      for (const pair of Object.values(statSet1.constantStats)) {
        if (Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "number") {
          constantStats[pair[0]] = roundNum(pair[1]);
        }
      }
    }

    const availableLevels = getLuaNumericKeys(rawLevels);

    const targetLevels = isSupport
      ? availableLevels.length > 0
        ? [availableLevels[0], ...KEY_GEM_LEVELS.filter((lv) => lv !== availableLevels[0] && availableLevels.includes(lv))]
        : []
      : KEY_GEM_LEVELS.filter((lv) => availableLevels.includes(lv));

    const levels = {};
    let spiritCost;
    let firstCrit;

    for (const lv of targetLevels) {
      const lvObj = getLuaIndex(rawLevels, lv);
      if (!lvObj || typeof lvObj !== "object") continue;
      const snap = {};
      if (typeof lvObj.levelRequirement === "number") snap.levelReq = lvObj.levelRequirement;
      if (lvObj.cost && typeof lvObj.cost === "object") {
        if (typeof lvObj.cost.Mana === "number") snap.manaCost = lvObj.cost.Mana;
        if (typeof lvObj.cost.Life === "number") snap.lifeCost = lvObj.cost.Life;
        if (typeof lvObj.cost.ES === "number") snap.esCost = lvObj.cost.ES;
        if (typeof lvObj.cost.ManaPerMinute === "number") snap.manaPerMin = lvObj.cost.ManaPerMinute;
        if (typeof lvObj.cost.LifePercent === "number") snap.lifePctCost = lvObj.cost.LifePercent;
      }
      if (typeof lvObj.critChance === "number") {
        snap.critChance = roundNum(lvObj.critChance);
        if (firstCrit === undefined) firstCrit = roundNum(lvObj.critChance);
      }
      if (typeof lvObj.spiritReservationFlat === "number" && lvObj.spiritReservationFlat > 0) {
        snap.spiritCost = lvObj.spiritReservationFlat;
        if (spiritCost === undefined) spiritCost = lvObj.spiritReservationFlat;
      }
      if (typeof lvObj.baseMultiplier === "number") snap.baseMultiplier = roundNum(lvObj.baseMultiplier);
      if (typeof lvObj.attackSpeedMultiplier === "number") snap.attackSpeedMultiplier = roundNum(lvObj.attackSpeedMultiplier);
      if (typeof lvObj.additionalAttackTime === "number") snap.additionalAttackTime = roundNum(lvObj.additionalAttackTime);
      if (typeof lvObj.damageEffectiveness === "number") snap.damageEffectiveness = roundNum(lvObj.damageEffectiveness);
      if (typeof lvObj.manaMultiplier === "number") snap.manaMultiplier = roundNum(lvObj.manaMultiplier);
      if (typeof lvObj.cooldown === "number") snap.cooldown = roundNum(lvObj.cooldown);
      if (typeof lvObj.reservationMultiplier === "number") snap.reservationMultiplier = roundNum(lvObj.reservationMultiplier);

      // Map positional statSet1 level numbers to named stat keys
      const ssLv = getLuaIndex(ssLevels, lv);
      if (ssLv && typeof ssLv === "object" && statNames.length > 0) {
        const stats = {};
        if (Array.isArray(ssLv)) {
          for (let i = 0; i < Math.min(ssLv.length, statNames.length); i++) {
            if (typeof ssLv[i] === "number") stats[statNames[i]] = roundNum(ssLv[i]);
          }
        } else {
          for (let i = 1; i <= statNames.length; i++) {
            const val = ssLv[String(i)] ?? ssLv[i];
            if (typeof val === "number") stats[statNames[i - 1]] = roundNum(val);
          }
        }
        if (Object.keys(stats).length > 0) snap.stats = stats;
      }

      if (Object.keys(snap).length > 0) {
        levels[String(lv)] = snap;
      }
    }

    // Fallback: if spiritReservationFlat wasn't in targetLevels, check level 1 or any level
    if (spiritCost === undefined) {
      for (const lv of availableLevels) {
        const lvObj = getLuaIndex(rawLevels, lv);
        if (typeof lvObj?.spiritReservationFlat === "number" && lvObj.spiritReservationFlat > 0) {
          spiritCost = lvObj.spiritReservationFlat;
          break;
        }
      }
    }

    const weaponTypes =
      def?.weaponTypes && typeof def.weaponTypes === "object"
        ? Object.entries(def.weaponTypes)
            .filter(([, v]) => v === true)
            .map(([k]) => k)
            .sort()
        : undefined;

    const qualityStats = [];
    if (def?.qualityStats && typeof def.qualityStats === "object") {
      const qList = Array.isArray(def.qualityStats) ? def.qualityStats : Object.values(def.qualityStats);
      for (const q of qList) {
        if (Array.isArray(q) && typeof q[0] === "string" && typeof q[1] === "number") {
          qualityStats.push({ stat: q[0], perQuality: roundNum(q[1]) });
        }
      }
    }

    const rec = {
      name: String(g.name).trim(),
      gemId,
      grantedEffectId: effectId || undefined,
      kind: spiritCost && !isSupport ? "spirit" : kind,
      ...(typeof g.gemType === "string" ? { gemType: g.gemType } : {}),
      tags,
      ...(typeof g.tagString === "string" && g.tagString.trim() ? { tagString: g.tagString.trim() } : {}),
      req: {
        str: typeof g.reqStr === "number" ? g.reqStr : 0,
        dex: typeof g.reqDex === "number" ? g.reqDex : 0,
        int: typeof g.reqInt === "number" ? g.reqInt : 0,
      },
      ...(typeof g.Tier === "number" && g.Tier > 0 ? { tier: g.Tier } : {}),
      ...(typeof g.naturalMaxLevel === "number" ? { naturalMaxLevel: g.naturalMaxLevel } : {}),
      ...(typeof def?.castTime === "number" && def.castTime > 0 ? { castTime: roundNum(def.castTime) } : {}),
      ...(firstCrit !== undefined ? { critChance: firstCrit } : {}),
      ...(spiritCost !== undefined ? { spiritCost } : {}),
      ...(weaponTypes && weaponTypes.length > 0 ? { weaponTypes } : {}),
      ...(typeof g.weaponRequirements === "string" ? { weaponRequirements: g.weaponRequirements } : {}),
      ...(typeof statSet1?.baseEffectiveness === "number"
        ? { baseEffectiveness: roundNum(statSet1.baseEffectiveness) }
        : {}),
      ...(typeof statSet1?.incrementalEffectiveness === "number"
        ? { incrementalEffectiveness: roundNum(statSet1.incrementalEffectiveness) }
        : {}),
      ...(Object.keys(constantStats).length > 0 ? { constantStats } : {}),
      ...(qualityStats.length > 0 ? { qualityStats } : {}),
      ...(typeof def?.description === "string" && def.description.trim()
        ? { description: def.description.replace(/\s+/g, " ").trim() }
        : {}),
      levels,
    };

    entries.push(rec);
  }

  entries.sort((a, b) => a.name.localeCompare(b.name) || a.gemId.localeCompare(b.gemId));
  return entries;
}

function cleanKeywordText(raw) {
  if (typeof raw !== "string") return "";
  let s = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  s = s.replace(/<<[^>]+>>/g, "");
  // Unwrap PoE2 rich text tags like <rgb(...)>{text}, <italic>{text}, <font:...>{text}
  for (let i = 0; i < 4; i++) {
    const next = s.replace(/<[a-zA-Z][^>]*>\{([^{}]*)\}/g, "$1");
    if (next === s) break;
    s = next;
  }
  s = s.replace(/<[^>]+>/g, "");
  // Unwrap keyword links [Id|Display] -> Display, [Keyword] -> Keyword
  s = s.replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2");
  s = s.replace(/\[([^\]]+)\]/g, "$1");
  return s
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

function extractKeywords(pobDir) {
  const path = join(pobDir, "Data", "KeywordPopups.lua");
  const raw = parseLuaReturn(readFileSync(path, "utf8"));
  const out = {};
  for (const [id, entry] of Object.entries(raw || {})) {
    if (!entry || typeof entry !== "object") continue;
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    const description = cleanKeywordText(entry.description);
    if (!name || !description) continue;
    out[id] = { id, name, description };
  }
  const sorted = {};
  for (const id of Object.keys(out).sort((a, b) => a.localeCompare(b))) {
    sorted[id] = out[id];
  }
  return sorted;
}

function inferSkillDamageTypes(def) {
  if (!def || typeof def !== "object") return [];
  const found = new Set();
  const st = def.skillTypes;
  if (st && typeof st === "object") {
    for (const [k, v] of Object.entries(st)) {
      if (v !== true) continue;
      for (const el of DAMAGE_ELEMENTS) {
        if (k === `SkillType.${el[0].toUpperCase()}${el.slice(1)}`) {
          found.add(el);
        }
      }
    }
  }
  const statSet1 = Array.isArray(def.statSets) ? def.statSets[0] : def.statSets?.["1"] ?? def.statSets?.[1];
  const checkText = (txt) => {
    if (typeof txt !== "string") return;
    const lower = txt.toLowerCase();
    for (const el of DAMAGE_ELEMENTS) {
      if (
        lower.includes(`_${el}_damage`) ||
        lower.includes(`${el}_damage_`) ||
        lower.includes(`damage_as_extra_${el}`) ||
        lower.includes(`convert_to_${el}`)
      ) {
        found.add(el);
      }
    }
  };
  for (const s of toStringArray(statSet1?.stats)) checkText(s);
  if (statSet1?.constantStats && typeof statSet1.constantStats === "object") {
    const list = Array.isArray(statSet1.constantStats)
      ? statSet1.constantStats
      : Object.values(statSet1.constantStats);
    for (const pair of list) {
      if (Array.isArray(pair)) checkText(pair[0]);
    }
  }
  if (statSet1?.statMap && typeof statSet1.statMap === "object") {
    for (const k of Object.keys(statSet1.statMap)) checkText(k);
  }
  return DAMAGE_ELEMENTS.filter((el) => found.has(el));
}

function extractSpectres(pobDir) {
  const spectreSkills = {};
  for (const sf of ["spectre.lua", "minion.lua"]) {
    const sp = join(pobDir, "Data", "Skills", sf);
    if (!existsSync(sp)) continue;
    const parsed = extractNamedTableAssignments(readFileSync(sp, "utf8"), "skills");
    for (const [id, def] of Object.entries(parsed)) {
      if (!spectreSkills[id]) spectreSkills[id] = def;
    }
  }

  const skillMeta = {};
  for (const [id, def] of Object.entries(spectreSkills)) {
    const name = typeof def?.name === "string" ? def.name.trim() : "";
    const damageTypes = inferSkillDamageTypes(def);
    if (name || damageTypes.length > 0) {
      skillMeta[id] = { name, damageTypes };
    }
  }

  const sources = [
    { file: "Spectres.lua", isMinion: false },
    { file: "Minions.lua", isMinion: true },
  ];
  const seenIds = new Set();
  const spectres = [];

  for (const srcInfo of sources) {
    const path = join(pobDir, "Data", srcInfo.file);
    if (!existsSync(path)) continue;
    const raw = extractNamedTableAssignments(readFileSync(path, "utf8"), "minions");
    for (const [id, m] of Object.entries(raw || {})) {
      if (seenIds.has(id)) continue;
      if (!m || typeof m !== "object" || typeof m.name !== "string") continue;
      const spiritCost = typeof m.spectreReservation === "number" ? m.spectreReservation : null;
      if (spiritCost === null) continue;
      seenIds.add(id);

      const skills = toStringArray(m.skillList);
      const dmgSet = new Set();
      const skillNameSet = new Set();
      for (const skId of skills) {
        const meta = skillMeta[skId];
        if (!meta) continue;
        if (meta.name && meta.name !== "Melee") skillNameSet.add(meta.name);
        for (const el of meta.damageTypes) dmgSet.add(el);
      }
      const tags = toStringArray(m.monsterTags);
      if (dmgSet.size === 0) {
        for (const el of DAMAGE_ELEMENTS) {
          if (tags.includes(`${el}_affinity`)) dmgSet.add(el);
        }
      }
      const damageTypes = DAMAGE_ELEMENTS.filter((el) => dmgSet.has(el));
      const skillNames = [...skillNameSet].sort((a, b) => a.localeCompare(b));

      spectres.push({
        id,
        name: m.name.trim(),
        spiritCost,
        ...(srcInfo.isMinion ? { isMinion: true } : {}),
        ...(typeof m.companionReservation === "number" ? { companionReservation: roundNum(m.companionReservation, 2) } : {}),
        ...(typeof m.life === "number" ? { lifeMult: roundNum(m.life, 3) } : {}),
        ...(typeof m.damage === "number" ? { damageMult: roundNum(m.damage, 3) } : {}),
        ...(typeof m.damageSpread === "number" ? { damageSpread: roundNum(m.damageSpread, 3) } : {}),
        ...(typeof m.armour === "number" ? { armour: roundNum(m.armour, 3) } : {}),
        ...(typeof m.evasion === "number" ? { evasion: roundNum(m.evasion, 3) } : {}),
        ...(typeof m.energyShield === "number" ? { energyShield: roundNum(m.energyShield, 3) } : {}),
        resists: {
          fire: typeof m.fireResist === "number" ? m.fireResist : 0,
          cold: typeof m.coldResist === "number" ? m.coldResist : 0,
          lightning: typeof m.lightningResist === "number" ? m.lightningResist : 0,
          chaos: typeof m.chaosResist === "number" ? m.chaosResist : 0,
        },
        ...(typeof m.attackTime === "number" ? { attackTime: roundNum(m.attackTime, 3) } : {}),
        ...(typeof m.attackRange === "number" ? { attackRange: roundNum(m.attackRange, 2) } : {}),
        ...(typeof m.critChance === "number" ? { critChance: roundNum(m.critChance, 2) } : {}),
        ...(typeof m.baseMovementSpeed === "number" ? { movementSpeed: m.baseMovementSpeed } : {}),
        ...(typeof m.monsterCategory === "string" ? { category: m.monsterCategory } : {}),
        tags,
        spawnAreas: toStringArray(m.spawnLocation),
        skills,
        ...(skillNames.length > 0 ? { skillNames } : {}),
        ...(damageTypes.length > 0 ? { damageTypes } : {}),
      });
    }
  }

  spectres.sort((a, b) => a.name.localeCompare(b.name) || a.spiritCost - b.spiritCost);
  return spectres;
}

function getNumericStringLines(entry) {
  if (!entry || typeof entry !== "object") return [];
  if (Array.isArray(entry)) {
    return entry.filter((x) => typeof x === "string" && x.trim().length > 0).map((s) => s.trim());
  }
  return Object.keys(entry)
    .filter((k) => /^\d+$/.test(k) && typeof entry[k] === "string" && entry[k].trim().length > 0)
    .sort((a, b) => Number(a) - Number(b))
    .map((k) => entry[k].trim());
}

function getPositiveWeightSlots(entry) {
  const weightKeys = toStringArray(entry?.weightKey);
  const weightVals = Array.isArray(entry?.weightVal)
    ? entry.weightVal
    : entry?.weightVal && typeof entry.weightVal === "object"
      ? Object.keys(entry.weightVal)
          .filter((k) => /^\d+$/.test(k))
          .sort((a, b) => Number(a) - Number(b))
          .map((k) => entry.weightVal[k])
      : [];
  const slots = [];
  for (let i = 0; i < weightKeys.length; i++) {
    const slot = weightKeys[i];
    const w = typeof weightVals[i] === "number" ? weightVals[i] : 0;
    if (w > 0 && slot !== "default") slots.push(slot);
  }
  if (slots.length === 0) {
    for (let i = 0; i < weightKeys.length; i++) {
      const slot = weightKeys[i];
      const w = typeof weightVals[i] === "number" ? weightVals[i] : 0;
      if (w > 0) slots.push(slot);
    }
  }
  return slots;
}

function extractSimpleModFile(pobDir, fileName, sourceLabel, defaultSlot) {
  const path = join(pobDir, "Data", fileName);
  const raw = parseLuaReturn(readFileSync(path, "utf8"));
  const out = [];
  for (const [id, entry] of Object.entries(raw || {})) {
    if (!entry || typeof entry !== "object") continue;
    const lines = getNumericStringLines(entry);
    if (lines.length === 0) continue;
    const slots = getPositiveWeightSlots(entry);
    const resolvedSlots = slots.length > 0 ? slots : defaultSlot ? [defaultSlot] : [];
    const tags = toStringArray(entry.modTags);
    const rec = {
      id,
      source: sourceLabel,
      ...(typeof entry.affix === "string" && entry.affix.trim() ? { affix: entry.affix.trim() } : {}),
      ...(typeof entry.type === "string" && entry.type.trim() ? { type: entry.type.trim() } : {}),
      text: lines.join("; "),
      ...(lines.length > 1 ? { lines } : {}),
      ...(resolvedSlots.length > 0 ? { slots: resolvedSlots } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(typeof entry.level === "number" ? { level: entry.level } : {}),
      ...(typeof entry.group === "string" && entry.group.trim() ? { group: entry.group.trim() } : {}),
    };
    out.push(rec);
  }
  out.sort((a, b) => a.text.localeCompare(b.text) || a.id.localeCompare(b.id));
  return out;
}

function extractRuneMods(pobDir) {
  const path = join(pobDir, "Data", "ModRunes.lua");
  const raw = parseLuaReturn(readFileSync(path, "utf8"));
  const out = [];
  for (const [itemName, slotMap] of Object.entries(raw || {})) {
    if (!slotMap || typeof slotMap !== "object") continue;
    // Merge identical mod lines + metadata across slots for compactness
    const grouped = new Map();
    for (const [slot, entry] of Object.entries(slotMap)) {
      if (!entry || typeof entry !== "object") continue;
      const lines = getNumericStringLines(entry);
      if (lines.length === 0) continue;
      const text = lines.join("; ");
      const type = typeof entry.type === "string" ? entry.type : undefined;
      const limit = typeof entry.limit === "number" ? entry.limit : undefined;
      const level = typeof entry.levelReq === "number" ? entry.levelReq : undefined;
      const key = `${type || ""}|${limit ?? ""}|${level ?? ""}|${text}`;
      let group = grouped.get(key);
      if (!group) {
        group = { text, lines, type, limit, level, slots: [] };
        grouped.set(key, group);
      }
      group.slots.push(slot);
    }
    let idx = 0;
    for (const g of grouped.values()) {
      idx++;
      const slots = g.slots.sort((a, b) => a.localeCompare(b));
      out.push({
        id: grouped.size === 1 ? itemName : `${itemName}::${idx}`,
        source: "rune",
        name: itemName,
        ...(g.type ? { type: g.type } : {}),
        text: g.text,
        ...(g.lines.length > 1 ? { lines: g.lines } : {}),
        slots,
        ...(g.level !== undefined ? { level: g.level } : {}),
        ...(g.limit !== undefined ? { limit: g.limit } : {}),
      });
    }
  }
  out.sort((a, b) => (a.name || "").localeCompare(b.name || "") || a.id.localeCompare(b.id));
  return out;
}

function extractCharmEmpowerments(pobDir) {
  const path = join(pobDir, "Data", "CharmEmpowerments.lua");
  const raw = parseLuaReturn(readFileSync(path, "utf8"));
  const out = [];
  for (const [charmName, linesRaw] of Object.entries(raw || {})) {
    const lines = toStringArray(linesRaw);
    if (lines.length === 0) continue;
    const title = charmName.replace(/\b([a-z])/g, (m) => m.toUpperCase());
    out.push({
      id: `charm_empowerment:${charmName}`,
      source: "charm_empowerment",
      name: title,
      text: lines.join("; "),
      ...(lines.length > 1 ? { lines } : {}),
      slots: ["charm"],
      tags: ["charm", "empowerment"],
    });
  }
  out.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  return out;
}

function extractEssenceMods(pobDir) {
  const essencePath = join(pobDir, "Data", "Essence.lua");
  const essencesRaw = parseLuaReturn(readFileSync(essencePath, "utf8"));

  // Build modId -> resolved text map from ModItem.lua & ModItemExclusive.lua
  const modTextById = {};
  for (const mf of ["ModItem.lua", "ModItemExclusive.lua"]) {
    const mp = join(pobDir, "Data", mf);
    if (!existsSync(mp)) continue;
    const modRaw = parseLuaReturn(readFileSync(mp, "utf8"));
    for (const [modId, entry] of Object.entries(modRaw || {})) {
      if (modTextById[modId]) continue;
      const lines = getNumericStringLines(entry);
      if (lines.length > 0) modTextById[modId] = lines.join("; ");
    }
  }

  const out = [];
  for (const [id, entry] of Object.entries(essencesRaw || {})) {
    if (!entry || typeof entry !== "object" || typeof entry.name !== "string") continue;
    const modsMap = entry.mods && typeof entry.mods === "object" ? entry.mods : {};
    const bySlot = {};
    const uniqueTexts = new Set();
    const slots = [];
    for (const [slot, modId] of Object.entries(modsMap)) {
      if (typeof modId !== "string") continue;
      slots.push(slot);
      const resolved = modTextById[modId] || modId;
      bySlot[slot] = resolved;
      uniqueTexts.add(resolved);
    }
    slots.sort((a, b) => a.localeCompare(b));
    const lines = [...uniqueTexts];
    const shortId = id.replace(/^Metadata\/Items\/Currency\//, "");
    out.push({
      id: shortId,
      source: "essence",
      name: entry.name.trim(),
      ...(typeof entry.type === "string" && entry.type.trim() ? { type: entry.type.trim() } : {}),
      text: lines.length > 0 ? lines.join(" | ") : `${entry.name.trim()} (Desecration / Special)`,
      ...(lines.length > 1 ? { lines } : {}),
      ...(slots.length > 0 ? { slots } : {}),
      ...(typeof entry.tierLevel === "number" ? { level: entry.tierLevel } : {}),
      ...(Object.keys(bySlot).length > 0 ? { bySlot } : {}),
      tags: ["essence", ...(typeof entry.type === "string" ? [entry.type.toLowerCase()] : [])],
    });
  }
  out.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  return out;
}

function formatWaystoneLine(template, tierVals, offset = 0) {
  if (typeof template !== "string") return { text: "", count: 0 };
  let line = template.replace(/\^[xX][0-9a-fA-F]{6}|\^\d/g, "").trim();
  if (!Array.isArray(tierVals) || tierVals.length === 0) return { text: line, count: 0 };

  const placeholders = [...line.matchAll(/\(%d to %d\)|%d/g)];
  if (placeholders.length === 0) return { text: line, count: 0 };

  const isNested = Array.isArray(tierVals[0]) && Array.isArray(tierVals[0][0]);
  let result = "";
  let lastIdx = 0;
  for (let i = 0; i < placeholders.length; i++) {
    const p = offset + i;
    const match = placeholders[i];
    result += line.slice(lastIdx, match.index);
    const token = match[0];
    const valsForSlot = [];
    for (const tv of tierVals) {
      if (isNested && Array.isArray(tv)) {
        const sub = tv[p];
        if (Array.isArray(sub) && sub.length === 2) valsForSlot.push(`${sub[0]}-${sub[1]}`);
        else if (typeof sub === "number") valsForSlot.push(String(sub));
      } else if (Array.isArray(tv) && tv.length === 2 && token === "(%d to %d)") {
        valsForSlot.push(`${tv[0]}-${tv[1]}`);
      } else if (Array.isArray(tv) && typeof tv[p] === "number") {
        valsForSlot.push(String(tv[p]));
      } else if (typeof tv === "number") {
        valsForSlot.push(String(tv));
      }
    }
    result += valsForSlot.length > 0 ? `(${valsForSlot.join("/")})` : token;
    lastIdx = match.index + token.length;
  }
  result += line.slice(lastIdx);
  return { text: result.replace(/%%/g, "%"), count: placeholders.length };
}

function extractWaystoneMods(pobDir) {
  const path = join(pobDir, "Data", "ModMap.lua");
  const raw = parseLuaReturn(readFileSync(path, "utf8"));
  const affixData = raw?.AffixData && typeof raw.AffixData === "object" ? raw.AffixData : {};
  const out = [];
  for (const [name, entry] of Object.entries(affixData)) {
    if (!entry || typeof entry !== "object") continue;
    const rawLines = toStringArray(entry.tooltipLines);
    const vals = Array.isArray(entry.values) ? entry.values : [];
    const lines = [];
    let offset = 0;
    for (const rl of rawLines) {
      const formatted = formatWaystoneLine(rl, vals, offset);
      offset += formatted.count;
      if (formatted.text) lines.push(formatted.text);
    }
    if (lines.length === 0) continue;
    out.push({
      id: `waystone:${name}`,
      source: "waystone",
      name,
      affix: name,
      ...(typeof entry.type === "string" ? { type: entry.type } : {}),
      text: lines.join("; "),
      ...(lines.length > 1 ? { lines } : {}),
      slots: ["waystone"],
      tags: ["waystone", "map"],
    });
  }
  out.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  return out;
}

function extractExtendedMods(pobDir) {
  return [
    ...extractSimpleModFile(pobDir, "ModVeiled.lua", "desecrated", "desecrated"),
    ...extractRuneMods(pobDir),
    ...extractSimpleModFile(pobDir, "ModJewel.lua", "jewel", "jewel"),
    ...extractSimpleModFile(pobDir, "ModFlask.lua", "flask", "flask"),
    ...extractSimpleModFile(pobDir, "ModCharm.lua", "charm", "charm"),
    ...extractCharmEmpowerments(pobDir),
    ...extractEssenceMods(pobDir),
    ...extractWaystoneMods(pobDir),
  ];
}

/**
 * PoE 1-only boss names inherited verbatim from upstream PoB1 `Data/BossSkills.lua`.
 * Keep genuine PoE 2 1.0 bosses (e.g. Atziri, Arbiter, Xesht, Olroth, Kulemak, Sevira).
 */
const POE1_ONLY_BOSS_SKILL_RE =
  /\b(shaper|sirus|maven|eater(?:\s+of\s+worlds)?|(?:searing\s+)?exarch|cortex|uber\s+elder|elder|aul|venarius|black\s+star|infinite\s+hunger|synthesis)\b/i;

function extractBossSkills(pobDir) {
  const path = join(pobDir, "Data", "BossSkills.lua");
  const raw = parseLuaReturn(readFileSync(path, "utf8"));
  const skillsMap = raw?.bossSkills && typeof raw.bossSkills === "object" ? raw.bossSkills : {};
  const out = [];
  for (const [name, entry] of Object.entries(skillsMap)) {
    if (!entry || typeof entry !== "object") continue;
    if (POE1_ONLY_BOSS_SKILL_RE.test(name)) continue;
    const dmKeys =
      entry.DamageMultipliers && typeof entry.DamageMultipliers === "object"
        ? Object.keys(entry.DamageMultipliers)
        : [];
    const pen = {};
    if (entry.DamagePenetrations && typeof entry.DamagePenetrations === "object") {
      for (const [k, v] of Object.entries(entry.DamagePenetrations)) {
        if (typeof v === "number") pen[k] = v;
      }
    }
    const flags = [];
    const baseStats = entry.additionalStats?.base;
    if (baseStats && typeof baseStats === "object") {
      for (const [k, v] of Object.entries(baseStats)) {
        if (v === "flag") flags.push(k);
        else if (typeof v === "number") flags.push(`${k}=${v}`);
      }
    }
    const tooltip =
      typeof entry.tooltip === "string"
        ? entry.tooltip.replace(/\^[xX][0-9a-fA-F]{6}|\^\d/g, "").replace(/\s+/g, " ").trim()
        : undefined;
    out.push({
      name,
      damageType: typeof entry.DamageType === "string" ? entry.DamageType : "Unknown",
      damageElements: dmKeys.sort((a, b) => a.localeCompare(b)),
      ...(Object.keys(pen).length > 0 ? { penetration: pen } : {}),
      ...(typeof entry.speed === "number" ? { speedMs: entry.speed } : {}),
      ...(typeof entry.critChance === "number" ? { critChance: entry.critChance } : {}),
      ...(typeof entry.UberDamageMultiplier === "number"
        ? { uberDamageMultiplier: roundNum(entry.UberDamageMultiplier, 3) }
        : {}),
      ...(flags.length > 0 ? { flags: flags.sort((a, b) => a.localeCompare(b)) } : {}),
      ...(tooltip ? { tooltip } : {}),
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

function extractWorldAreas(pobDir) {
  const path = join(pobDir, "Data", "WorldAreas.lua");
  const raw = extractNamedTableAssignments(readFileSync(path, "utf8"), "worldAreas");
  const out = [];
  for (const [id, entry] of Object.entries(raw || {})) {
    if (!entry || typeof entry !== "object") continue;
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    const baseName = typeof entry.baseName === "string" ? entry.baseName.trim() : name;
    if (!name) continue;
    const tags = toStringArray(entry.tags);
    const desc =
      typeof entry.description === "string" && entry.description.trim()
        ? entry.description.replace(/\s+/g, " ").trim()
        : undefined;
    out.push({
      id,
      name,
      baseName,
      ...(typeof entry.act === "number" ? { act: entry.act } : {}),
      level: typeof entry.level === "number" ? entry.level : 0,
      isMap: entry.isMap === true,
      isHideout: entry.isHideout === true,
      ...(tags.length > 0 ? { tags } : {}),
      ...(desc ? { description: desc } : {}),
    });
  }
  out.sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  return out;
}

function extractRenamedBases(pobDir) {
  const path = join(pobDir, "Data", "RenamedBases_1_0.lua");
  const raw = parseLuaReturn(readFileSync(path, "utf8"));
  const sorted = {};
  for (const oldName of Object.keys(raw || {}).sort((a, b) => a.localeCompare(b))) {
    const newName = raw[oldName];
    if (typeof newName === "string" && newName.trim()) {
      sorted[oldName] = newName.trim();
    }
  }
  return sorted;
}

function extractVaalEnchants(pobDir) {
  const path = join(pobDir, "Data", "ModCorrupted.lua");
  const raw = parseLuaReturn(readFileSync(path, "utf8"));
  const mods = [];
  const bySlot = {};

  for (const [id, entry] of Object.entries(raw || {})) {
    if (!entry || typeof entry !== "object") continue;
    const modText =
      typeof entry["1"] === "string"
        ? entry["1"].trim()
        : Array.isArray(entry) && typeof entry[0] === "string"
          ? entry[0].trim()
          : "";
    if (!modText) continue;

    const weightKeys = toStringArray(entry.weightKey);
    const weightVals = Array.isArray(entry.weightVal)
      ? entry.weightVal
      : entry.weightVal && typeof entry.weightVal === "object"
        ? Object.keys(entry.weightVal)
            .filter((k) => /^\d+$/.test(k))
            .sort((a, b) => Number(a) - Number(b))
            .map((k) => entry.weightVal[k])
        : [];

    const weights = {};
    const slots = [];
    for (let i = 0; i < weightKeys.length; i++) {
      const slot = weightKeys[i];
      const w = typeof weightVals[i] === "number" ? weightVals[i] : 0;
      if (slot === "default" && w === 0) continue;
      if (w > 0) {
        weights[slot] = w;
        slots.push(slot);
      }
    }

    const modTags = toStringArray(entry.modTags);
    const modRecord = {
      id,
      mod: modText,
      group: typeof entry.group === "string" ? entry.group : "",
      slots,
      weights,
      tags: modTags,
    };
    mods.push(modRecord);

    for (const slot of slots) {
      if (!bySlot[slot]) bySlot[slot] = [];
      bySlot[slot].push({
        id,
        mod: modText,
        weight: weights[slot],
        group: modRecord.group,
        tags: modTags,
      });
    }
  }

  mods.sort((a, b) => a.mod.localeCompare(b.mod) || a.id.localeCompare(b.id));
  const sortedBySlot = {};
  for (const slot of Object.keys(bySlot).sort((a, b) => a.localeCompare(b))) {
    sortedBySlot[slot] = bySlot[slot].sort((a, b) => b.weight - a.weight || a.mod.localeCompare(b.mod));
  }

  return { bySlot: sortedBySlot, mods };
}

function extractAnoints(tree) {
  const emotionsPath = resolve(ROOT, "data/emotions-1.0.json");
  const emotionsPack = JSON.parse(readFileSync(emotionsPath, "utf8"));
  const anoints = {};

  for (const entry of emotionsPack.notables || []) {
    if (!entry?.name || !Array.isArray(entry.recipe) || entry.recipe.length === 0) continue;
    const treeNode = entry.nodeId != null ? tree.nodes?.[String(entry.nodeId)] : undefined;
    const stats =
      Array.isArray(entry.stats) && entry.stats.length > 0
        ? entry.stats
        : Array.isArray(treeNode?.s)
          ? treeNode.s
          : [];
    anoints[entry.name] = {
      nodeId: entry.nodeId,
      name: entry.name,
      stats,
      emotions: entry.recipe,
      emotionsShort: Array.isArray(entry.recipeShort) ? entry.recipeShort : [],
      provenance: entry.recipe_provenance || "confirmed_1_0",
    };
  }

  const sorted = {};
  for (const name of Object.keys(anoints).sort((a, b) => a.localeCompare(b))) {
    sorted[name] = anoints[name];
  }
  return sorted;
}

function main() {
  const { pobDir, out } = parseArgs(process.argv.slice(2));
  const dataDir = join(pobDir, "Data");
  if (!existsSync(dataDir)) {
    throw new Error(`PoB2 Data directory not found at "${dataDir}". Set --pob-dir or POB2_DATA_DIR.`);
  }

  const treePath = resolve(ROOT, "data/tree-1.0.json.gz");
  const tree = JSON.parse(gunzipSync(readFileSync(treePath)).toString("utf8"));

  const keywords = extractKeywords(pobDir);
  const ascendancies = extractAscendancies(tree);
  const gem_scaling = extractGemsAndScaling(pobDir);
  const spectres = extractSpectres(pobDir);
  const mods_extended = extractExtendedMods(pobDir);
  const vaal_enchants = extractVaalEnchants(pobDir);
  const anoints = extractAnoints(tree);
  const boss_skills = extractBossSkills(pobDir);
  const world_areas = extractWorldAreas(pobDir);
  const renamed_bases = extractRenamedBases(pobDir);

  const pack = {
    version: "1_0",
    source: {
      license: "MIT (clean-room extraction from local PoB2 Community 1.0.1 data & repo tree/emotion packs)",
      pob: "Path of Building Community (PoE2) 1.0.1",
      files: [
        "Data/KeywordPopups.lua",
        "Data/Gems.lua",
        ...SKILL_FILES.map((f) => `Data/Skills/${f}`),
        "Data/Spectres.lua",
        "Data/Minions.lua",
        "Data/Skills/spectre.lua",
        "Data/Skills/minion.lua",
        "Data/ModCorrupted.lua",
        "Data/ModVeiled.lua",
        "Data/ModRunes.lua",
        "Data/ModJewel.lua",
        "Data/ModFlask.lua",
        "Data/ModCharm.lua",
        "Data/CharmEmpowerments.lua",
        "Data/Essence.lua",
        "Data/ModItem.lua",
        "Data/ModItemExclusive.lua",
        "Data/ModMap.lua",
        "Data/BossSkills.lua",
        "Data/WorldAreas.lua",
        "Data/RenamedBases_1_0.lua",
        "data/tree-1.0.json.gz",
        "data/emotions-1.0.json",
      ],
      generated: new Date().toISOString().slice(0, 10),
    },
    keywords,
    ascendancies,
    gem_scaling,
    spectres,
    mods_extended,
    vaal_enchants,
    anoints,
    boss_skills,
    world_areas,
    renamed_bases,
  };

  const jsonBytes = Buffer.from(JSON.stringify(pack), "utf8");
  const gzBytes = gzipSync(jsonBytes, { level: 9 });

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, gzBytes);

  const ascCount = Object.keys(ascendancies).length;
  const ascNotableCount = Object.values(ascendancies).reduce((acc, a) => acc + a.notables.length, 0);
  const activeCount = gem_scaling.filter((g) => g.kind === "active").length;
  const spiritGemCount = gem_scaling.filter((g) => g.kind === "spirit").length;
  const supportCount = gem_scaling.filter((g) => g.kind === "support").length;
  const vaalSlotCount = Object.keys(vaal_enchants.bySlot).length;
  const extBySource = {};
  for (const m of mods_extended) {
    extBySource[m.source] = (extBySource[m.source] || 0) + 1;
  }

  console.log(`Wrote ${out}`);
  console.log(`  raw JSON: ${(jsonBytes.length / 1024).toFixed(1)} KB`);
  console.log(`  gzipped:  ${(gzBytes.length / 1024).toFixed(1)} KB (${(gzBytes.length / (1024 * 1024)).toFixed(3)} MB)`);
  console.log(`  keywords:     ${Object.keys(keywords).length}`);
  console.log(`  ascendancies: ${ascCount} (${ascNotableCount} notables)`);
  console.log(`  gem_scaling:  ${gem_scaling.length} (${activeCount} active, ${spiritGemCount} spirit, ${supportCount} support)`);
  console.log(`  spectres:     ${spectres.length} (${spectres.filter((s) => s.damageTypes?.length).length} w/ damageTypes)`);
  console.log(`  mods_extended:${mods_extended.length} ${JSON.stringify(extBySource)}`);
  console.log(`  vaal_enchants:${vaal_enchants.mods.length} mods across ${vaalSlotCount} slots`);
  console.log(`  anoints:      ${Object.keys(anoints).length}`);
  console.log(`  boss_skills:  ${boss_skills.length}`);
  console.log(`  world_areas:  ${world_areas.length} (${world_areas.filter((a) => a.isMap).length} maps)`);
  console.log(`  renamed_bases:${Object.keys(renamed_bases).length}`);
}

main();
