#!/usr/bin/env node
/**
 * Extracts compact PoE2 1.0.0 game data packs from a local Path of Building (PoE2) installation:
 *   - data/runes-1.0.json          (Data/ModRunes.lua)
 *   - data/skill-scaling-1.0.json  (Data/Skills/*.lua)
 *   - data/bases-1.0.json          (Data/Bases/*.lua)
 *   - data/emotions-1.0.json       (Data/LiquidEmotions.lua + TreeData/0_5/tree.lua recipes)
 *   - data/quests-1.0.json         (Data/QuestRewards.lua)
 *
 * Usage:
 *   node scripts/extract-gamedata.mjs [--pob-dir <path>] [--out-dir <path>]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

function parseArgs(argv) {
  let pobDir = process.env.POB2_DATA_DIR;
  let outDir = resolve(ROOT, "data");
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--pob-dir" && argv[i + 1]) {
      pobDir = resolve(process.cwd(), argv[++i]);
    } else if (argv[i] === "--out-dir" && argv[i + 1]) {
      outDir = resolve(process.cwd(), argv[++i]);
    }
  }
  if (!pobDir) {
    const appData =
      process.env.APPDATA || join(process.env.USERPROFILE || process.env.HOME || "", "AppData", "Roaming");
    const candidates = [
      join(appData, "Path of Building Community (PoE2)"),
      join(process.env.HOME || "", ".local", "share", "Path of Building Community (PoE2)"),
    ];
    pobDir = candidates.find((p) => p && existsSync(p)) || candidates[0];
  }
  return { pobDir, outDir };
}

/**
 * Deterministic Lua literal/table parser.
 * Supports pure Lua tables as well as dotted enum keys (`[SkillType.Attack]`),
 * function-call values (`mod(...)`), and binary arithmetic/concat expressions in PoB2 data files.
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
        // Check not preceded by '.' or ':'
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
        `Unexpected char "${source[pos]}" at offset ${pos} near: ${JSON.stringify(source.slice(Math.max(0, pos - 60), pos + 60))}`,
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
      if (source.startsWith("return", pos)) {
        pos += 6;
      }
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
    // Ensure match is at statement boundary (not inside comment or identifier)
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
    const key = parser.parseReturn(); // parses string key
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

function extractRunes(pobDir) {
  const path = join(pobDir, "Data", "ModRunes.lua");
  const raw = parseLuaReturn(readFileSync(path, "utf8"));
  const runes = {};
  // Rune names absent from the live 1.0 item pool even though PoB2's ModRunes.lua
  // still contains them. Keep in sync with POE2_REMOVED_RUNES in src/pob/runes.ts.
  const removedRuneNames = new Set(["lesser tempered rune", "tempered rune", "greater tempered rune"]);

  for (const [name, slotMap] of Object.entries(raw || {})) {
    if (removedRuneNames.has(name.trim().toLowerCase())) continue;
    if (!slotMap || typeof slotMap !== "object") continue;
    const slots = {};
    for (const [slotName, entry] of Object.entries(slotMap)) {
      if (!entry || typeof entry !== "object") continue;
      const stats = [];
      for (const [k, v] of Object.entries(entry)) {
        if (/^\d+$/.test(k) && typeof v === "string" && v.trim()) {
          stats.push(v.trim());
        }
      }
      const tradeHashes = {};
      if (entry.tradeHashes && typeof entry.tradeHashes === "object") {
        for (const [hKey, hVal] of Object.entries(entry.tradeHashes)) {
          const texts = Array.isArray(hVal)
            ? hVal.filter((x) => typeof x === "string" && x.trim().length > 0)
            : [];
          if (texts.length > 0) {
            tradeHashes[String(hKey)] = texts;
          }
        }
      }
      slots[slotName] = {
        type: String(entry.type || "Rune"),
        localMod: Boolean(entry.localMod),
        ...(typeof entry.limit === "number" ? { limit: entry.limit } : {}),
        ...(typeof entry.limitId === "string" ? { limitId: entry.limitId } : {}),
        ...(entry.isSocketBound ? { isSocketBound: true } : {}),
        ...(typeof entry.levelReq === "number" ? { levelReq: entry.levelReq } : {}),
        stats,
        ...(Object.keys(tradeHashes).length > 0 ? { tradeHashes } : {}),
      };
    }
    if (Object.keys(slots).length > 0) {
      runes[name] = slots;
    }
  }

  return {
    version: "1_0",
    source: "Path of Building Community (PoE2) Data/ModRunes.lua",
    runeCount: Object.keys(runes).length,
    runes,
  };
}

function extractSkillScaling(pobDir) {
  const skillsDir = join(pobDir, "Data", "Skills");
  const files = ["act_dex.lua", "act_int.lua", "act_str.lua", "other.lua"];
  const skills = {};

  for (const file of files) {
    const full = join(skillsDir, file);
    if (!existsSync(full)) continue;
    const rawMap = extractNamedTableAssignments(readFileSync(full, "utf8"), "skills");
    for (const [skillId, sk] of Object.entries(rawMap)) {
      if (!sk || typeof sk !== "object" || sk.hidden) continue;
      const name = typeof sk.name === "string" ? sk.name.trim() : "";
      if (!name) continue;
      // Focus on active player gems/skills with level scaling or damage conversion
      const isPlayer = /Player$/i.test(skillId) || !sk.fromItem;
      const stList = Array.isArray(sk.skillTypes) ? [] : Object.keys(sk.skillTypes || {});
      const isSupport = Boolean(sk.support);
      if (isSupport) continue;

      const levels = {};
      if (sk.levels && typeof sk.levels === "object") {
        for (let lvl = 1; lvl <= 30; lvl++) {
          const row = sk.levels[lvl] || sk.levels[String(lvl)];
          if (!row || typeof row !== "object") continue;
          const compactLvl = {};
          if (typeof row.baseMultiplier === "number") compactLvl.baseMultiplier = row.baseMultiplier;
          if (typeof row.attackSpeedMultiplier === "number") {
            compactLvl.attackSpeedMultiplier = row.attackSpeedMultiplier;
          }
          if (typeof row.critChance === "number") compactLvl.critChance = row.critChance;
          if (Object.keys(compactLvl).length > 0) {
            levels[String(lvl)] = compactLvl;
          }
        }
      }

      const physConversion = {};
      const statSets = Array.isArray(sk.statSets) ? sk.statSets : Object.values(sk.statSets || {});
      for (const ss of statSets) {
        if (!ss || typeof ss !== "object") continue;
        const cStats = Array.isArray(ss.constantStats) ? ss.constantStats : Object.values(ss.constantStats || {});
        for (const pair of cStats) {
          if (!Array.isArray(pair) || pair.length < 2) continue;
          const statName = String(pair[0] || "");
          const val = Number(pair[1]);
          if (!Number.isFinite(val)) continue;
          const m = statName.match(/^active_skill_base_physical_damage_%_to_convert_to_(fire|cold|lightning|chaos)$/i);
          if (m) {
            const ele = m[1].toLowerCase();
            physConversion[ele] = Math.max(physConversion[ele] ?? 0, val);
          }
        }
      }

      if (Object.keys(levels).length === 0 && Object.keys(physConversion).length === 0) continue;
      if (!isPlayer && file === "other.lua") continue;

      const weaponTypes = sk.weaponTypes && typeof sk.weaponTypes === "object"
        ? Object.keys(sk.weaponTypes)
        : [];
      const isAttack = stList.some((k) => k === "SkillType.Attack");
      const isSpell = stList.some((k) => k === "SkillType.Spell");
      const damageTypes = [];
      for (const ele of ["Physical", "Fire", "Cold", "Lightning", "Chaos"]) {
        if (stList.some((k) => k === `SkillType.${ele}`)) damageTypes.push(ele.toLowerCase());
      }

      const existing = skills[name];
      const preferNew = !existing || (/Player$/i.test(skillId) && !/Player$/i.test(existing.skillId));
      if (preferNew) {
        skills[name] = {
          skillId,
          name,
          ...(isAttack ? { isAttack: true } : {}),
          ...(isSpell ? { isSpell: true } : {}),
          ...(typeof sk.castTime === "number" ? { castTime: sk.castTime } : {}),
          ...(weaponTypes.length > 0 ? { weaponTypes } : {}),
          ...(damageTypes.length > 0 ? { damageTypes } : {}),
          ...(Object.keys(physConversion).length > 0 ? { physConversion } : {}),
          levels,
        };
      }
    }
  }

  return {
    version: "1_0",
    source: "Path of Building Community (PoE2) Data/Skills/*.lua",
    skillCount: Object.keys(skills).length,
    skills,
  };
}

function extractBases(pobDir) {
  const basesDir = join(pobDir, "Data", "Bases");
  const files = readdirSync(basesDir).filter((f) => f.endsWith(".lua") && f !== "fishing.lua" && f !== "incursionlimb.lua");
  const bases = {};

  for (const file of files) {
    const full = join(basesDir, file);
    const rawMap = extractNamedTableAssignments(readFileSync(full, "utf8"), "itemBases");
    for (const [metaId, b] of Object.entries(rawMap)) {
      if (!b || typeof b !== "object" || typeof b.name !== "string") continue;
      const reqLevel = typeof b.req?.level === "number" ? b.req.level : 0;
      const tags = b.tags && typeof b.tags === "object" ? Object.keys(b.tags) : [];
      const isAccessoryOrQuiver =
        b.type === "Ring" || b.type === "Amulet" || b.type === "Belt" || b.type === "Quiver" || b.type === "Jewel";
      if (!isAccessoryOrQuiver && reqLevel < 40 && !b.implicit) continue;

      bases[b.name] = {
        metaId,
        name: b.name,
        type: String(b.type || ""),
        ...(typeof b.subType === "string" ? { subType: b.subType } : {}),
        ...(typeof b.socketLimit === "number" ? { socketLimit: b.socketLimit } : {}),
        ...(typeof b.implicit === "string" && b.implicit.trim() ? { implicit: b.implicit.trim() } : {}),
        ...(b.weapon && typeof b.weapon === "object" ? { weapon: b.weapon } : {}),
        ...(b.armour && typeof b.armour === "object" ? { armour: b.armour } : {}),
        ...(b.req && typeof b.req === "object" && Object.keys(b.req).length > 0 ? { req: b.req } : {}),
        tags,
      };
    }
  }

  return {
    version: "1_0",
    source: "Path of Building Community (PoE2) Data/Bases/*.lua",
    baseCount: Object.keys(bases).length,
    bases,
  };
}

function normalizeEmotionShortName(shortName, emotions) {
  const s = String(shortName || "").trim();
  const match = emotions.find(
    (e) =>
      e.shortName.toLowerCase() === s.toLowerCase() ||
      e.name.toLowerCase().endsWith(` ${s.toLowerCase()}`),
  );
  return match ? match.name : s;
}

function extractEmotions(pobDir) {
  const emotionsRaw = parseLuaReturn(readFileSync(join(pobDir, "Data", "LiquidEmotions.lua"), "utf8"));
  const emotions = [];
  for (const [metaId, e] of Object.entries(emotionsRaw || {})) {
    if (!e || typeof e !== "object" || typeof e.name !== "string") continue;
    const words = e.name.trim().split(/\s+/);
    const shortName = words[words.length - 1] || e.name;
    emotions.push({
      id: metaId,
      name: e.name.trim(),
      shortName,
      tierLevel: Number(e.tierLevel ?? 1),
      radiusJewel: Boolean(e.radiusJewel),
      mods: e.mods ?? {},
    });
  }

  // Extract 1.0 notable nodes & check if 1_0/tree.lua has any recipes
  const tree10 = parseLuaReturn(readFileSync(join(pobDir, "TreeData", "1_0", "tree.lua"), "utf8"));
  const tree05 = parseLuaReturn(readFileSync(join(pobDir, "TreeData", "0_5", "tree.lua"), "utf8"));

  const tree05ById = new Map();
  const tree05ByName = new Map();
  for (const [idStr, node] of Object.entries(tree05.nodes || {})) {
    if (!node || typeof node !== "object" || !node.isNotable) continue;
    const rec = Array.isArray(node.recipe) ? node.recipe : Object.values(node.recipe || {});
    const cleanedRec = rec.filter((x) => typeof x === "string" && x.trim().length > 0);
    if (cleanedRec.length === 0) continue;
    const entry = { id: Number(idStr), name: String(node.name || ""), recipe: cleanedRec };
    tree05ById.set(Number(idStr), entry);
    if (entry.name) tree05ByName.set(entry.name.toLowerCase(), entry);
  }

  const notables = [];
  for (const [idStr, node] of Object.entries(tree10.nodes || {})) {
    if (!node || typeof node !== "object" || !node.isNotable || node.ascendancyName) continue;
    const id = Number(idStr);
    const name = String(node.name || "").trim();
    if (!name) continue;
    const stats = (Array.isArray(node.stats) ? node.stats : Object.values(node.stats || {})).filter(
      (s) => typeof s === "string" && s.trim().length > 0,
    );
    const rec10 = Array.isArray(node.recipe)
      ? node.recipe.filter((x) => typeof x === "string" && x.trim().length > 0)
      : [];
    const fallback05 = tree05ById.get(id) ?? tree05ByName.get(name.toLowerCase());
    const rawRecipe = rec10.length > 0 ? rec10 : fallback05?.recipe ?? [];
    if (rawRecipe.length === 0) continue;

    notables.push({
      nodeId: id,
      name,
      stats,
      recipe: rawRecipe.map((r) => normalizeEmotionShortName(r, emotions)),
      recipeShort: rawRecipe,
      recipe_provenance: rec10.length > 0 ? "confirmed_1_0" : "inherited_from_0_5_verify_in_game",
    });
  }

  notables.sort((a, b) => a.name.localeCompare(b.name));

  return {
    version: "1_0",
    source: "Path of Building Community (PoE2) Data/LiquidEmotions.lua + TreeData/1_0/tree.lua + TreeData/0_5/tree.lua",
    emotionCount: emotions.length,
    notableRecipeCount: notables.length,
    emotions,
    notables,
  };
}

function extractQuests(pobDir) {
  const file = join(pobDir, "Data", "QuestRewards.lua");
  // PoB 0.27 moved quest rewards onto the passive tree and deleted this file; keep the existing pack, which
  // still describes the Config ticks in builds saved by older PoB (the engine allocates the tree nodes itself).
  if (!existsSync(file)) return null;
  const rawList = parseLuaReturn(readFileSync(file, "utf8"));
  const quests = [];
  let spiritTotal = 0;
  let weaponSetPointsTotal = 0;
  const eleResFixed = { fire: 0, cold: 0, lightning: 0 };
  let flatLifeTotal = 0;

  for (const q of Array.isArray(rawList) ? rawList : Object.values(rawList || {})) {
    if (!q || typeof q !== "object") continue;
    const description = String(q.Description || "");
    const area = String(q.Area || "");
    const info = String(q.Info || "");
    const configKey = q.useConfig ? `quest${description}${area}${info}` : null;
    const stat = typeof q.Stat === "string" ? q.Stat.trim() : null;
    const options = Array.isArray(q.Options) ? q.Options.map((o) => String(o).trim()) : null;
    const questPoints = typeof q.questPoints === "number" ? q.questPoints : null;

    if (stat) {
      const sp = stat.match(/\+(\d+)\s+to\s+Spirit/i);
      if (sp) spiritTotal += Number(sp[1]);
      const fr = stat.match(/\+(\d+)%\s+to\s+Fire\s+Resistance/i);
      if (fr) eleResFixed.fire += Number(fr[1]);
      const cr = stat.match(/\+(\d+)%\s+to\s+Cold\s+Resistance/i);
      if (cr) eleResFixed.cold += Number(cr[1]);
      const lr = stat.match(/\+(\d+)%\s+to\s+Lightning\s+Resistance/i);
      if (lr) eleResFixed.lightning += Number(lr[1]);
      const lf = stat.match(/\+(\d+)\s+to\s+maximum\s+Life/i);
      if (lf) flatLifeTotal += Number(lf[1]);
    }
    if (questPoints) weaponSetPointsTotal += questPoints;

    quests.push({
      act: Number(q.Act ?? 0),
      description,
      area,
      info,
      areaLevel: Number(q.AreaLevel ?? 0),
      useConfig: Boolean(q.useConfig),
      ...(configKey ? { configKey } : {}),
      ...(stat ? { stat } : {}),
      ...(options ? { options } : {}),
      ...(questPoints ? { questPoints } : {}),
    });
  }

  return {
    version: "1_0",
    source: "Path of Building Community (PoE2) Data/QuestRewards.lua",
    questCount: quests.length,
    totals: {
      spirit: spiritTotal,
      weaponSetPoints: weaponSetPointsTotal,
      eleResFixed,
      eleResFixedSum: eleResFixed.fire + eleResFixed.cold + eleResFixed.lightning,
      flatLife: flatLifeTotal,
    },
    quests,
  };
}

function readPobVersion(pobDir) {
  const manifest = join(pobDir, "manifest.xml");
  const m = existsSync(manifest) && readFileSync(manifest, "utf8").match(/<Version[^>]*number="([^"]+)"/);
  return m ? `PoB2 ${m[1]}` : "PoB2 (unknown version)";
}

function main() {
  const { pobDir, outDir } = parseArgs(process.argv.slice(2));
  if (!existsSync(join(pobDir, "Data"))) {
    console.error(`PoB2 Data directory not found at: ${pobDir}`);
    process.exit(1);
  }
  mkdirSync(outDir, { recursive: true });

  // Provenance stamped into every pack: which PoB2 release the data came from, and when.
  const sourceVersion = readPobVersion(pobDir);
  const fetchedAt = new Date().toISOString().slice(0, 10);

  const outputs = [
    ["runes-1.0.json", extractRunes(pobDir)],
    ["skill-scaling-1.0.json", extractSkillScaling(pobDir)],
    ["bases-1.0.json", extractBases(pobDir)],
    ["emotions-1.0.json", extractEmotions(pobDir)],
    ["quests-1.0.json", extractQuests(pobDir)],
  ];

  for (const [filename, data] of outputs) {
    const outPath = join(outDir, filename);
    if (!data) {
      console.log(`Skipped ${outPath}: its PoB source file is gone in ${sourceVersion}; keeping the existing pack.`);
      continue;
    }
    const json = JSON.stringify({ sourceVersion, fetchedAt, ...data });
    writeFileSync(outPath, json, "utf8");
    console.log(`Wrote ${outPath} (${(json.length / 1024).toFixed(1)} KB)`);
  }
}

main();
