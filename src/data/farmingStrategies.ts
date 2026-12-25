import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { getUserDataDir } from "./pools.js";

export type IndexedFarmingSource =
  | "maxroll"
  | "mobalytics"
  | "farm_of_exile"
  | "youtube_rss"
  | "reddit"
  | "curated";

export type FarmingStage = "league_start" | "mid" | "endgame";
export type FarmingBudget = "low" | "mid" | "high";
export type FarmingProvenance = "confirmed_1_0" | "community_sample" | "community_estimate";

export interface IndexedFarmingStrategy {
  id: string;
  title: string;
  creator: string | null;
  source: IndexedFarmingSource;
  /** Canonical link back to the creator's guide (never republished prose). */
  url: string | null;
  videoUrl: string | null;
  patch: string;
  provenance: FarmingProvenance;
  stage: FarmingStage;
  budget: FarmingBudget;
  atlasPointsNeeded: number;
  master: string | null;
  biomes: string[];
  mechanics: string[];
  bestBuilds: string[];
  estDivPerHour: string;
  estDivPerHourLow: number | null;
  estDivPerHourHigh: number | null;
  entryCost: string | null;
  profitDrivers: string[];
  requirements: string[];
  tips: string[];
  warnings: string[];
  tags: string[];
  summary: string;
  updatedAt: string;
}

export interface FarmingAntiRecommendation {
  id: string;
  name: string;
  source: string;
  sourceUrl: string | null;
  observedEstDivPerHour: string;
  reason: string;
  asOf: string;
}

export interface BundledFarmingPack {
  schemaVersion: 1;
  patch: string;
  league: string;
  generatedAt: string;
  source: string;
  strategies: IndexedFarmingStrategy[];
  antiRecommendations: FarmingAntiRecommendation[];
}

export interface FarmingSearchOptions {
  query?: string;
  stage?: string;
  budget?: string;
  mechanic?: string;
  source?: string;
  tag?: string;
  limit?: number;
  dataPath?: string;
  customPath?: string;
}

let cachedPack: BundledFarmingPack | null = null;
let cachedPackPath: string | null = null;
let cachedDefaultFarmingFile: string | null | undefined = undefined;
const customFarmingCache = new Map<string, IndexedFarmingStrategy[]>();

const STAGE_ALIASES: Record<string, FarmingStage> = {
  day1_3: "league_start",
  "day1-3": "league_start",
  early: "league_start",
  starter: "league_start",
  league_start: "league_start",
  "league-start": "league_start",
  week1_2: "mid",
  "week1-2": "mid",
  mid: "mid",
  midgame: "mid",
  mid_late: "endgame",
  "mid-late": "endgame",
  late: "endgame",
  endgame: "endgame",
};

const BUDGET_ALIASES: Record<string, FarmingBudget> = {
  low: "low",
  budget: "low",
  starter: "low",
  mid: "mid",
  medium: "mid",
  moderate: "mid",
  high: "high",
  endgame: "high",
  juiced: "high",
};

export function normalizeFarmingStage(raw?: string): FarmingStage | undefined {
  const key = raw?.trim().toLowerCase();
  if (!key) return undefined;
  return STAGE_ALIASES[key];
}

export function normalizeFarmingBudget(raw?: string): FarmingBudget | undefined {
  const key = raw?.trim().toLowerCase();
  if (!key) return undefined;
  return BUDGET_ALIASES[key];
}

function defaultBundledDataDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, "../../data"),
    resolve(here, "../../../data"),
    resolve(process.cwd(), "data"),
    resolve(process.cwd(), "packages/exile-mcp/data"),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, "farming-1.0.json"))) return dir;
  }
  return candidates[0]!;
}

export function clearBundledFarmingCache(): void {
  cachedPack = null;
  cachedPackPath = null;
  cachedDefaultFarmingFile = undefined;
  customFarmingCache.clear();
}

function resolveFarmingFile(dataPath?: string): string | null {
  const explicit = dataPath?.trim() || process.env.EXILE_MCP_FARMING_DATA_PATH?.trim();
  if (!explicit && cachedDefaultFarmingFile !== undefined) {
    return cachedDefaultFarmingFile;
  }
  const candidates: string[] = [];
  if (explicit) {
    candidates.push(explicit.endsWith(".json") ? explicit : join(explicit, "farming-1.0.json"));
  }
  candidates.push(join(getUserDataDir(), "farming-1.0.json"));
  candidates.push(join(defaultBundledDataDir(), "farming-1.0.json"));

  for (const file of candidates) {
    if (existsSync(file)) {
      if (!explicit) cachedDefaultFarmingFile = file;
      return file;
    }
  }
  if (!explicit) cachedDefaultFarmingFile = null;
  return null;
}

export function getCustomFarmingPath(overridePath?: string): string {
  if (overridePath?.trim()) return overridePath.trim();
  const envPath = process.env.EXILE_MCP_CUSTOM_FARMING_PATH?.trim();
  if (envPath) return envPath;
  return join(homedir(), ".exile-mcp", "farming-custom.json");
}

function loadCustomFarmingStrategies(customPath?: string): IndexedFarmingStrategy[] {
  const file = getCustomFarmingPath(customPath);
  const cached = customFarmingCache.get(file);
  if (cached) return cached;
  if (!existsSync(file)) {
    customFarmingCache.set(file, []);
    return [];
  }
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { strategies?: IndexedFarmingStrategy[] };
    const list = Array.isArray(raw.strategies) ? raw.strategies : [];
    customFarmingCache.set(file, list);
    return list;
  } catch {
    customFarmingCache.set(file, []);
    return [];
  }
}

export function saveCustomFarmingStrategy(
  entry: IndexedFarmingStrategy,
  opts: { customPath?: string } = {},
): { saved: boolean; updated: boolean; customPath: string; totalCustomStrategies: number; entry: IndexedFarmingStrategy } {
  const customPath = getCustomFarmingPath(opts.customPath);
  const existing = [...loadCustomFarmingStrategies(customPath)];
  const idx = existing.findIndex((s) => s.id === entry.id || (entry.url && s.url === entry.url));
  let updated = false;
  if (idx >= 0) {
    existing[idx] = entry;
    updated = true;
  } else {
    existing.push(entry);
  }
  mkdirSync(dirname(customPath), { recursive: true });
  const tmp = `${customPath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(
    tmp,
    `${JSON.stringify({ schemaVersion: 1, updatedAt: new Date().toISOString(), strategies: existing }, null, 2)}\n`,
    "utf8",
  );
  renameSync(tmp, customPath);
  customFarmingCache.delete(customPath);
  clearBundledFarmingCache();
  return { saved: true, updated, customPath, totalCustomStrategies: existing.length, entry };
}

export function removeCustomFarmingStrategy(
  idOrTitle: string,
  opts: { customPath?: string } = {},
): { removed: boolean; removedTitle?: string; customPath: string } {
  const customPath = getCustomFarmingPath(opts.customPath);
  const existing = [...loadCustomFarmingStrategies(customPath)];
  const q = idOrTitle.trim().toLowerCase();
  const idx = existing.findIndex((s) => s.id.toLowerCase() === q || s.title.toLowerCase() === q);
  if (idx < 0) return { removed: false, customPath };
  const [removed] = existing.splice(idx, 1);
  mkdirSync(dirname(customPath), { recursive: true });
  const tmp = `${customPath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(
    tmp,
    `${JSON.stringify({ schemaVersion: 1, updatedAt: new Date().toISOString(), strategies: existing }, null, 2)}\n`,
    "utf8",
  );
  renameSync(tmp, customPath);
  customFarmingCache.delete(customPath);
  clearBundledFarmingCache();
  return { removed: true, removedTitle: removed?.title, customPath };
}

export function loadBundledFarmingPack(dataPath?: string, customPath?: string): BundledFarmingPack {
  const file = resolveFarmingFile(dataPath);
  let basePack: BundledFarmingPack;
  if (!file) {
    basePack = {
      schemaVersion: 1,
      patch: "1.0.0",
      league: "Conquerors of Wraeclast",
      generatedAt: new Date(0).toISOString(),
      source: "empty",
      strategies: [],
      antiRecommendations: [],
    };
  } else if (cachedPack && cachedPackPath === file) {
    basePack = cachedPack;
  } else {
    try {
      const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<BundledFarmingPack>;
      basePack = {
        schemaVersion: 1,
        patch: typeof raw.patch === "string" ? raw.patch : "1.0.0",
        league: typeof raw.league === "string" ? raw.league : "Conquerors of Wraeclast",
        generatedAt: typeof raw.generatedAt === "string" ? raw.generatedAt : new Date().toISOString(),
        source: typeof raw.source === "string" ? raw.source : file,
        strategies: Array.isArray(raw.strategies) ? raw.strategies : [],
        antiRecommendations: Array.isArray(raw.antiRecommendations) ? raw.antiRecommendations : [],
      };
      cachedPack = basePack;
      cachedPackPath = file;
    } catch {
      basePack = {
        schemaVersion: 1,
        patch: "1.0.0",
        league: "Conquerors of Wraeclast",
        generatedAt: new Date(0).toISOString(),
        source: "invalid",
        strategies: [],
        antiRecommendations: [],
      };
    }
  }

  const custom = loadCustomFarmingStrategies(customPath);
  if (custom.length === 0) return basePack;

  const byId = new Map<string, IndexedFarmingStrategy>();
  for (const s of basePack.strategies) byId.set(s.id, s);
  for (const s of custom) byId.set(s.id, s);
  return { ...basePack, strategies: [...byId.values()] };
}

function normalizeSearchText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function strategyHaystack(s: IndexedFarmingStrategy): string {
  return normalizeSearchText(
    [
      s.id,
      s.title,
      s.creator ?? "",
      s.source,
      s.master ?? "",
      ...s.biomes,
      ...s.mechanics,
      ...s.bestBuilds,
      ...s.tags,
      ...s.profitDrivers,
      s.summary,
    ].join(" "),
  );
}

/** Searches and ranks indexed farming strategies (highest estimated div/hr ceiling first). */
export function searchIndexedFarmingStrategies(
  opts: FarmingSearchOptions = {},
): IndexedFarmingStrategy[] {
  const pack = loadBundledFarmingPack(opts.dataPath, opts.customPath);
  const stage = normalizeFarmingStage(opts.stage);
  const budget = normalizeFarmingBudget(opts.budget);
  const mechanic = opts.mechanic?.trim().toLowerCase();
  const source = opts.source?.trim().toLowerCase();
  const tag = opts.tag?.trim().toLowerCase();
  const tokens = opts.query ? normalizeSearchText(opts.query).split(" ").filter(Boolean) : [];
  const limit = opts.limit && Number.isFinite(opts.limit) ? Math.max(1, Math.min(100, Math.floor(opts.limit))) : 50;

  const matches = pack.strategies.filter((s) => {
    if (stage && s.stage !== stage) return false;
    if (budget && s.budget !== budget) return false;
    if (source && s.source.toLowerCase() !== source) return false;
    if (mechanic && !s.mechanics.some((m) => m.toLowerCase().includes(mechanic))) return false;
    if (tag && !s.tags.some((t) => t.toLowerCase() === tag)) return false;
    if (tokens.length > 0) {
      const hay = strategyHaystack(s);
      if (!tokens.every((tok) => hay.includes(tok))) return false;
    }
    return true;
  });

  matches.sort((a, b) => {
    const hiDiff = (b.estDivPerHourHigh ?? -1) - (a.estDivPerHourHigh ?? -1);
    if (hiDiff !== 0) return hiDiff;
    const loDiff = (b.estDivPerHourLow ?? -1) - (a.estDivPerHourLow ?? -1);
    if (loDiff !== 0) return loDiff;
    return a.title.localeCompare(b.title);
  });

  return matches.slice(0, limit);
}

// ---------------------------------------------------------------------------
// Rolling SQLite index store (mirrors src/meta/ninjaIndex.ts NinjaBuildStore)
// ---------------------------------------------------------------------------

export function resolveFarmingDbPath(explicitPath?: string): string {
  const fromArg = explicitPath?.trim();
  if (fromArg) return fromArg;
  const fromEnv = process.env.EXILE_MCP_FARMING_DB?.trim();
  if (fromEnv) return fromEnv;
  return join(homedir(), ".exile-mcp", "farming.sqlite");
}

export interface FarmingStoreStats {
  count: number;
  leagues: string[];
  sources: Record<string, number>;
  updatedAt: string | null;
  dbPath: string;
}

export interface FarmingDbRecord extends IndexedFarmingStrategy {
  league: string;
  snapshotName: string;
  views?: number;
  viewsPerHour?: number;
}

/** Built-in `node:sqlite` store for synced PoE 2 farming strategies (`farming.sqlite`). */
export class FarmingStrategyStore {
  readonly dbPath: string;
  private readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    this.dbPath = resolveFarmingDbPath(dbPath);
    if (this.dbPath !== ":memory:") {
      mkdirSync(dirname(this.dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS strategies (
        id TEXT NOT NULL,
        league TEXT NOT NULL,
        snapshot_name TEXT NOT NULL,
        title TEXT NOT NULL,
        creator TEXT,
        source TEXT NOT NULL,
        url TEXT,
        video_url TEXT,
        patch TEXT NOT NULL,
        provenance TEXT NOT NULL,
        stage TEXT NOT NULL,
        budget TEXT NOT NULL,
        atlas_points_needed INTEGER NOT NULL,
        master TEXT,
        est_div_per_hour TEXT NOT NULL,
        est_div_low REAL,
        est_div_high REAL,
        summary TEXT NOT NULL,
        views REAL DEFAULT 0,
        views_per_hour REAL DEFAULT 0,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (league, snapshot_name, id)
      );

      CREATE INDEX IF NOT EXISTS idx_farming_stage_budget ON strategies (stage, budget);
      CREATE INDEX IF NOT EXISTS idx_farming_source ON strategies (source);
      CREATE INDEX IF NOT EXISTS idx_farming_div_high ON strategies (est_div_high DESC);
    `);
  }

  upsertMany(records: readonly FarmingDbRecord[]): number {
    if (records.length === 0) return 0;
    const stmt = this.db.prepare(`
      INSERT INTO strategies (
        id, league, snapshot_name, title, creator, source, url, video_url,
        patch, provenance, stage, budget, atlas_points_needed, master,
        est_div_per_hour, est_div_low, est_div_high, summary, views, views_per_hour,
        payload_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(league, snapshot_name, id) DO UPDATE SET
        title = excluded.title,
        creator = excluded.creator,
        source = excluded.source,
        url = excluded.url,
        video_url = excluded.video_url,
        patch = excluded.patch,
        provenance = excluded.provenance,
        stage = excluded.stage,
        budget = excluded.budget,
        atlas_points_needed = excluded.atlas_points_needed,
        master = excluded.master,
        est_div_per_hour = excluded.est_div_per_hour,
        est_div_low = excluded.est_div_low,
        est_div_high = excluded.est_div_high,
        summary = excluded.summary,
        views = excluded.views,
        views_per_hour = excluded.views_per_hour,
        payload_json = excluded.payload_json,
        updated_at = excluded.updated_at
    `);

    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const r of records) {
        stmt.run(
          r.id,
          r.league,
          r.snapshotName,
          r.title,
          r.creator ?? null,
          r.source,
          r.url ?? null,
          r.videoUrl ?? null,
          r.patch,
          r.provenance,
          r.stage,
          r.budget,
          Math.max(0, Math.floor(r.atlasPointsNeeded || 0)),
          r.master ?? null,
          r.estDivPerHour,
          r.estDivPerHourLow ?? null,
          r.estDivPerHourHigh ?? null,
          r.summary,
          typeof r.views === "number" && Number.isFinite(r.views) ? r.views : 0,
          typeof r.viewsPerHour === "number" && Number.isFinite(r.viewsPerHour) ? r.viewsPerHour : 0,
          JSON.stringify(r),
          r.updatedAt,
        );
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    return records.length;
  }

  deleteSnapshot(league: string, snapshotName: string): void {
    this.db
      .prepare("DELETE FROM strategies WHERE league = ? AND snapshot_name = ?")
      .run(league, snapshotName);
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(key, value);
  }

  getMeta(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  search(opts: { stage?: string; budget?: string; source?: string; query?: string; limit?: number } = {}): FarmingDbRecord[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    const stage = normalizeFarmingStage(opts.stage);
    const budget = normalizeFarmingBudget(opts.budget);
    if (stage) {
      clauses.push("stage = ?");
      params.push(stage);
    }
    if (budget) {
      clauses.push("budget = ?");
      params.push(budget);
    }
    if (opts.source?.trim()) {
      clauses.push("LOWER(source) = ?");
      params.push(opts.source.trim().toLowerCase());
    }
    if (opts.query?.trim()) {
      const like = `%${opts.query.trim().toLowerCase()}%`;
      clauses.push("(LOWER(title) LIKE ? OR LOWER(summary) LIKE ? OR LOWER(payload_json) LIKE ?)");
      params.push(like, like, like);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = opts.limit && Number.isFinite(opts.limit) ? Math.max(1, Math.min(200, Math.floor(opts.limit))) : 50;
    const rows = this.db
      .prepare(
        `SELECT payload_json FROM strategies ${where} ORDER BY COALESCE(est_div_high, -1) DESC, views DESC, title ASC LIMIT ?`,
      )
      .all(...params, limit) as Array<{ payload_json: string }>;
    return rows.map((r) => JSON.parse(r.payload_json) as FarmingDbRecord);
  }

  stats(): FarmingStoreStats {
    const countRow = this.db.prepare("SELECT COUNT(*) AS c, MAX(updated_at) AS latest FROM strategies").get() as {
      c: number;
      latest: string | null;
    };
    const leagueRows = this.db.prepare("SELECT DISTINCT league FROM strategies ORDER BY league ASC").all() as Array<{
      league: string;
    }>;
    const srcRows = this.db
      .prepare("SELECT snapshot_name, COUNT(*) AS c FROM strategies GROUP BY snapshot_name ORDER BY snapshot_name ASC")
      .all() as Array<{ snapshot_name: string; c: number }>;
    const sources: Record<string, number> = {};
    for (const r of srcRows) sources[r.snapshot_name] = r.c;
    return {
      count: countRow.c,
      leagues: leagueRows.map((l) => l.league),
      sources,
      updatedAt: countRow.latest,
      dbPath: this.dbPath,
    };
  }

  close(): void {
    this.db.close();
  }
}
