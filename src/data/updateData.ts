import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { fetchPoe2ScoutPrices } from "../meta/fetchers.js";
import { DEFAULT_POE2_LEAGUE } from "../trade/url.js";
import { closeGamedataDb, getUserCacheGamedataDbPath } from "./gamedataDb.js";

export const POE2SCOUT_LIVE_CATEGORIES: readonly string[] = [
  "currency",
  "fragments",
  "runes",
  "essences",
  "ultimatum",
  "expedition",
  "ritual",
  "vaultkeys",
  "breach",
  "abyss",
  "uncutgems",
  "lineagesupportgems",
  "delirium",
  "idol",
  "incursion",
  "armour",
  "weapon",
  "accessory",
  "jewel",
  "flask",
  "sanctum",
];

export interface LiveCatalogSnapshot {
  version: string;
  league: string;
  fetchedAt: string;
  categories: Record<string, string[]>;
}

export interface UpdateDataOptions {
  league?: string;
  cacheDir?: string;
  outPath?: string;
  offline?: boolean;
  dataDir?: string;
  fetchImpl?: typeof fetch;
}

export interface UpdateDataSummary {
  updated: boolean;
  offline: boolean;
  league: string;
  liveItemCount: number;
  liveCatalogPath: string;
  dbPath: string;
  dbSizeBytes: number;
  meta: Record<string, string>;
  warnings: string[];
}

interface EntitiesFileShape {
  version?: string;
  source?: { generated?: string };
  gems?: Array<{ n: string; t?: string; g?: string[] }>;
  uniques?: Array<{ n: string; b?: string; c?: string; l?: number; lg?: string; m?: string[] }>;
  bases?: Array<{ n: string; c?: string; l?: number; m?: string[] }>;
  areas?: Array<{ id?: string; n: string; lv?: number; act?: number; pin?: number; bm?: string[]; b?: string[] }>;
  keyItems?: Array<{ n: string; c?: string; x?: string; ar?: string }>;
  monsters?: Array<{ id?: string; n: string; c?: string; a?: string[] }>;
}

interface RunesFileShape {
  version?: string;
  sourceVersion?: string;
  runes?: Record<string, Record<string, { type?: string; levelReq?: number; stats?: string[] }>>;
}

interface ModPoolsFileShape {
  patch?: string;
  sourceVersion?: string;
  classes?: Record<
    string,
    {
      tiers?: Array<{
        id?: string;
        name?: string;
        text?: string;
        side?: string;
        ilvl?: number;
        weight?: number;
        tier?: number;
        tags?: string[];
        families?: string[];
        ranges?: unknown[];
      }>;
    }
  >;
}

function resolveDefaultDataDir(explicitDir?: string): string {
  if (explicitDir?.trim()) return resolve(explicitDir.trim());
  const candidates = [
    fileURLToPath(new URL("../../data", import.meta.url)),
    resolve(process.cwd(), "data"),
    resolve(process.cwd(), "packages/exile-mcp/data"),
  ];
  for (const candidate of candidates) {
    if (existsSync(join(candidate, "entities-1.0.json.gz"))) {
      return candidate;
    }
  }
  throw new Error(`Bundled data directory not found. Checked: ${candidates.join(", ")}`);
}

function readJsonOrGz<T>(filePath: string): T {
  const buf = readFileSync(filePath);
  const text = filePath.endsWith(".gz") ? gunzipSync(buf).toString("utf8") : buf.toString("utf8");
  return JSON.parse(text) as T;
}

function findMatchingDataFiles(dataDir: string, prefix: string): string[] {
  if (!existsSync(dataDir)) return [];
  return readdirSync(dataDir)
    .filter((f) => f.startsWith(prefix) && (f.endsWith(".json") || f.endsWith(".json.gz")))
    .sort()
    .map((f) => join(dataDir, f));
}

function writeFileAtomic(targetPath: string, content: string): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`;
  try {
    writeFileSync(tmpPath, content, "utf8");
    if (existsSync(targetPath)) rmSync(targetPath, { force: true });
    renameSync(tmpPath, targetPath);
  } catch (err) {
    if (existsSync(tmpPath)) rmSync(tmpPath, { force: true });
    throw err;
  }
}

function countSnapshotItems(snapshot: LiveCatalogSnapshot): number {
  const unique = new Set<string>();
  for (const names of Object.values(snapshot.categories ?? {})) {
    for (const n of names ?? []) {
      const clean = String(n ?? "").trim();
      if (clean) unique.add(clean);
    }
  }
  return unique.size;
}

function buildDatabaseAtomic(opts: {
  dataDir: string;
  liveCatalog: LiveCatalogSnapshot;
  outPath: string;
}): { dbSizeBytes: number; meta: Record<string, string> } {
  const entitiesPath = join(opts.dataDir, "entities-1.0.json.gz");
  if (!existsSync(entitiesPath)) {
    throw new Error(`Missing required entity pack: ${entitiesPath}`);
  }
  const entities = readJsonOrGz<EntitiesFileShape>(entitiesPath);
  const runeFiles = findMatchingDataFiles(opts.dataDir, "runes");
  const modPoolFiles = findMatchingDataFiles(opts.dataDir, "mod-pools");

  mkdirSync(dirname(opts.outPath), { recursive: true });
  const tmpPath = `${opts.outPath}.tmp.${process.pid}.${Date.now()}`;
  if (existsSync(tmpPath)) rmSync(tmpPath, { force: true });

  const counts: Record<string, number> = {
    gem: 0,
    unique: 0,
    base: 0,
    area: 0,
    key_item: 0,
    monster: 0,
    rune: 0,
    mod: 0,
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
    const insertLive = db.prepare(
      "INSERT INTO live_items (name, category, league) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET category = excluded.category, league = excluded.league",
    );
    const insertMeta = db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)");

    let nextId = 1;
    const pushEntity = (
      kind: string,
      name: string,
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
        const pack = readJsonOrGz<RunesFileShape>(runeFile);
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
        const pack = readJsonOrGz<ModPoolsFileShape>(modPoolFile);
        if (!modPoolsPatch && (pack.patch || pack.sourceVersion)) {
          modPoolsPatch = String(pack.patch ?? pack.sourceVersion);
        }
        for (const [className, spec] of Object.entries(pack.classes ?? {})) {
          for (const tier of spec?.tiers ?? []) {
            const name = String(tier.name || tier.id || "").trim();
            if (!name) continue;
            pushEntity(
              "mod",
              name,
              className,
              tier.side ?? null,
              tier.ilvl ?? null,
              {
                itemClass: className,
                id: tier.id,
                name: tier.name,
                text: tier.text,
                side: tier.side,
                ilvl: tier.ilvl,
                weight: tier.weight,
                tier: tier.tier,
                tags: tier.tags,
                families: tier.families,
                ranges: tier.ranges,
              },
              [className, tier.id, tier.text, ...(tier.tags ?? []), ...(tier.families ?? [])]
                .filter(Boolean)
                .join(" "),
            );
          }
        }
      }

      const league = String(opts.liveCatalog.league ?? "");
      for (const [cat, items] of Object.entries(opts.liveCatalog.categories ?? {})) {
        for (const itemName of items ?? []) {
          const clean = String(itemName ?? "").trim();
          if (!clean) continue;
          insertLive.run(clean, cat, league);
          counts.live_item += 1;
        }
      }

      const totalEntities = nextId - 1;
      const metaEntries: Record<string, string> = {
        schema_version: "1",
        built_at: new Date().toISOString(),
        entity_version: String(entities.version ?? ""),
        entity_generated: String(entities.source?.generated ?? ""),
        catalog_league: league,
        catalog_fetched_at: String(opts.liveCatalog.fetchedAt ?? ""),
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
    `);
    if (fts5Enabled) {
      db.exec("INSERT INTO entities_fts(entities_fts) VALUES('optimize');");
    }
    db.exec("PRAGMA journal_mode = DELETE;");
    db.exec("VACUUM;");

    const metaRows = db.prepare("SELECT key, value FROM meta ORDER BY key").all() as Array<{
      key: string;
      value: string;
    }>;
    const meta: Record<string, string> = {};
    for (const r of metaRows) meta[String(r.key)] = String(r.value);

    db.close();
    const dbSizeBytes = statSync(tmpPath).size;

    // Release any open read-only handle before replacing the target file (critical on Windows).
    closeGamedataDb();
    if (existsSync(opts.outPath)) rmSync(opts.outPath, { force: true });
    renameSync(tmpPath, opts.outPath);

    return { dbSizeBytes, meta };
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

async function fetchLiveCatalogSnapshot(opts: {
  league?: string;
  fetchImpl?: typeof fetch;
  warnings: string[];
}): Promise<LiveCatalogSnapshot> {
  const categories: Record<string, string[]> = {};
  let resolvedLeague = opts.league?.trim() || DEFAULT_POE2_LEAGUE;
  let sawResolvedLeague = false;

  for (const cat of POE2SCOUT_LIVE_CATEGORIES) {
    try {
      const res = await fetchPoe2ScoutPrices({
        category: cat,
        league: opts.league,
        fetchImpl: opts.fetchImpl,
      });
      if (!sawResolvedLeague && res.resolvedLeague) {
        resolvedLeague = res.resolvedLeague;
        sawResolvedLeague = true;
      }
      if (res.warning && !opts.warnings.includes(res.warning)) {
        opts.warnings.push(res.warning);
      }
      const names = new Set<string>();
      for (const row of res.items ?? []) {
        if (row.name && (row.quantity == null || row.quantity > 0)) {
          names.add(row.name.trim());
        }
      }
      categories[cat] = [...names].sort((a, b) => a.localeCompare(b));
    } catch (err) {
      categories[cat] = [];
      opts.warnings.push(
        `poe2scout category "${cat}" fetch failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return {
    version: "1.0",
    league: resolvedLeague,
    fetchedAt: new Date().toISOString(),
    categories,
  };
}

/**
 * Refreshes `live-catalog-1.0.json` (unless `offline: true`) and atomically rebuilds `gamedata.sqlite`.
 */
export async function runUpdateData(opts: UpdateDataOptions = {}): Promise<UpdateDataSummary> {
  const dataDir = resolveDefaultDataDir(opts.dataDir);
  const cacheDir = opts.cacheDir?.trim()
    ? resolve(opts.cacheDir.trim())
    : dirname(getUserCacheGamedataDbPath());
  const outPath = opts.outPath?.trim()
    ? resolve(opts.outPath.trim())
    : join(cacheDir, "gamedata.sqlite");

  const cachedLiveCatalogPath = join(cacheDir, "live-catalog-1.0.json");
  const bundledLiveCatalogPath = join(dataDir, "live-catalog-1.0.json");
  const warnings: string[] = [];
  const offline = Boolean(opts.offline);

  const loadExistingSnapshot = (): LiveCatalogSnapshot => {
    const sourcePath = existsSync(cachedLiveCatalogPath)
      ? cachedLiveCatalogPath
      : bundledLiveCatalogPath;
    if (!existsSync(sourcePath)) {
      warnings.push("No existing live-catalog-1.0.json found; live_items table will be empty.");
      return {
        version: "1.0",
        league: opts.league?.trim() || DEFAULT_POE2_LEAGUE,
        fetchedAt: "",
        categories: {},
      };
    }
    return JSON.parse(readFileSync(sourcePath, "utf8")) as LiveCatalogSnapshot;
  };

  let snapshot: LiveCatalogSnapshot;
  let liveCatalogPath = existsSync(cachedLiveCatalogPath)
    ? cachedLiveCatalogPath
    : bundledLiveCatalogPath;
  let updated = false;

  if (offline) {
    snapshot = loadExistingSnapshot();
    updated = true;
  } else {
    const fetched = await fetchLiveCatalogSnapshot({
      league: opts.league,
      fetchImpl: opts.fetchImpl,
      warnings,
    });
    const fetchedCount = countSnapshotItems(fetched);
    if (fetchedCount >= 400) {
      snapshot = fetched;
      writeFileAtomic(cachedLiveCatalogPath, `${JSON.stringify(snapshot, null, 2)}\n`);
      liveCatalogPath = cachedLiveCatalogPath;
      updated = true;
    } else {
      warnings.push(
        `Live poe2scout fetch returned only ${fetchedCount} items (expected >= 400); falling back to existing live-catalog-1.0.json.`,
      );
      snapshot = loadExistingSnapshot();
      updated = false;
    }
  }

  const { dbSizeBytes, meta } = buildDatabaseAtomic({
    dataDir,
    liveCatalog: snapshot,
    outPath,
  });

  return {
    updated,
    offline,
    league: snapshot.league || opts.league?.trim() || DEFAULT_POE2_LEAGUE,
    liveItemCount: Number(meta.count_live_items ?? countSnapshotItems(snapshot)),
    liveCatalogPath,
    dbPath: outPath,
    dbSizeBytes,
    meta,
    warnings,
  };
}
