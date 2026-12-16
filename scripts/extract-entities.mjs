#!/usr/bin/env node
/**
 * Generates `data/entities-1.0.json.gz`: compact PoE2 1.0 entity tables for the knowledge search.
 *
 *   uniques    PoB2 Data/Uniques (name, base, current-variant mods) joined with repoe uniques.json (item class, art)
 *   bases      repoe base_items.json (class, level, requirements, defences/weapon stats, implicit text)
 *   gems       repoe skill_gems.json (active/support/meta, tags, attribute weights)
 *   areas      repoe world_areas.json entries that list boss monsters (area level, boss metadata ids)
 *   keyItems   repoe base_items.json keys / fragments, linked to areas when their text names one
 *   monsters   PoB2 Data/Spectres.lua (life multiplier, resistances, spawn areas)
 *   levelStats repoe default_monster_stats.json (base life per monster level, before any boss multiplier)
 *
 * repoe-fork/poe2 files are fetched from the pinned commit below (or read from --repoe-dir / REPOE_DIR).
 * The repoe export has no unique-mod, boss-life or boss-resistance tables, which is why uniques and monsters
 * come from the PoB2 install (--pob-dir / POB2_DATA_DIR, same as extract-gamedata).
 *
 * Usage: node scripts/extract-entities.mjs [--repoe-dir <dir>] [--pob-dir <dir>] [--out <file>]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPOE_REPO = "https://github.com/repoe-fork/poe2";
const REPOE_COMMIT = "7e93110c833f3308300521bae822862e9f1c1c44";
const RAW = `https://raw.githubusercontent.com/repoe-fork/poe2/${REPOE_COMMIT}/data/`;

function parseArgs(argv) {
  let repoeDir = process.env.REPOE_DIR;
  let pobDir = process.env.POB2_DATA_DIR;
  let out = resolve(ROOT, "data/entities-1.0.json.gz");
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--repoe-dir" && argv[i + 1]) repoeDir = resolve(process.cwd(), argv[++i]);
    else if (argv[i] === "--pob-dir" && argv[i + 1]) pobDir = resolve(process.cwd(), argv[++i]);
    else if (argv[i] === "--out" && argv[i + 1]) out = resolve(process.cwd(), argv[++i]);
  }
  if (!pobDir) {
    const appData = process.env.APPDATA || join(process.env.USERPROFILE || process.env.HOME || "", "AppData", "Roaming");
    pobDir = [
      join(appData, "Path of Building Community (PoE2)"),
      join(process.env.HOME || "", ".local", "share", "Path of Building Community (PoE2)"),
    ].find((p) => existsSync(p));
  }
  if (!pobDir || !existsSync(pobDir)) throw new Error("PoB2 install not found; pass --pob-dir or set POB2_DATA_DIR.");
  return { repoeDir, pobDir, out };
}

async function repoeJson(repoeDir, file) {
  if (repoeDir) return JSON.parse(readFileSync(join(repoeDir, file), "utf8"));
  const res = await fetch(RAW + file);
  if (!res.ok) throw new Error(`Failed to fetch ${RAW + file}: ${res.status}`);
  return JSON.parse(await res.text());
}

/** "[Armour|Armour]" -> "Armour", "[Fire]" -> "Fire". */
const clean = (t) => String(t ?? "").replace(/\[([^\]|]*)\|([^\]]*)\]/g, "$2").replace(/\[([^\]]*)\]/g, "$1").replace(/\s*\n\s*/g, " ").trim();

// ---------- uniques (PoB2) ----------
const UNIQUE_FILES = [
  "amulet", "axe", "belt", "body", "boots", "bow", "claw", "crossbow", "dagger", "fishing", "flail", "flask", "focus", "gloves",
  "helmet", "jewel", "mace", "quiver", "ring", "sceptre", "shield", "spear", "staff", "sword", "talisman", "traptool", "wand",
].map((f) => `Uniques/${f}.lua`).concat(["Uniques/Special/Generated.lua", "Uniques/Special/race.lua"]);

function parsePobUniques(pobDir) {
  const out = [];
  for (const rel of UNIQUE_FILES) {
    const file = join(pobDir, "Data", rel);
    if (!existsSync(file)) continue;
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/\[\[\r?\n([\s\S]*?)\]\]/g)) {
      const lines = m[1].split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length < 2) continue;
      const [name, base, ...rest] = lines;
      const variants = [];
      let selected;
      let implicits = 0;
      let level;
      let league;
      const HEADER = /^(Variant:|Selected Variant:|Selected Alt Variant:|Requires|League:|Source:|Has |Sockets:|Radius:|Limited to:|Implicits:)/;
      let i = 0;
      for (; i < rest.length && HEADER.test(rest[i]); i++) {
        const l = rest[i];
        if (l.startsWith("Variant:")) variants.push(l.slice(8).trim());
        else if (l.startsWith("Selected Variant:")) selected = Number(l.slice(17));
        else if (l.startsWith("Implicits:")) implicits = Number(l.slice(10));
        else if (l.startsWith("Requires Level")) level = Number(l.replace(/\D+/g, ""));
        else if (l.startsWith("League:")) league = l.slice(7).trim();
      }
      // The PoB "Current" variant (or the last one listed) is the live version.
      const cur = selected ?? (variants.length ? (variants.findIndex((v) => /^current/i.test(v)) + 1 || variants.length) : undefined);
      const mods = [];
      for (const raw of rest.slice(i)) {
        const vt = raw.match(/\{variant:([\d,]+)\}/);
        if (vt && cur && !vt[1].split(",").map(Number).includes(cur)) continue;
        const line = clean(raw.replace(/\{[^}]*\}/g, ""));
        if (line && !/^(Has |Source:|Sockets:|Radius:|Limited to:)/.test(line) && !mods.includes(line)) mods.push(line);
      }
      out.push({ n: name, b: base, ...(level ? { l: level } : {}), ...(league ? { lg: league } : {}), i: Math.min(implicits, mods.length), m: mods });
    }
  }
  return out;
}

// ---------- monsters (PoB2 Spectres.lua) ----------
function parseSpectres(pobDir) {
  const text = readFileSync(join(pobDir, "Data", "Spectres.lua"), "utf8");
  const out = [];
  for (const chunk of text.split(/\nminions\["/).slice(1)) {
    const id = chunk.slice(0, chunk.indexOf('"'));
    const num = (k) => {
      const m = chunk.match(new RegExp(`\\n\\t${k} = (-?[\\d.]+)`));
      return m ? Number(m[1]) : undefined;
    };
    const name = (chunk.match(/\n\tname = "([^"]*)"/) || [])[1];
    const cat = (chunk.match(/\n\tmonsterCategory = "([^"]*)"/) || [])[1];
    const spawn = (chunk.match(/\n\tspawnLocation = \{([\s\S]*?)\n\t\}/) || [])[1];
    const areas = spawn ? [...spawn.matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];
    if (!name) continue;
    out.push({
      id,
      n: name,
      ...(num("life") !== undefined ? { lf: num("life") } : {}),
      r: [num("fireResist") ?? 0, num("coldResist") ?? 0, num("lightningResist") ?? 0, num("chaosResist") ?? 0],
      ...(cat ? { c: cat } : {}),
      ...(areas.length ? { a: areas } : {}),
    });
  }
  return out;
}

const EQUIP = new Set([
  "Amulet", "Ring", "Belt", "Helmet", "Body Armour", "Boots", "Gloves", "TowerShield", "Targe", "CrestShield", "Buckler", "Focus",
  "Quiver", "Jewel", "Dagger", "One Hand Sword", "Two Hand Sword", "One Hand Axe", "Two Hand Axe", "One Hand Mace", "Two Hand Mace",
  "Spear", "Claw", "Warstaff", "Flail", "Wand", "Staff", "Bow", "Crossbow", "Sceptre", "TrapTool", "Talisman", "LifeFlask", "ManaFlask", "UtilityFlask",
]);
const KEY_CLASSES = new Set(["VaultKey", "PinnacleKeyStackable", "Breachstone", "AtlasCurrency", "UltimatumKey"]);
const normName = (s) => String(s).toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();

function bossLabel(metaId, spectresById) {
  const known = spectresById.get(metaId);
  if (known) return known.n;
  const tail = metaId.split("/").pop().replace(/_+$/g, "").replace(/(Boss|Map|MAP|Tier)+$/g, "");
  return tail
    .replace(/([a-z])of(?=[A-Z])/g, "$1 of ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .trim();
}

async function main() {
  const { repoeDir, pobDir, out } = parseArgs(process.argv.slice(2));
  const [uniquesRepoe, baseItems, gems, worldAreas, monsterStats, mods] = await Promise.all(
    ["uniques.json", "base_items.json", "skill_gems.json", "world_areas.json", "default_monster_stats.json", "mods.json"].map((f) =>
      repoeJson(repoeDir, f),
    ),
  );

  // uniques: PoB mods + repoe class/art
  const repoeUnique = new Map(Object.values(uniquesRepoe).map((u) => [u.name, u]));
  const uniques = parsePobUniques(pobDir).map((u) => {
    const r = repoeUnique.get(u.n);
    return { ...u, ...(r ? { c: r.item_class } : {}) };
  });
  const have = new Set(uniques.map((u) => u.n));
  for (const r of repoeUnique.values()) {
    if (!have.has(r.name) && !r.is_alternate_art) uniques.push({ n: r.name, c: r.item_class, i: 0, m: [] });
  }
  uniques.sort((a, b) => a.n.localeCompare(b.n));

  // bases
  const bases = [];
  for (const b of Object.values(baseItems)) {
    if (b.release_state !== "released" || !EQUIP.has(b.item_class) || /^\[|^Hidden/.test(b.name)) continue;
    const p = b.properties || {};
    const rq = b.requirements || {};
    const rec = { n: b.name, c: b.item_class, l: b.drop_level };
    if (rq.strength || rq.dexterity || rq.intelligence) rec.r = [rq.strength || 0, rq.dexterity || 0, rq.intelligence || 0];
    if (p.armour || p.evasion || p.energy_shield) rec.d = [p.armour?.min ?? 0, p.evasion?.min ?? 0, p.energy_shield?.min ?? 0];
    if (p.physical_damage_min) {
      rec.w = [p.physical_damage_min, p.physical_damage_max, p.attack_time, p.critical_strike_chance ?? 0];
    }
    const imp = (b.implicits || []).map((id) => clean(mods[id]?.text)).filter(Boolean);
    if (imp.length) rec.m = imp;
    bases.push(rec);
  }
  bases.sort((a, b) => a.n.localeCompare(b.n) || a.c.localeCompare(b.c));

  // gems
  const gemOut = [];
  for (const g of Object.values(gems)) {
    if (g.base_item?.release_state !== "released" || !g.base_item.display_name || /^\[|DNT/.test(g.base_item.display_name)) continue;
    const w = g.requirement_weights || {};
    gemOut.push({
      n: g.base_item.display_name,
      t: g.gem_type,
      g: (g.tags || []).filter((t) => !["strength", "dexterity", "intelligence", "grants_active_skill"].includes(t)),
      r: [w.strength || 0, w.dexterity || 0, w.intelligence || 0],
    });
  }
  gemOut.sort((a, b) => a.n.localeCompare(b.n) || a.t.localeCompare(b.t));

  // areas with bosses
  const spectres = parseSpectres(pobDir);
  const spectresById = new Map(spectres.map((s) => [s.id, s]));
  const areas = [];
  for (const a of Object.values(worldAreas)) {
    if (!a.bosses?.length || !a.name || /^(Design|Programming)/i.test(a.id) || /\bLite\b|\[DNT/.test(a.name)) continue;
    areas.push({
      id: a.id,
      n: a.name,
      lv: a.area_level,
      ...(a.act ? { act: a.act } : {}),
      ...(a.tags?.includes("pinnacle_boss") ? { pin: 1 } : {}),
      bm: a.bosses,
      b: a.bosses.map((m) => bossLabel(m, spectresById)),
    });
  }
  areas.sort((a, b) => a.id.localeCompare(b.id));

  // key items, linked to areas by an area name inside their own text
  const areaNames = Object.values(worldAreas)
    .filter((a) => a.name && a.bosses?.length && a.name.length > 6)
    .map((a) => ({ id: a.id, n: normName(a.name).replace(/^the /, "") }));
  const seenKey = new Set();
  const keyItems = [];
  for (const b of Object.values(baseItems)) {
    if (b.release_state !== "released" || !KEY_CLASSES.has(b.item_class) || seenKey.has(b.name)) continue;
    seenKey.add(b.name);
    const text = clean([b.properties?.description, b.properties?.directions].filter((x) => x && x !== "undefined").join(" "));
    const hay = ` ${normName(text)} `;
    const hit = areaNames.find((a) => hay.includes(` ${a.n} `));
    keyItems.push({ n: b.name, c: b.item_class, ...(text ? { x: text } : {}), ...(hit ? { ar: hit.id } : {}) });
  }
  keyItems.sort((a, b) => a.n.localeCompare(b.n));

  const levelStats = {};
  for (const [lvl, s] of Object.entries(monsterStats)) {
    levelStats[lvl] = { life: s.life, armour: s.armour, evasion: s.evasion, accuracy: s.accuracy, damage: Math.round(s.physical_damage * 100) / 100 };
  }

  const manifest = readFileSync(join(pobDir, "manifest.xml"), "utf8");
  const pobVersion = (manifest.match(/<Version[^>]*number="([^"]+)"/) || [])[1];
  const pack = {
    version: "1_0",
    source: {
      repoe: { url: REPOE_REPO, commit: REPOE_COMMIT, files: ["uniques", "base_items", "skill_gems", "world_areas", "default_monster_stats", "mods"].map((f) => `data/${f}.json`) },
      pob: { name: "PathOfBuilding-PoE2", version: pobVersion ?? "unknown", files: ["Data/Uniques/*.lua", "Data/Spectres.lua"] },
      generated: new Date().toISOString().slice(0, 10),
    },
    uniques,
    bases,
    gems: gemOut,
    areas,
    keyItems,
    monsters: spectres,
    levelStats,
  };

  const json = JSON.stringify(pack);
  const gz = gzipSync(Buffer.from(json, "utf8"), { level: 9 });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, gz);
  console.log(
    `uniques ${uniques.length} (${uniques.filter((u) => u.m.length).length} with mods), bases ${bases.length}, gems ${gemOut.length}, areas ${areas.length}, keyItems ${keyItems.length}, monsters ${spectres.length}`,
  );
  console.log(`Wrote ${out} (${json.length} B raw / ${gz.byteLength} B gzipped)`);
}

await main();
