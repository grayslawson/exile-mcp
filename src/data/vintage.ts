import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface PatchManifestSources {
  pob2Repo?: string;
  neverSinkRepo?: string;
  poe2ScoutLeague?: string;
}

export interface PatchManifest {
  gamePatches: readonly string[];
  defaultPatch: string;
  pobDataVersion: string;
  neverSinkFilterReference: string;
  updatedAt: string | null;
  sources: PatchManifestSources;
}

const FALLBACK_MANIFEST: PatchManifest = {
  gamePatches: ["1.0.0", "1.0.0B", "1.0.0C", "1.0.1"],
  defaultPatch: "1.0.1",
  pobDataVersion: "0.28.1",
  neverSinkFilterReference: "1.0.3a",
  updatedAt: "2026-12-27",
  sources: {
    pob2Repo: "PathOfBuildingCommunity/PathOfBuilding-PoE2",
    neverSinkRepo: "NeverSinkDev/NeverSink-Filter-for-PoE2",
    poe2ScoutLeague: "Conquerors of Wraeclast",
  },
};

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
    if (
      existsSync(join(dir, "live-catalog-1.0.json")) ||
      existsSync(join(dir, "bases-1.0.json")) ||
      existsSync(join(dir, "patch-manifest.json"))
    ) {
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

function asStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const items = value.map(asString).filter((s): s is string => Boolean(s));
  return items.length > 0 ? items : null;
}

function parsePatchManifest(doc: Record<string, unknown>): PatchManifest {
  const rawSources =
    doc.sources && typeof doc.sources === "object" && !Array.isArray(doc.sources)
      ? (doc.sources as Record<string, unknown>)
      : {};
  const pob2Repo = asString(rawSources.pob2Repo) ?? FALLBACK_MANIFEST.sources.pob2Repo;
  const neverSinkRepo = asString(rawSources.neverSinkRepo) ?? FALLBACK_MANIFEST.sources.neverSinkRepo;
  const poe2ScoutLeague = asString(rawSources.poe2ScoutLeague) ?? FALLBACK_MANIFEST.sources.poe2ScoutLeague;

  return {
    gamePatches: asStringArray(doc.gamePatches) ?? FALLBACK_MANIFEST.gamePatches,
    defaultPatch: asString(doc.defaultPatch) ?? FALLBACK_MANIFEST.defaultPatch,
    pobDataVersion: asString(doc.pobDataVersion) ?? FALLBACK_MANIFEST.pobDataVersion,
    neverSinkFilterReference: asString(doc.neverSinkFilterReference) ?? FALLBACK_MANIFEST.neverSinkFilterReference,
    updatedAt: asString(doc.updatedAt) ?? FALLBACK_MANIFEST.updatedAt,
    sources: {
      ...(pob2Repo ? { pob2Repo } : {}),
      ...(neverSinkRepo ? { neverSinkRepo } : {}),
      ...(poe2ScoutLeague ? { poe2ScoutLeague } : {}),
    },
  };
}

function readPatchManifest(dir: string): PatchManifest | null {
  const doc = readJsonRecord(join(dir, "patch-manifest.json"));
  if (!doc) return null;
  return parsePatchManifest(doc);
}

/**
 * Loads `data/patch-manifest.json` from the given directory (falling back to the bundled
 * manifest, then static fallback constants when the file is missing or unreadable).
 */
export function loadPatchManifest(dataPath?: string): PatchManifest {
  if (dataPath?.trim()) {
    const explicit = readPatchManifest(dataPath.trim());
    if (explicit) return explicit;
  }
  return readPatchManifest(BUNDLED_DATA_DIR) ?? FALLBACK_MANIFEST;
}

const BUNDLED_MANIFEST = loadPatchManifest();

/** Game patch labels this build's rules, filter tools and datasets cover. */
export const SUPPORTED_GAME_PATCHES: readonly string[] = BUNDLED_MANIFEST.gamePatches;

/** Default patch label stamped into provenance when the caller does not pass one. */
export const DEFAULT_GAME_PATCH: string = BUNDLED_MANIFEST.defaultPatch;

/** PoB2 data revision the bundled base, rune and skill tables were extracted from. */
export const POB_DATA_VERSION: string = BUNDLED_MANIFEST.pobDataVersion;

/** Reference loot-filter baseline (`NeverSink-Filter-for-PoE2`) the filter audit/patch/restyle tools target. */
export const NEVERSINK_FILTER_REFERENCE: string = BUNDLED_MANIFEST.neverSinkFilterReference;

function readLiveCatalog(dir: string): LiveCatalogVintage | null {
  const doc = readJsonRecord(join(dir, "live-catalog-1.0.json"));
  if (!doc) return null;
  const version = asString(doc.version) ?? "1.0";
  const league = asString(doc.league) ?? "unknown league";
  const fetchedAt = asString(doc.fetchedAt) ?? "unknown";
  return { version, league, fetchedAt };
}

function readPobData(dir: string, fallbackVersion: string): PobDataVintage | null {
  const doc = readJsonRecord(join(dir, "bases-1.0.json"));
  if (!doc) return null;
  const sourceVersion = asString(doc.sourceVersion) ?? `PoB2 ${fallbackVersion}`;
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

  const manifest = readPatchManifest(dir) ?? loadPatchManifest();
  const liveCatalog = readLiveCatalog(dir);
  const pobData = readPobData(dir, manifest.pobDataVersion);
  const processedAt =
    dateOnly(liveCatalog?.fetchedAt) ?? dateOnly(pobData?.fetchedAt) ?? dateOnly(manifest.updatedAt);
  const vintage: DataVintage = {
    gamePatches: manifest.gamePatches,
    defaultPatch: manifest.defaultPatch,
    processedAt,
    liveCatalog,
    pobData,
    neverSinkFilterReference: manifest.neverSinkFilterReference,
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
