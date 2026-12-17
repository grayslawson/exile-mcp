import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export interface GamedataDbOptions {
  dbPath?: string;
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

let cachedDb: DatabaseSync | null = null;
let cachedPath: string | null = null;

/** Returns the default user cache location (`~/.cache/exile-mcp/gamedata.sqlite`). */
export function getUserCacheGamedataDbPath(): string {
  return join(homedir(), ".cache", "exile-mcp", "gamedata.sqlite");
}

/**
 * Resolves the active gamedata SQLite database path in priority order:
 * 1. Explicit `dbPath` option
 * 2. `EXILE_MCP_GAMEDATA_DB` environment variable
 * 3. User cache `~/.cache/exile-mcp/gamedata.sqlite`
 * 4. Bundled `data/gamedata.sqlite`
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
}): GamedataSearchHit {
  return {
    id: Number(row.id),
    kind: String(row.kind),
    name: String(row.name),
    baseType: row.base_type != null ? String(row.base_type) : null,
    category: row.category != null ? String(row.category) : null,
    ilvl: row.ilvl != null ? Number(row.ilvl) : null,
    payload: parsePayload(String(row.payload)),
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

  if (hasFts5Table(db)) {
    const ftsExpr = escapeFts5Query(query);
    if (!ftsExpr) return [];
    try {
      const sql = kind
        ? `SELECT e.id, e.kind, e.name, e.base_type, e.category, e.ilvl, e.payload, bm25(entities_fts) AS rank
           FROM entities_fts
           JOIN entities e ON e.id = entities_fts.rowid
           WHERE entities_fts MATCH ? AND e.kind = ?
           ORDER BY rank, e.id
           LIMIT ?`
        : `SELECT e.id, e.kind, e.name, e.base_type, e.category, e.ilvl, e.payload, bm25(entities_fts) AS rank
           FROM entities_fts
           JOIN entities e ON e.id = entities_fts.rowid
           WHERE entities_fts MATCH ?
           ORDER BY rank, e.id
           LIMIT ?`;
      const rows = (
        kind
          ? db.prepare(sql).all(ftsExpr, kind, limit)
          : db.prepare(sql).all(ftsExpr, limit)
      ) as Array<{
        id: number;
        kind: string;
        name: string;
        base_type: string | null;
        category: string | null;
        ilvl: number | null;
        payload: string;
        rank: number;
      }>;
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
      ? `SELECT id, kind, name, base_type, category, ilvl, payload, 0 AS rank
         FROM entities
         WHERE kind = ? AND (name LIKE ? ESCAPE '\\' OR COALESCE(base_type, '') LIKE ? ESCAPE '\\' OR COALESCE(category, '') LIKE ? ESCAPE '\\')
         ORDER BY CASE WHEN LOWER(name) = LOWER(?) THEN 0 ELSE 1 END, id
         LIMIT ?`
      : `SELECT id, kind, name, base_type, category, ilvl, payload, 0 AS rank
         FROM entities
         WHERE name LIKE ? ESCAPE '\\' OR COALESCE(base_type, '') LIKE ? ESCAPE '\\' OR COALESCE(category, '') LIKE ? ESCAPE '\\'
         ORDER BY CASE WHEN LOWER(name) = LOWER(?) THEN 0 ELSE 1 END, id
         LIMIT ?`;
    const rows = (
      kind
        ? db.prepare(sql).all(kind, pattern, pattern, pattern, trimmed, limit)
        : db.prepare(sql).all(pattern, pattern, pattern, trimmed, limit)
    ) as Array<{
      id: number;
      kind: string;
      name: string;
      base_type: string | null;
      category: string | null;
      ilvl: number | null;
      payload: string;
      rank: number;
    }>;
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
