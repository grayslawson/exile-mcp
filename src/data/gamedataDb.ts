import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import {
  makeTempPath,
  renameSyncWithRetry,
  safeUnlinkSync,
  withAdvisoryLockSync,
} from "../fs/atomicWrite.js";

/** Bump whenever the compiled SQLite schema or indexed source shape changes. */
export const GAMEDATA_SCHEMA_VERSION = "2";

/** Bundled data files fingerprinted to compute `gamedata-<hash12>.sqlite`. */
export const GAMEDATA_FINGERPRINT_FILES = [
  "entities-1.0.json.gz",
  "live-catalog-1.0.json",
  "mod-pools-1.0.json.gz",
  "bases-1.0.json",
  "gamedb-1.0.json.gz",
  "runes-1.0.json",
] as const;

export interface GamedataDbOptions {
  dbPath?: string;
}

export interface EnsureGamedataDbOptions {
  /** Override bundled `data/` directory containing JSON/JSON.gz source packs. */
  dataDir?: string;
  /** Override cache directory (defaults to `~/.exile-mcp/cache`). */
  cacheDir?: string;
  /** Force recompilation even if the fingerprinted SQLite file already exists. */
  force?: boolean;
}

export interface EnsureGamedataDbResult {
  dbPath: string;
  hash: string;
  hash12: string;
  rebuilt: boolean;
  prunedFiles: string[];
  sizeBytes: number;
  fts5Enabled: boolean;
  meta: Record<string, string>;
}

export interface SearchGamedataOptions extends GamedataDbOptions {
  kind?: string;
  limit?: number;
}

export interface GamedataSearchHit {
  id: number;
  kind: string;
  name: string;
  baseType: string | null;
  category: string | null;
  ilvl: number | null;
  payload: Record<string, unknown>;
  rank: number;
}

export interface LiveItemRecord {
  name: string;
  category: string;
  league: string;
}

export interface ModPoolRowQuery extends GamedataDbOptions {
  itemClass: string;
  ilvl: number;
  side?: "prefix" | "suffix" | string;
  tag?: string;
  /** Optional cache dir when auto-compiling via `ensureGamedataDb`. */
  cacheDir?: string;
  /** Optional data dir when auto-compiling via `ensureGamedataDb`. */
  dataDir?: string;
  /** Maximum rows returned (default 500, capped at 5000). */
  limit?: number;
}

export interface ModPoolTierRow {
  itemClass: string;
  id: string;
  group: string | null;
  name: string;
  text: string;
  side: string;
  ilvl: number;
  weight: number;
  tier: number | null;
  tags: string[];
  families: string[];
  ranges: Array<{ text: string; min: number; max: number }>;
}

let cachedDb: DatabaseSync | null = null;
let cachedPath: string | null = null;

/** Returns the default user cache location (`~/.cache/exile-mcp/gamedata.sqlite`). */
export function getUserCacheGamedataDbPath(): string {
  return join(homedir(), ".cache", "exile-mcp", "gamedata.sqlite");
}

/** Returns the default auto-compiled cache directory (`~/.exile-mcp/cache`). */
export function getDefaultGamedataCacheDir(): string {
  return join(homedir(), ".exile-mcp", "cache");
}

function resolveBundledDataDir(explicitDir?: string): string {
  if (explicitDir?.trim()) return resolve(explicitDir.trim());
  const candidates = [
    fileURLToPath(new URL("../../data", import.meta.url)),
    resolve(process.cwd(), "data"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0]!;
}

/**
 * Computes a deterministic SHA-256 fingerprint over schema version and whichever
 * bundled JSON/JSON.gz source packs exist in `dataDir`.
 */
export function computeGamedataFingerprint(dataDir?: string): {
  hash: string;
  hash12: string;
  files: string[];
} {
  const dir = resolveBundledDataDir(dataDir);
  const hash = createHash("sha256");
  hash.update(`schema:${GAMEDATA_SCHEMA_VERSION}\n`);
  const files: string[] = [];

  for (const fileName of GAMEDATA_FINGERPRINT_FILES) {
    const filePath = join(dir, fileName);
    if (!existsSync(filePath)) continue;
    files.push(fileName);
    const bytes = readFileSync(filePath);
    hash.update(`file:${fileName}:${bytes.length}\n`);
    hash.update(bytes);
    hash.update("\n");
  }

  const hex = hash.digest("hex");
  return { hash: hex, hash12: hex.slice(0, 12), files };
}

function findMatchingDataFiles(dataDir: string, prefix: string): string[] {
  if (!existsSync(dataDir)) return [];
  return readdirSync(dataDir)
    .filter((f) => f.startsWith(prefix) && (f.endsWith(".json") || f.endsWith(".json.gz")))
    .sort()
    .map((f) => join(dataDir, f));
}

function readJsonOrGz<T>(filePath: string): T {
  const buf = readFileSync(filePath);
  const text = filePath.endsWith(".gz") ? gunzipSync(buf).toString("utf8") : buf.toString("utf8");
  return JSON.parse(text) as T;
}

interface EntitiesPackShape {
  version?: string;
  source?: { generated?: string };
  gems?: Array<{ n: string; t?: string; g?: string[] }>;
  uniques?: Array<{ n: string; b?: string; c?: string; l?: number; lg?: string; m?: string[] }>;
  bases?: Array<{ n: string; c?: string; l?: number; m?: string[] }>;
  areas?: Array<{
    id?: string;
    n: string;
    lv?: number;
    act?: number;
    pin?: number;
    bm?: string[];
    b?: string[];
  }>;
  keyItems?: Array<{ n: string; c?: string; x?: string; ar?: string }>;
  monsters?: Array<{ id?: string; n: string; c?: string; a?: string[] }>;
}

interface LiveCatalogPackShape {
  version?: string;
  league?: string;
  fetchedAt?: string;
  categories?: Record<string, string[]>;
}

interface RunesPackShape {
  version?: string;
  sourceVersion?: string;
  runes?: Record<string, Record<string, { type?: string; levelReq?: number; stats?: string[] }>>;
}

interface ModPoolsPackShape {
  patch?: string;
  sourceVersion?: string;
  baseClassByName?: Record<string, string>;
  classes?: Record<
    string,
    {
      tiers?: Array<{
        id?: string;
        group?: string;
        name?: string;
        text?: string;
        side?: string;
        ilvl?: number;
        weight?: number;
        tier?: number;
        tags?: string[];
        families?: string[];
        ranges?: Array<{ text: string; min: number; max: number }>;
      }>;
    }
  >;
}

function pruneStaleGamedataFiles(cacheDir: string, keepFileName: string): string[] {
  if (!existsSync(cacheDir)) return [];
  const pruned: string[] = [];
  const pattern = /^gamedata-[a-f0-9]{12}\.sqlite$/;

  for (const entry of readdirSync(cacheDir)) {
    if (entry === keepFileName || !pattern.test(entry)) continue;
    const fullPath = join(cacheDir, entry);
    if (cachedPath && resolve(cachedPath) === resolve(fullPath)) {
      closeGamedataDb();
    }
    safeUnlinkSync(fullPath);
    if (!existsSync(fullPath)) {
      pruned.push(fullPath);
    }
  }
  return pruned;
}

function readMetaFromDbFile(dbPath: string): { meta: Record<string, string>; fts5Enabled: boolean } {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const rows = db.prepare("SELECT key, value FROM meta ORDER BY key").all() as Array<{
      key: string;
      value: string;
    }>;
    const meta: Record<string, string> = {};
    for (const row of rows) {
      meta[String(row.key)] = String(row.value);
    }
    return { meta, fts5Enabled: meta.fts5_enabled === "1" };
  } finally {
    db.close();
  }
}

function compileGamedataSqlite(
  dataDir: string,
  targetPath: string,
  sourceHash: string,
): { fts5Enabled: boolean; meta: Record<string, string>; sizeBytes: number } {
  const entitiesPath = join(dataDir, "entities-1.0.json.gz");
  const entities: EntitiesPackShape = existsSync(entitiesPath)
    ? readJsonOrGz<EntitiesPackShape>(entitiesPath)
    : {};

  const liveCatalogPath = join(dataDir, "live-catalog-1.0.json");
  const liveCatalog: LiveCatalogPackShape = existsSync(liveCatalogPath)
    ? readJsonOrGz<LiveCatalogPackShape>(liveCatalogPath)
    : { version: "1.0", league: "", fetchedAt: "", categories: {} };

  const runeFiles = findMatchingDataFiles(dataDir, "runes");
  const modPoolFiles = findMatchingDataFiles(dataDir, "mod-pools");

  mkdirSync(join(targetPath, ".."), { recursive: true });
  const tmpPath = makeTempPath(targetPath);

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
  let committed = false;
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
      fts5Enabled = true;
    } catch {
      fts5Enabled = false;
    }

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
    const lvOrNull = (v: unknown): number | null =>
      typeof v === "number" && Number.isFinite(v) ? v : null;
    const pushEntity = (
      kind: keyof typeof counts,
      name: string | undefined,
      baseType: string | null,
      category: string | null,
      ilvl: number | null,
      payloadObj: unknown,
      searchText: string,
    ) => {
      if (!name) return;
      const id = nextId++;
      const lv = typeof ilvl === "number" && Number.isFinite(ilvl) ? ilvl : null;
      insertEntity.run(id, kind, name, baseType, category, lv, JSON.stringify(payloadObj));
      if (insertFts) {
        insertFts.run(id, name, kind, baseType ?? "", category ?? "", searchText);
      }
      counts[kind] += 1;
    };

    const metaEntries: Record<string, string> = {};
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
          [a.id, a.act != null ? `act ${a.act}` : "", ...(a.b ?? []), ...(a.bm ?? [])]
            .filter(Boolean)
            .join(" "),
        );
      }
      for (const k of entities.keyItems ?? []) {
        pushEntity("key_item", k.n, k.ar ?? null, k.c ?? null, null, k, [k.c, k.x, k.ar].filter(Boolean).join(" "));
      }
      for (const m of entities.monsters ?? []) {
        pushEntity("monster", m.n, m.id ?? null, m.c ?? null, null, m, [m.c, ...(m.a ?? [])].filter(Boolean).join(" "));
      }

      for (const runeFile of runeFiles) {
        const pack = readJsonOrGz<RunesPackShape>(runeFile);
        if (!runesVersion && (pack.sourceVersion || pack.version)) {
          runesVersion = String(pack.sourceVersion ?? pack.version);
        }
        for (const [runeName, slots] of Object.entries(pack.runes ?? {})) {
          const slotEntries = Object.entries(slots ?? {});
          const firstSlot = slotEntries[0]?.[1];
          const minLevel =
            slotEntries
              .map(([, s]) => s?.levelReq)
              .filter((n): n is number => typeof n === "number" && Number.isFinite(n))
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
        const pack = readJsonOrGz<ModPoolsPackShape>(modPoolFile);
        if (!modPoolsPatch && (pack.patch || pack.sourceVersion)) {
          modPoolsPatch = String(pack.patch ?? pack.sourceVersion);
        }
        for (const [baseName, itemClass] of Object.entries(pack.baseClassByName ?? {})) {
          const cleanBase = baseName.trim();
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
            const ilvl = typeof tier.ilvl === "number" && Number.isFinite(tier.ilvl) ? Math.trunc(tier.ilvl) : 0;
            const weight =
              typeof tier.weight === "number" && Number.isFinite(tier.weight) ? Math.trunc(tier.weight) : 0;
            const tierNum =
              typeof tier.tier === "number" && Number.isFinite(tier.tier) ? Math.trunc(tier.tier) : null;
            const tags = Array.isArray(tier.tags) ? tier.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean) : [];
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

      Object.assign(metaEntries, {
        schema_version: GAMEDATA_SCHEMA_VERSION,
        source_hash: sourceHash,
        built_at: new Date().toISOString(),
        entity_version: String(entities.version ?? ""),
        entity_generated: String(entities.source?.generated ?? ""),
        catalog_league: league,
        catalog_fetched_at: String(liveCatalog.fetchedAt ?? ""),
        mod_pools_patch: modPoolsPatch,
        runes_version: runesVersion,
        fts5_enabled: fts5Enabled ? "1" : "0",
        count_entities: String(nextId - 1),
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
      });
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
    db.close();

    // Ensure cached handle isn't pinning targetPath before Windows atomic rename.
    if (cachedPath && resolve(cachedPath) === resolve(targetPath)) {
      closeGamedataDb();
    }
    renameSyncWithRetry(tmpPath, targetPath);
    committed = true;
    const sizeBytes = statSync(targetPath).size;
    return { fts5Enabled, meta: metaEntries, sizeBytes };
  } finally {
    if (!committed) {
      try {
        db.close();
      } catch {
        // ignore
      }
      safeUnlinkSync(tmpPath);
    }
  }
}

/**
 * Computes a SHA-256 fingerprint of the bundled `data/` source packs and ensures
 * `~/.exile-mcp/cache/gamedata-<hash12>.sqlite` exists and matches the current hash.
 * Atomically compiles via temp file + `renameSyncWithRetry`, pruning older stale
 * `gamedata-*.sqlite` files in the same cache directory.
 */
export function ensureGamedataDb(opts: EnsureGamedataDbOptions = {}): EnsureGamedataDbResult {
  const dataDir = resolveBundledDataDir(opts.dataDir);
  const cacheDir = resolve(opts.cacheDir?.trim() || getDefaultGamedataCacheDir());
  const { hash, hash12 } = computeGamedataFingerprint(dataDir);
  const fileName = `gamedata-${hash12}.sqlite`;
  const targetPath = join(cacheDir, fileName);

  mkdirSync(cacheDir, { recursive: true });

  const lockPath = `${targetPath}.lock`;
  return withAdvisoryLockSync(lockPath, () => {
    let rebuilt = false;
    let fts5Enabled = false;
    let meta: Record<string, string>;
    let sizeBytes: number;

    if (!opts.force && existsSync(targetPath)) {
      const existing = readMetaFromDbFile(targetPath);
      if (
        existing.meta.schema_version === GAMEDATA_SCHEMA_VERSION &&
        existing.meta.source_hash === hash
      ) {
        meta = existing.meta;
        fts5Enabled = existing.fts5Enabled;
        sizeBytes = statSync(targetPath).size;
      } else {
        const compiled = compileGamedataSqlite(dataDir, targetPath, hash);
        rebuilt = true;
        meta = compiled.meta;
        fts5Enabled = compiled.fts5Enabled;
        sizeBytes = compiled.sizeBytes;
      }
    } else {
      const compiled = compileGamedataSqlite(dataDir, targetPath, hash);
      rebuilt = true;
      meta = compiled.meta;
      fts5Enabled = compiled.fts5Enabled;
      sizeBytes = compiled.sizeBytes;
    }

    const prunedFiles = pruneStaleGamedataFiles(cacheDir, fileName);
    return { dbPath: targetPath, hash, hash12, rebuilt, prunedFiles, sizeBytes, fts5Enabled, meta };
  });
}

function findLatestHashedDbInCache(cacheDir: string): string | null {
  if (!existsSync(cacheDir)) return null;
  const pattern = /^gamedata-[a-f0-9]{12}\.sqlite$/;
  let best: { path: string; mtimeMs: number } | null = null;
  try {
    for (const entry of readdirSync(cacheDir)) {
      if (!pattern.test(entry)) continue;
      const fullPath = join(cacheDir, entry);
      const st = statSync(fullPath);
      if (!best || st.mtimeMs > best.mtimeMs) {
        best = { path: fullPath, mtimeMs: st.mtimeMs };
      }
    }
  } catch {
    return null;
  }
  return best?.path ?? null;
}

/**
 * Resolves the active gamedata SQLite database path in priority order:
 * 1. Explicit `dbPath` option
 * 2. `EXILE_MCP_GAMEDATA_DB` environment variable
 * 3. Latest fingerprinted cache `~/.exile-mcp/cache/gamedata-<hash12>.sqlite`
 * 4. User cache `~/.cache/exile-mcp/gamedata.sqlite`
 * 5. Bundled `data/gamedata.sqlite`
 */
export function resolveGamedataDbPath(dbPath?: string): string | null {
  const explicit = dbPath?.trim();
  if (explicit) {
    const resolved = resolve(explicit);
    return existsSync(resolved) ? resolved : null;
  }

  const envPath = process.env.EXILE_MCP_GAMEDATA_DB?.trim();
  if (envPath) {
    const resolved = resolve(envPath);
    return existsSync(resolved) ? resolved : null;
  }

  const hashed = findLatestHashedDbInCache(getDefaultGamedataCacheDir());
  if (hashed) return hashed;

  const candidates = [
    getUserCacheGamedataDbPath(),
    fileURLToPath(new URL("../../data/gamedata.sqlite", import.meta.url)),
    resolve(process.cwd(), "data", "gamedata.sqlite"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** Closes the cached read-only database handle (e.g. before replacing the DB file on Windows). */
export function closeGamedataDb(): void {
  if (cachedDb) {
    try {
      cachedDb.close();
    } catch {
      // ignore close errors
    }
    cachedDb = null;
    cachedPath = null;
  }
}

function openReadonlyDb(dbPath?: string): DatabaseSync | null {
  const resolved = resolveGamedataDbPath(dbPath);
  if (!resolved) return null;

  if (cachedDb && cachedPath === resolved) {
    return cachedDb;
  }
  if (cachedDb && cachedPath !== resolved) {
    closeGamedataDb();
  }

  try {
    const db = new DatabaseSync(resolved, { readOnly: true });
    cachedDb = db;
    cachedPath = resolved;
    return db;
  } catch {
    return null;
  }
}

/** Escapes arbitrary user input into a safe FTS5 MATCH expression with prefix matching. */
export function escapeFts5Query(query: string): string | null {
  const trimmed = query.trim();
  if (!trimmed) return null;

  const tokens = trimmed
    .split(/\s+/)
    .filter((tok) => /[\p{L}\p{N}]/u.test(tok))
    .map((tok) => `"${tok.replace(/"/g, '""')}"*`);

  return tokens.length > 0 ? tokens.join(" ") : null;
}

/** Returns true if a readable gamedata SQLite database exists. */
export function isGamedataAvailable(opts: GamedataDbOptions = {}): boolean {
  const db = openReadonlyDb(opts.dbPath);
  if (!db) return false;
  try {
    const row = db
      .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'meta'")
      .get() as { ok?: number } | undefined;
    return row?.ok === 1;
  } catch {
    return false;
  }
}

/** Returns all key/value entries from the `meta` table, or `null` if unavailable. */
export function getGamedataMeta(opts: GamedataDbOptions = {}): Record<string, string> | null {
  const db = openReadonlyDb(opts.dbPath);
  if (!db) return null;
  try {
    const rows = db.prepare("SELECT key, value FROM meta ORDER BY key").all() as Array<{
      key: string;
      value: string;
    }>;
    const out: Record<string, string> = {};
    for (const row of rows) {
      out[String(row.key)] = String(row.value);
    }
    return out;
  } catch {
    return null;
  }
}

function parsePayload(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function hasFts5Table(db: DatabaseSync): boolean {
  try {
    const row = db
      .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'entities_fts'")
      .get() as { ok?: number } | undefined;
    return row?.ok === 1;
  } catch {
    return false;
  }
}

function mapEntityRow(row: {
  id: number;
  kind: string;
  name: string;
  base_type: string | null;
  category: string | null;
  ilvl: number | null;
  payload: string;
  rank?: number;
  mp_item_class?: string | null;
  mp_mod_id?: string | null;
  mp_mod_group?: string | null;
  mp_text?: string | null;
  mp_side?: string | null;
  mp_ilvl?: number | null;
  mp_weight?: number | null;
  mp_tier?: number | null;
  mp_tags_json?: string | null;
  mp_families_json?: string | null;
  mp_ranges_json?: string | null;
}): GamedataSearchHit {
  let payload: Record<string, unknown>;
  if (row.kind === "mod" && !row.payload && row.mp_item_class != null) {
    payload = {
      itemClass: String(row.mp_item_class),
      id: row.mp_mod_id != null ? String(row.mp_mod_id) : undefined,
      group: row.mp_mod_group != null ? String(row.mp_mod_group) : undefined,
      name: String(row.name),
      text: row.mp_text != null ? String(row.mp_text) : "",
      side: row.mp_side != null ? String(row.mp_side) : null,
      ilvl: row.mp_ilvl != null ? Number(row.mp_ilvl) : null,
      weight: row.mp_weight != null ? Number(row.mp_weight) : null,
      tier: row.mp_tier != null ? Number(row.mp_tier) : null,
      tags: row.mp_tags_json ? parseJsonArray<string>(String(row.mp_tags_json)) : [],
      families: row.mp_families_json ? parseJsonArray<string>(String(row.mp_families_json)) : [],
      ranges: row.mp_ranges_json
        ? parseJsonArray<{ text: string; min: number; max: number }>(String(row.mp_ranges_json))
        : [],
    };
  } else {
    payload = parsePayload(String(row.payload));
  }
  return {
    id: Number(row.id),
    kind: String(row.kind),
    name: String(row.name),
    baseType: row.base_type != null ? String(row.base_type) : null,
    category: row.category != null ? String(row.category) : null,
    ilvl: row.ilvl != null ? Number(row.ilvl) : null,
    payload,
    rank: typeof row.rank === "number" && Number.isFinite(row.rank) ? row.rank : 0,
  };
}

/** Searches entities via FTS5 BM25 (falling back to indexed LIKE queries if FTS5 is absent). */
export function searchGamedata(
  query: string,
  opts: SearchGamedataOptions = {},
): GamedataSearchHit[] {
  const db = openReadonlyDb(opts.dbPath);
  if (!db) return [];

  const limit = Math.max(1, Math.min(200, Math.trunc(opts.limit ?? 20)));
  const kind = opts.kind?.trim() || undefined;
  const joinModPool = hasTable(db, "mod_pool_tiers");
  const modPoolCols = joinModPool
    ? `, mt.item_class AS mp_item_class, mt.mod_id AS mp_mod_id, mt.mod_group AS mp_mod_group,
         mt.text AS mp_text, mt.side AS mp_side, mt.ilvl AS mp_ilvl, mt.weight AS mp_weight,
         mt.tier AS mp_tier, mt.tags_json AS mp_tags_json, mt.families_json AS mp_families_json,
         mt.ranges_json AS mp_ranges_json`
    : "";
  const modPoolJoin = joinModPool
    ? "LEFT JOIN mod_pool_tiers mt ON mt.id = e.id AND e.kind = 'mod'"
    : "";

  if (hasFts5Table(db)) {
    const ftsExpr = escapeFts5Query(query);
    if (!ftsExpr) return [];
    try {
      const sql = kind
        ? `SELECT e.id, e.kind, e.name, e.base_type, e.category, e.ilvl, e.payload, bm25(entities_fts) AS rank${modPoolCols}
           FROM entities_fts
           JOIN entities e ON e.id = entities_fts.rowid
           ${modPoolJoin}
           WHERE entities_fts MATCH ? AND e.kind = ?
           ORDER BY rank, e.id
           LIMIT ?`
        : `SELECT e.id, e.kind, e.name, e.base_type, e.category, e.ilvl, e.payload, bm25(entities_fts) AS rank${modPoolCols}
           FROM entities_fts
           JOIN entities e ON e.id = entities_fts.rowid
           ${modPoolJoin}
           WHERE entities_fts MATCH ?
           ORDER BY rank, e.id
           LIMIT ?`;
      const rows = (
        kind
          ? db.prepare(sql).all(ftsExpr, kind, limit)
          : db.prepare(sql).all(ftsExpr, limit)
      ) as Array<Parameters<typeof mapEntityRow>[0]>;
      return rows.map(mapEntityRow);
    } catch {
      return [];
    }
  }

  const trimmed = query.trim();
  if (!trimmed) return [];
  const pattern = `%${trimmed.replace(/[\\%_]/g, "\\$&")}%`;
  try {
    const sql = kind
      ? `SELECT e.id, e.kind, e.name, e.base_type, e.category, e.ilvl, e.payload, 0 AS rank${modPoolCols}
         FROM entities e
         ${modPoolJoin}
         WHERE e.kind = ? AND (e.name LIKE ? ESCAPE '\\' OR COALESCE(e.base_type, '') LIKE ? ESCAPE '\\' OR COALESCE(e.category, '') LIKE ? ESCAPE '\\')
         ORDER BY CASE WHEN LOWER(e.name) = LOWER(?) THEN 0 ELSE 1 END, e.id
         LIMIT ?`
      : `SELECT e.id, e.kind, e.name, e.base_type, e.category, e.ilvl, e.payload, 0 AS rank${modPoolCols}
         FROM entities e
         ${modPoolJoin}
         WHERE e.name LIKE ? ESCAPE '\\' OR COALESCE(e.base_type, '') LIKE ? ESCAPE '\\' OR COALESCE(e.category, '') LIKE ? ESCAPE '\\'
         ORDER BY CASE WHEN LOWER(e.name) = LOWER(?) THEN 0 ELSE 1 END, e.id
         LIMIT ?`;
    const rows = (
      kind
        ? db.prepare(sql).all(kind, pattern, pattern, pattern, trimmed, limit)
        : db.prepare(sql).all(pattern, pattern, pattern, trimmed, limit)
    ) as Array<Parameters<typeof mapEntityRow>[0]>;
    return rows.map(mapEntityRow);
  } catch {
    return [];
  }
}

/** Looks up an item in `live_items` (case-insensitive fallback), or returns `null`. */
export function lookupLiveItem(name: string, opts: GamedataDbOptions = {}): LiveItemRecord | null {
  const clean = name.trim();
  if (!clean) return null;
  const db = openReadonlyDb(opts.dbPath);
  if (!db) return null;

  try {
    const exact = db
      .prepare("SELECT name, category, league FROM live_items WHERE name = ? LIMIT 1")
      .get(clean) as { name: string; category: string; league: string } | undefined;
    const row =
      exact ??
      (db
        .prepare("SELECT name, category, league FROM live_items WHERE LOWER(name) = LOWER(?) LIMIT 1")
        .get(clean) as { name: string; category: string; league: string } | undefined);

    if (!row) return null;
    return {
      name: String(row.name),
      category: String(row.category),
      league: String(row.league),
    };
  } catch {
    return null;
  }
}

function hasTable(db: DatabaseSync, tableName: string): boolean {
  try {
    const row = db
      .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(tableName) as { ok?: number } | undefined;
    return row?.ok === 1;
  } catch {
    return false;
  }
}

function parseJsonArray<T>(raw: string): T[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function openQueryDb(opts: { dbPath?: string; cacheDir?: string; dataDir?: string }): DatabaseSync | null {
  if (opts.dbPath?.trim() || process.env.EXILE_MCP_GAMEDATA_DB?.trim()) {
    return openReadonlyDb(opts.dbPath);
  }
  const existing = openReadonlyDb(undefined);
  if (existing && hasTable(existing, "mod_pool_tiers") && !opts.cacheDir && !opts.dataDir) {
    return existing;
  }
  try {
    const ensured = ensureGamedataDb({ cacheDir: opts.cacheDir, dataDir: opts.dataDir });
    return openReadonlyDb(ensured.dbPath);
  } catch {
    return existing;
  }
}

/** Looks up the mod-pool item class for a base item name using the indexed `mod_pool_base_classes` table. */
export function lookupModPoolBaseClass(
  baseName: string,
  opts: GamedataDbOptions & { cacheDir?: string; dataDir?: string } = {},
): string | null {
  const clean = baseName.trim();
  if (!clean) return null;
  const db = openQueryDb(opts);
  if (!db || !hasTable(db, "mod_pool_base_classes")) return null;
  try {
    const row = db
      .prepare("SELECT item_class FROM mod_pool_base_classes WHERE base_name = ? LIMIT 1")
      .get(clean) as { item_class?: string } | undefined;
    return row?.item_class ? String(row.item_class) : null;
  } catch {
    return null;
  }
}

/**
 * Runs a B-tree indexed lookup against `mod_pool_tiers` (and optional `mod_pool_tags`
 * junction index) without hydrating the full `mod-pools-1.0.json.gz` pack into V8 heap.
 */
export function queryModPoolRows(query: ModPoolRowQuery): ModPoolTierRow[] {
  const itemClass = query.itemClass.trim();
  if (!itemClass || !Number.isFinite(query.ilvl)) return [];

  const db = openQueryDb(query);
  if (!db || !hasTable(db, "mod_pool_tiers")) return [];

  const maxIlvl = Math.trunc(query.ilvl);
  const side = query.side?.trim().toLowerCase() || undefined;
  const tag = query.tag?.trim().toLowerCase() || undefined;
  const limit = Math.max(1, Math.min(5_000, Math.trunc(query.limit ?? 500)));

  const useTagJoin = Boolean(tag) && hasTable(db, "mod_pool_tags");
  const selectCols =
    "t.item_class, t.mod_id, t.mod_group, t.name, t.text, t.side, t.ilvl, t.weight, t.tier, t.tags_json, t.families_json, t.ranges_json";

  const params: Array<string | number> = [];
  let sql = "";

  if (useTagJoin && tag) {
    sql = `SELECT ${selectCols}
           FROM mod_pool_tags mt
           JOIN mod_pool_tiers t ON t.id = mt.tier_id
           WHERE mt.tag = ? AND t.item_class = ? AND t.ilvl <= ?`;
    params.push(tag, itemClass, maxIlvl);
  } else {
    sql = `SELECT ${selectCols}
           FROM mod_pool_tiers t
           WHERE t.item_class = ? AND t.ilvl <= ?`;
    params.push(itemClass, maxIlvl);
  }

  if (side) {
    sql += " AND t.side = ?";
    params.push(side);
  }
  sql += " ORDER BY t.side ASC, t.tier ASC, t.ilvl DESC, t.weight DESC LIMIT ?";
  params.push(limit);

  try {
    const rows = db.prepare(sql).all(...params) as Array<{
      item_class: string;
      mod_id: string;
      mod_group: string | null;
      name: string;
      text: string;
      side: string;
      ilvl: number;
      weight: number;
      tier: number | null;
      tags_json: string;
      families_json: string;
      ranges_json: string;
    }>;

    return rows.map((r) => ({
      itemClass: String(r.item_class),
      id: String(r.mod_id),
      group: r.mod_group != null ? String(r.mod_group) : null,
      name: String(r.name),
      text: String(r.text),
      side: String(r.side),
      ilvl: Number(r.ilvl),
      weight: Number(r.weight),
      tier: r.tier != null ? Number(r.tier) : null,
      tags: parseJsonArray<string>(String(r.tags_json)),
      families: parseJsonArray<string>(String(r.families_json)),
      ranges: parseJsonArray<{ text: string; min: number; max: number }>(String(r.ranges_json)),
    }));
  } catch {
    return [];
  }
}
