#!/usr/bin/env node
/**
 * Builds the compact SQLite + FTS5 gamedata database (`gamedata.sqlite`)
 * from bundled PoE 2 1.0 JSON/JSON.GZ packs (`data/entities-1.0.json.gz`,
 * `data/live-catalog-1.0.json`, `data/runes*.json`, and `data/mod-pools*.json*`).
 *
 * Usage:
 *   node scripts/build-gamedata-db.mjs
 *   node scripts/build-gamedata-db.mjs --out C:\path\to\gamedata.sqlite
 *   node scripts/build-gamedata-db.mjs --live [--league "Conquerors of Wraeclast"]
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const DEFAULT_DATA_DIR = join(ROOT, "data");
const DEFAULT_OUT_PATH = join(DEFAULT_DATA_DIR, "gamedata.sqlite");
const USER_CACHE_DB_PATH = join(homedir(), ".cache", "exile-mcp", "gamedata.sqlite");
const MAX_BUNDLED_DB_BYTES = 15 * 1024 * 1024;

function readJsonOrGz(filePath) {
  const buf = readFileSync(filePath);
  const text = filePath.endsWith(".gz") ? gunzipSync(buf).toString("utf8") : buf.toString("utf8");
  return JSON.parse(text);
}

function findMatchingDataFiles(dataDir, prefix) {
  if (!existsSync(dataDir)) return [];
  return readdirSync(dataDir)
    .filter((f) => f.startsWith(prefix) && (f.endsWith(".json") || f.endsWith(".json.gz")))
    .sort()
    .map((f) => join(dataDir, f));
}

function ensureFts5(db) {
  try {
    db.exec(`
      CREATE VIRTUAL TABLE entities_fts USING fts5(
        name,
        kind,
        base_type,
        category,
        search_text,
        tokenize='unicode61'
      );
    `);
    return true;
  } catch {
    return false;
  }
}

export function buildGamedataSqlite({
  dataDir = DEFAULT_DATA_DIR,
  outPath = DEFAULT_OUT_PATH,
  liveCatalogPath = join(dataDir, "live-catalog-1.0.json"),
  explicitOut = false,
} = {}) {
  const entitiesPath = join(dataDir, "entities-1.0.json.gz");
  if (!existsSync(entitiesPath)) {
    throw new Error(`Missing required entity pack: ${entitiesPath}`);
  }
  const entities = readJsonOrGz(entitiesPath);
  const liveCatalog = existsSync(liveCatalogPath)
    ? JSON.parse(readFileSync(liveCatalogPath, "utf8"))
    : { version: "1.0", league: "", fetchedAt: "", categories: {} };

  const runeFiles = findMatchingDataFiles(dataDir, "runes");
  const modPoolFiles = findMatchingDataFiles(dataDir, "mod-pools");

  mkdirSync(dirname(outPath), { recursive: true });
  const tmpPath = `${outPath}.tmp.${process.pid}.${Date.now()}`;
  if (existsSync(tmpPath)) rmSync(tmpPath, { force: true });

  const counts = {
    gem: 0,
    unique: 0,
    base: 0,
    area: 0,
    key_item: 0,
    monster: 0,
    rune: 0,
    mod: 0,
    mod_pool_tier: 0,
    mod_pool_base_class: 0,
    live_item: 0,
  };
  let fts5Enabled = false;
  let modPoolsPatch = "";
  let runesVersion = "";

  const db = new DatabaseSync(tmpPath);
  try {
    db.exec("PRAGMA journal_mode = OFF;");
    db.exec("PRAGMA synchronous = OFF;");
    db.exec("PRAGMA temp_store = MEMORY;");
    db.exec(`
      CREATE TABLE meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE entities (
        id INTEGER PRIMARY KEY,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        base_type TEXT,
        category TEXT,
        ilvl INTEGER,
        payload TEXT NOT NULL
      );
      CREATE TABLE live_items (
        name TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        league TEXT NOT NULL
      );
      CREATE TABLE mod_pool_tiers (
        id INTEGER PRIMARY KEY,
        item_class TEXT NOT NULL,
        mod_id TEXT NOT NULL,
        mod_group TEXT,
        name TEXT NOT NULL,
        text TEXT NOT NULL,
        side TEXT NOT NULL,
        ilvl INTEGER NOT NULL,
        weight INTEGER NOT NULL,
        tier INTEGER,
        tags_json TEXT NOT NULL,
        families_json TEXT NOT NULL,
        ranges_json TEXT NOT NULL
      );
      CREATE TABLE mod_pool_tags (
        tag TEXT NOT NULL,
        tier_id INTEGER NOT NULL,
        PRIMARY KEY (tag, tier_id)
      ) WITHOUT ROWID;
      CREATE TABLE mod_pool_base_classes (
        base_name TEXT PRIMARY KEY,
        item_class TEXT NOT NULL
      ) WITHOUT ROWID;
    `);

    fts5Enabled = ensureFts5(db);

    const insertEntity = db.prepare(
      "INSERT INTO entities (id, kind, name, base_type, category, ilvl, payload) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    const insertFts = fts5Enabled
      ? db.prepare(
          "INSERT INTO entities_fts (rowid, name, kind, base_type, category, search_text) VALUES (?, ?, ?, ?, ?, ?)",
        )
      : null;
    const insertModPoolTier = db.prepare(
      `INSERT INTO mod_pool_tiers
        (id, item_class, mod_id, mod_group, name, text, side, ilvl, weight, tier, tags_json, families_json, ranges_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertModPoolTag = db.prepare(
      "INSERT OR IGNORE INTO mod_pool_tags (tag, tier_id) VALUES (?, ?)",
    );
    const insertModPoolBaseClass = db.prepare(
      "INSERT INTO mod_pool_base_classes (base_name, item_class) VALUES (?, ?) ON CONFLICT(base_name) DO UPDATE SET item_class = excluded.item_class",
    );
    const insertLive = db.prepare(
      "INSERT INTO live_items (name, category, league) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET category = excluded.category, league = excluded.league",
    );
    const insertMeta = db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)");

    let nextId = 1;
    const lvOrNull = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    const pushEntity = (kind, name, baseType, category, ilvl, payloadObj, searchText) => {
      if (!name) return;
      const id = nextId++;
      const bt = baseType ?? null;
      const cat = category ?? null;
      const lv = typeof ilvl === "number" && Number.isFinite(ilvl) ? ilvl : null;
      insertEntity.run(id, kind, name, bt, cat, lv, JSON.stringify(payloadObj));
      if (insertFts) {
        insertFts.run(id, name, kind, bt ?? "", cat ?? "", searchText ?? "");
      }
      counts[kind] = (counts[kind] ?? 0) + 1;
    };

    db.exec("BEGIN;");
    try {
      for (const g of entities.gems ?? []) {
        pushEntity("gem", g.n, null, g.t ?? null, null, g, [g.t, ...(g.g ?? [])].filter(Boolean).join(" "));
      }
      for (const u of entities.uniques ?? []) {
        pushEntity(
          "unique",
          u.n,
          u.b ?? null,
          u.c ?? null,
          u.l ?? null,
          u,
          [u.b, u.c, u.lg, ...(u.m ?? [])].filter(Boolean).join(" "),
        );
      }
      for (const b of entities.bases ?? []) {
        pushEntity(
          "base",
          b.n,
          b.n,
          b.c ?? null,
          b.l ?? null,
          b,
          [b.c, ...(b.m ?? [])].filter(Boolean).join(" "),
        );
      }
      for (const a of entities.areas ?? []) {
        pushEntity(
          "area",
          a.n,
          a.id ?? null,
          a.pin ? "pinnacle_area" : "area",
          a.lv ?? null,
          a,
          [a.id, a.act != null ? `act ${a.act}` : "", ...(a.b ?? []), ...(a.bm ?? [])].filter(Boolean).join(" "),
        );
      }
      for (const k of entities.keyItems ?? []) {
        pushEntity(
          "key_item",
          k.n,
          k.ar ?? null,
          k.c ?? null,
          null,
          k,
          [k.c, k.x, k.ar].filter(Boolean).join(" "),
        );
      }
      for (const m of entities.monsters ?? []) {
        pushEntity(
          "monster",
          m.n,
          m.id ?? null,
          m.c ?? null,
          null,
          m,
          [m.c, ...(m.a ?? [])].filter(Boolean).join(" "),
        );
      }

      for (const runeFile of runeFiles) {
        const pack = readJsonOrGz(runeFile);
        if (!runesVersion && (pack.sourceVersion || pack.version)) {
          runesVersion = String(pack.sourceVersion ?? pack.version);
        }
        for (const [runeName, slots] of Object.entries(pack.runes ?? {})) {
          const slotEntries = Object.entries(slots ?? {});
          const firstSlot = slotEntries[0]?.[1];
          const minLevel = slotEntries
            .map(([, s]) => s?.levelReq)
            .filter((n) => typeof n === "number" && Number.isFinite(n))
            .sort((a, b) => a - b)[0] ?? null;
          const allStats = slotEntries.flatMap(([slotName, s]) => [slotName, ...(s?.stats ?? [])]);
          pushEntity(
            "rune",
            runeName,
            firstSlot?.type ?? "Rune",
            slotEntries.map(([slotName]) => slotName).join(", "),
            minLevel,
            { name: runeName, slots },
            [firstSlot?.type, ...allStats].filter(Boolean).join(" "),
          );
        }
      }

      for (const modPoolFile of modPoolFiles) {
        const pack = readJsonOrGz(modPoolFile);
        if (!modPoolsPatch && (pack.patch || pack.sourceVersion)) {
          modPoolsPatch = String(pack.patch ?? pack.sourceVersion);
        }
        for (const [baseName, itemClass] of Object.entries(pack.baseClassByName ?? {})) {
          const cleanBase = String(baseName).trim();
          const cleanClass = String(itemClass ?? "").trim();
          if (!cleanBase || !cleanClass) continue;
          insertModPoolBaseClass.run(cleanBase, cleanClass);
          counts.mod_pool_base_class += 1;
        }
        for (const [className, spec] of Object.entries(pack.classes ?? {})) {
          for (const tier of spec?.tiers ?? []) {
            const name = String(tier.name || tier.id || "").trim();
            if (!name) continue;
            const modId = String(tier.id ?? name);
            const side = String(tier.side ?? "").trim().toLowerCase();
            const ilvl =
              typeof tier.ilvl === "number" && Number.isFinite(tier.ilvl)
                ? Math.trunc(tier.ilvl)
                : 0;
            const weight =
              typeof tier.weight === "number" && Number.isFinite(tier.weight)
                ? Math.trunc(tier.weight)
                : 0;
            const tierNum =
              typeof tier.tier === "number" && Number.isFinite(tier.tier)
                ? Math.trunc(tier.tier)
                : null;
            const tags = Array.isArray(tier.tags)
              ? tier.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean)
              : [];
            const families = Array.isArray(tier.families) ? tier.families : [];
            const ranges = Array.isArray(tier.ranges) ? tier.ranges : [];

            const id = nextId++;
            insertModPoolTier.run(
              id,
              className,
              modId,
              tier.group ?? null,
              name,
              String(tier.text ?? ""),
              side,
              ilvl,
              weight,
              tierNum,
              JSON.stringify(tags),
              JSON.stringify(families),
              JSON.stringify(ranges),
            );
            for (const tag of tags) {
              insertModPoolTag.run(tag, id);
            }
            counts.mod_pool_tier += 1;

            // Keep mod payload in mod_pool_tiers (joined by id) to avoid duplicating ~4.6 MB in entities.
            insertEntity.run(id, "mod", name, className, tier.side ?? null, lvOrNull(tier.ilvl), "");
            if (insertFts) {
              insertFts.run(
                id,
                name,
                "mod",
                className,
                tier.side ?? "",
                [className, tier.id, tier.text, ...(tier.tags ?? []), ...(tier.families ?? [])]
                  .filter(Boolean)
                  .join(" "),
              );
            }
            counts.mod += 1;
          }
        }
      }

      const league = String(liveCatalog.league ?? "");
      for (const [cat, items] of Object.entries(liveCatalog.categories ?? {})) {
        for (const itemName of items ?? []) {
          const clean = String(itemName ?? "").trim();
          if (!clean) continue;
          insertLive.run(clean, cat, league);
          counts.live_item += 1;
        }
      }

      const totalEntities = nextId - 1;
      const metaEntries = {
        schema_version: "2",
        built_at: new Date().toISOString(),
        entity_version: String(entities.version ?? ""),
        entity_generated: String(entities.source?.generated ?? ""),
        catalog_league: league,
        catalog_fetched_at: String(liveCatalog.fetchedAt ?? ""),
        mod_pools_patch: modPoolsPatch,
        runes_version: runesVersion,
        fts5_enabled: fts5Enabled ? "1" : "0",
        count_entities: String(totalEntities),
        count_gems: String(counts.gem),
        count_uniques: String(counts.unique),
        count_bases: String(counts.base),
        count_areas: String(counts.area),
        count_key_items: String(counts.key_item),
        count_monsters: String(counts.monster),
        count_runes: String(counts.rune),
        count_mods: String(counts.mod),
        count_mod_pool_tiers: String(counts.mod_pool_tier),
        count_mod_pool_base_classes: String(counts.mod_pool_base_class),
        count_live_items: String(counts.live_item),
      };
      for (const [k, v] of Object.entries(metaEntries)) {
        insertMeta.run(k, v);
      }

      db.exec("COMMIT;");
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }

    db.exec(`
      CREATE INDEX idx_entities_kind ON entities(kind);
      CREATE INDEX idx_entities_name_lower ON entities(LOWER(name));
      CREATE INDEX idx_live_items_lower ON live_items(LOWER(name));
      CREATE INDEX idx_mod_pool_class_ilvl ON mod_pool_tiers(item_class, ilvl);
      CREATE INDEX idx_mod_pool_class_side_ilvl ON mod_pool_tiers(item_class, side, ilvl);
    `);
    if (fts5Enabled) {
      db.exec("INSERT INTO entities_fts(entities_fts) VALUES('optimize');");
    }
    db.exec("PRAGMA journal_mode = DELETE;");
    db.exec("VACUUM;");

    const metaRows = db.prepare("SELECT key, value FROM meta").all();
    const meta = {};
    for (const r of metaRows) meta[r.key] = r.value;
    db.close();

    const sizeBytes = statSync(tmpPath).size;
    let finalPath = outPath;
    if (!explicitOut && sizeBytes > MAX_BUNDLED_DB_BYTES) {
      finalPath = USER_CACHE_DB_PATH;
      mkdirSync(dirname(finalPath), { recursive: true });
      console.warn(
        `DB size ${(sizeBytes / (1024 * 1024)).toFixed(2)} MB exceeds 15 MB limit; writing to user cache ${finalPath} instead of ${outPath}.`,
      );
    }

    mkdirSync(dirname(finalPath), { recursive: true });
    if (existsSync(finalPath)) rmSync(finalPath, { force: true });
    renameSync(tmpPath, finalPath);

    return {
      dbPath: finalPath,
      sizeBytes,
      fts5Enabled,
      counts,
      meta,
    };
  } catch (err) {
    try {
      db.close();
    } catch {
      // ignore
    }
    if (existsSync(tmpPath)) rmSync(tmpPath, { force: true });
    throw err;
  }
}

function parseArgs(argv) {
  let outPath;
  let live = false;
  let league;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--live") live = true;
    else if (a === "--out" && argv[i + 1]) outPath = resolve(argv[++i]);
    else if (a === "--league" && argv[i + 1]) league = argv[++i];
    else if (a === "--help" || a === "-h") {
      console.log(
        "Usage: node scripts/build-gamedata-db.mjs [--out <path>] [--live] [--league <name>]",
      );
      process.exit(0);
    }
  }
  return { outPath, live, league };
}

const isMain =
  process.argv[1] &&
  resolve(fileURLToPath(import.meta.url)).toLowerCase() === resolve(process.argv[1]).toLowerCase();

if (isMain) {
  const { outPath, live, league } = parseArgs(process.argv.slice(2));
  if (live) {
    const auditScript = join(ROOT, "scripts", "audit-live-catalog.mjs");
    const auditArgs = [auditScript, "--live", "--write", ...(league ? ["--league", league] : [])];
    execFileSync(process.execPath, auditArgs, { cwd: ROOT, stdio: "inherit" });
  }
  const res = buildGamedataSqlite({
    dataDir: DEFAULT_DATA_DIR,
    outPath: outPath ?? DEFAULT_OUT_PATH,
    explicitOut: Boolean(outPath),
  });
  const mb = (res.sizeBytes / (1024 * 1024)).toFixed(2);
  console.log(
    `Built ${res.dbPath} (${mb} MB, ${res.meta.count_entities} entities, ${res.meta.count_live_items} live items, fts5=${res.fts5Enabled ? "yes" : "no"})`,
  );
}
