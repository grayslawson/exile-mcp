import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Game patch labels this build's rules, filter tools and datasets cover. */
export const SUPPORTED_GAME_PATCHES = ["1.0.0", "1.0.0B", "1.0.0C"] as const;

/** Default patch label stamped into provenance when the caller does not pass one. */
export const DEFAULT_GAME_PATCH = "1.0.0C";

/** PoB2 data revision the bundled base, rune and skill tables were extracted from. */
export const POB_DATA_VERSION = "0.27.0";

/** Reference loot-filter baseline (`NeverSink-Filter-for-PoE2`) the filter audit/patch/restyle tools target. */
export const NEVERSINK_FILTER_REFERENCE = "1.0.1a";

export interface LiveCatalogVintage {
  version: string;
  league: string;
  fetchedAt: string;
}

export interface PobDataVintage {
  /** Semantic PoB2 data version, e.g. "0.27.0". */
  version: string;
  /** Verbatim `sourceVersion` from the bundled dataset, e.g. "PoB2 0.27.0". */
  sourceVersion: string;
  fetchedAt: string;
}

export interface DataVintage {
  gamePatches: readonly string[];
  defaultPatch: string;
  /** Date (YYYY-MM-DD) the bundled live catalog was processed/synced; null when unavailable. */
  processedAt: string | null;
  liveCatalog: LiveCatalogVintage | null;
  pobData: PobDataVintage | null;
  neverSinkFilterReference: string;
}

const BUNDLED_DATA_DIR = fileURLToPath(new URL("../../data/", import.meta.url));

function candidateDataDirs(dataPath?: string): string[] {
  const explicit = dataPath?.trim() || process.env.EXILE_MCP_DATA_PATH?.trim();
  const userDir = join(homedir(), ".exile-mcp", "data");
  const dirs = [
    explicit,
    existsSync(join(userDir, "live-catalog-1.0.json")) ? userDir : undefined,
    BUNDLED_DATA_DIR,
    resolve(process.cwd(), "data"),
    resolve(process.cwd(), "packages/exile-mcp/data"),
  ].filter((d): d is string => Boolean(d));
  return dirs;
}

function resolveDataDir(dataPath?: string): string {
  for (const dir of candidateDataDirs(dataPath)) {
    if (existsSync(join(dir, "live-catalog-1.0.json")) || existsSync(join(dir, "bases-1.0.json"))) {
      return dir;
    }
  }
  return BUNDLED_DATA_DIR;
}

function readJsonRecord(filePath: string): Record<string, unknown> | null {
  if (!existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function readLiveCatalog(dir: string): LiveCatalogVintage | null {
  const doc = readJsonRecord(join(dir, "live-catalog-1.0.json"));
  if (!doc) return null;
  const version = asString(doc.version) ?? "1.0";
  const league = asString(doc.league) ?? "unknown league";
  const fetchedAt = asString(doc.fetchedAt) ?? "unknown";
  return { version, league, fetchedAt };
}

function readPobData(dir: string): PobDataVintage | null {
  const doc = readJsonRecord(join(dir, "bases-1.0.json"));
  if (!doc) return null;
  const sourceVersion = asString(doc.sourceVersion) ?? `PoB2 ${POB_DATA_VERSION}`;
  const version = sourceVersion.replace(/^PoB2\s*/i, "");
  const fetchedAt = asString(doc.fetchedAt) ?? "unknown";
  return { version, sourceVersion, fetchedAt };
}

function dateOnly(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(iso.trim());
  return m ? m[1]! : null;
}

const vintageCache = new Map<string, DataVintage>();

/** Clears the cached vintage metadata (e.g. after `exile-mcp update-data` refreshes the catalog). */
export function clearDataVintageCache(): void {
  vintageCache.clear();
}

/**
 * Dataset vintage shipped with (or refreshed into) this install: live catalog version/league/fetch date,
 * extracted PoB2 data revision, supported game patches and the NeverSink reference filter version.
 */
export function getDataVintage(dataPath?: string): DataVintage {
  const dir = resolveDataDir(dataPath);
  const cached = vintageCache.get(dir);
  if (cached) return cached;

  const liveCatalog = readLiveCatalog(dir);
  const pobData = readPobData(dir);
  const processedAt = dateOnly(liveCatalog?.fetchedAt) ?? dateOnly(pobData?.fetchedAt);
  const vintage: DataVintage = {
    gamePatches: SUPPORTED_GAME_PATCHES,
    defaultPatch: DEFAULT_GAME_PATCH,
    processedAt,
    liveCatalog,
    pobData,
    neverSinkFilterReference: NEVERSINK_FILTER_REFERENCE,
  };
  vintageCache.set(dir, vintage);
  return vintage;
}

/** One-line stamp (used in tool provenance) describing how fresh the bundled datasets are. */
export function formatDataVintage(vintage: DataVintage = getDataVintage()): string {
  const catalog = vintage.liveCatalog
    ? `live-catalog ${vintage.liveCatalog.version} (${vintage.liveCatalog.league}, ${dateOnly(vintage.liveCatalog.fetchedAt) ?? vintage.liveCatalog.fetchedAt})`
    : "live-catalog unknown";
  const pob = vintage.pobData
    ? `${vintage.pobData.sourceVersion} data (${vintage.pobData.fetchedAt})`
    : `PoB2 ${POB_DATA_VERSION} data`;
  return [
    `patches ${vintage.gamePatches.join("/")}`,
    catalog,
    pob,
    `NeverSink ${vintage.neverSinkFilterReference} reference`,
    `processed ${vintage.processedAt ?? "unknown"}`,
  ].join("; ");
}
