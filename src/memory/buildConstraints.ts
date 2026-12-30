import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { withAdvisoryLockSync, writeFileAtomicSync } from "../fs/atomicWrite.js";

export const BUILD_CONSTRAINTS_SCHEMA_VERSION = 1 as const;
export const BUILD_CONSTRAINTS_FILENAME = "build-constraints.json";
export const DEFAULT_CONSTRAINTS_CHARACTER = "default";
export const MAX_BUILD_CONSTRAINTS_FILE_BYTES = 64 * 1024; // 64 KiB hard cap

const MAX_LIST_ITEMS = 30;
const MAX_LIST_ITEM_CHARS = 120;
const MAX_NOTES_ITEMS = 10;
const MAX_NOTE_CHARS = 200;
const MAX_CHARACTER_NAME_CHARS = 64;

const ES_BANNED_BASE_KEYS = new Set([
  "es",
  "armour_es",
  "evasion_es",
  "energy_shield",
  "armour_evasion_es",
]);

const NON_ARMOUR_CATEGORY_PREFIXES = [
  "weapon",
  "accessory",
  "jewel",
  "currency",
  "map",
  "flask",
  "charm",
  "gem",
  "tablet",
  "sanctum",
  "card",
  "logbook",
];

export const BuildConstraintsZodSchema = z.looseObject({
  locked_gems: z
    .array(z.string().describe("Gem name"))
    .optional()
    .describe("Gems that must stay socketed"),
  locked_slots: z
    .array(z.string().describe("Equipment slot"))
    .optional()
    .describe("Gear slots locked from swaps"),
  min_rarity_pct: z
    .number()
    .finite()
    .min(0)
    .optional()
    .describe("Minimum IIR% floor"),
  banned_base_types: z
    .array(z.string().describe("Base type"))
    .optional()
    .describe("Excluded base types"),
  min_armour: z
    .number()
    .finite()
    .min(0)
    .optional()
    .describe("Minimum Armour floor"),
  min_life: z
    .number()
    .finite()
    .min(0)
    .optional()
    .describe("Minimum Life floor"),
  min_ele_overcap_pct: z
    .number()
    .finite()
    .min(0)
    .optional()
    .describe("Min ele res overcap%"),
  never_divine: z
    .array(z.string().describe("Item or slot"))
    .optional()
    .describe("Items excluded from divine orb rolls"),
  notes: z
    .array(z.string().describe("Constraint note"))
    .optional()
    .describe("Constraint notes"),
});

const STRING_LIST_SCHEMA = z.array(z.string());
const NON_NEGATIVE_FINITE_NUMBER_SCHEMA = z.number().finite().min(0);

export interface BuildConstraints {
  locked_gems?: string[];
  locked_slots?: string[];
  min_rarity_pct?: number;
  banned_base_types?: string[];
  min_armour?: number;
  min_life?: number;
  min_ele_overcap_pct?: number;
  never_divine?: string[];
  notes?: string[];
}

export interface StoredBuildConstraints extends BuildConstraints {
  updated_at?: string;
}

export interface BuildConstraintsStore {
  schemaVersion: 1;
  characters: Record<string, StoredBuildConstraints>;
}

export interface BuildConstraintsOptions {
  /** Override path to memory.json; build-constraints.json is stored in the same directory. */
  memoryPath?: string;
  /** Optional clock provider for deterministic tests. */
  nowImpl?: () => Date;
}

export interface SaveBuildConstraintsResult {
  character: string;
  constraints: BuildConstraints;
  path: string;
}

export interface ClearBuildConstraintsResult {
  character: string;
  cleared: boolean;
  path: string;
}

export interface ApplyConstraintsToTradeResult<T extends Record<string, unknown>> {
  params: T;
  applied_constraints: string[];
}

function scrubSecrets(raw: string, maxLen?: number): string {
  const scrubbed = raw
    .replace(/\bPOESESSID\s*[:=]\s*["']?[^\s"'`;,&]+["']?/gi, "[redacted-poesessid]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "[redacted-token]")
    .replace(
      /\b(?:token|api[_-]?key|access[_-]?token|auth[_-]?token|secret|password|cookie)\s*[:=]\s*["']?[^\s"'`;,&]{6,}["']?/gi,
      "[redacted-token]",
    )
    .replace(/\b[a-f0-9]{32,}\b/gi, "[redacted-hex-token]");

  return typeof maxLen === "number" && maxLen > 0 ? scrubbed.slice(0, maxLen) : scrubbed;
}

function stripBom(raw: string): string {
  return raw.replace(/^\uFEFF/, "");
}

function resolveMemoryFilePath(memoryPathOverride?: string): string {
  const explicit = memoryPathOverride?.trim();
  if (explicit) return explicit;
  const envPath = process.env.EXILE_MCP_MEMORY_PATH?.trim();
  if (envPath) return envPath;
  return join(homedir(), ".exile-mcp", "memory.json");
}

/**
 * Resolves the local JSON path for build constraints inside the same directory
 * that `poe2_memory` uses for `memory.json`.
 */
export function getBuildConstraintsPath(memoryPathOverride?: string): string {
  return join(dirname(resolveMemoryFilePath(memoryPathOverride)), BUILD_CONSTRAINTS_FILENAME);
}

function sanitizeCharacterKey(raw?: string): string {
  if (!raw || typeof raw !== "string") return "";
  return scrubSecrets(raw.trim(), MAX_CHARACTER_NAME_CHARS).trim();
}

function readActiveCharacterFromMemory(opts: BuildConstraintsOptions = {}): string {
  const memoryFile = resolveMemoryFilePath(opts.memoryPath);
  if (!existsSync(memoryFile)) return DEFAULT_CONSTRAINTS_CHARACTER;
  try {
    const stat = statSync(memoryFile);
    if (stat.size > 256 * 1024) return DEFAULT_CONSTRAINTS_CHARACTER;
    const parsed = JSON.parse(stripBom(readFileSync(memoryFile, "utf8"))) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, unknown>;
      const active = sanitizeCharacterKey(typeof rec.active_character === "string" ? rec.active_character : undefined);
      if (active) return active;
    }
  } catch {
    // Fall back to default character key.
  }
  return DEFAULT_CONSTRAINTS_CHARACTER;
}

function resolveCharacterKey(characterOrDefault?: string, opts: BuildConstraintsOptions = {}): string {
  const explicit = sanitizeCharacterKey(characterOrDefault);
  if (explicit) return explicit;
  return readActiveCharacterFromMemory(opts);
}

function findCharacterKey(
  characters: Record<string, StoredBuildConstraints>,
  target: string,
): string | undefined {
  if (Object.prototype.hasOwnProperty.call(characters, target)) return target;
  const lower = target.toLowerCase();
  for (const key of Object.keys(characters)) {
    if (key.toLowerCase() === lower) return key;
  }
  return undefined;
}

function sanitizeStringList(items: string[], maxItems: number, maxChars: number): string[] | undefined {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const cleaned = scrubSecrets(item.trim(), maxChars).trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out.length > 0 ? out : undefined;
}

function validateStringList(
  value: unknown,
  fieldName: string,
  maxItems: number,
  maxChars: number,
): string[] | undefined {
  if (value === undefined) return undefined;
  const parsed = STRING_LIST_SCHEMA.safeParse(value);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    if (firstIssue && firstIssue.path.length > 0) {
      throw new Error(`Invalid ${fieldName}: all entries must be strings`);
    }
    throw new Error(`Invalid ${fieldName}: expected an array of strings`);
  }
  return sanitizeStringList(parsed.data, maxItems, maxChars);
}

function roundTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function validateNonNegativeNumber(value: unknown, fieldName: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = NON_NEGATIVE_FINITE_NUMBER_SCHEMA.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Invalid ${fieldName}: expected a non-negative finite number`);
  }
  return roundTwoDecimals(parsed.data);
}

const STRING_LIST_FIELD_NAMES = new Set([
  "locked_gems",
  "locked_slots",
  "banned_base_types",
  "never_divine",
  "notes",
]);

/**
 * Validates and sanitizes a `BuildConstraints` object using the shared Zod v4 schema.
 * Strips empty strings, deduplicates list entries case-insensitively,
 * scrubs secrets, and rejects invalid types or negative/non-finite numbers.
 */
export function validateBuildConstraints(raw: unknown): BuildConstraints {
  const parsed = BuildConstraintsZodSchema.safeParse(raw);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    if (!firstIssue || firstIssue.path.length === 0) {
      throw new Error("Invalid build constraints: expected a JSON object");
    }
    const fieldName = String(firstIssue.path[0]);
    if (STRING_LIST_FIELD_NAMES.has(fieldName)) {
      if (firstIssue.path.length > 1) {
        throw new Error(`Invalid ${fieldName}: all entries must be strings`);
      }
      throw new Error(`Invalid ${fieldName}: expected an array of strings`);
    }
    throw new Error(`Invalid ${fieldName}: expected a non-negative finite number`);
  }

  const data = parsed.data;
  const out: BuildConstraints = {};

  const locked_gems = validateStringList(data.locked_gems, "locked_gems", MAX_LIST_ITEMS, MAX_LIST_ITEM_CHARS);
  if (locked_gems) out.locked_gems = locked_gems;

  const locked_slots = validateStringList(data.locked_slots, "locked_slots", MAX_LIST_ITEMS, MAX_LIST_ITEM_CHARS);
  if (locked_slots) out.locked_slots = locked_slots;

  const min_rarity_pct = validateNonNegativeNumber(data.min_rarity_pct, "min_rarity_pct");
  if (min_rarity_pct !== undefined) out.min_rarity_pct = min_rarity_pct;

  const banned_base_types = validateStringList(
    data.banned_base_types,
    "banned_base_types",
    MAX_LIST_ITEMS,
    MAX_LIST_ITEM_CHARS,
  );
  if (banned_base_types) out.banned_base_types = banned_base_types;

  const min_armour = validateNonNegativeNumber(data.min_armour, "min_armour");
  if (min_armour !== undefined) out.min_armour = min_armour;

  const min_life = validateNonNegativeNumber(data.min_life, "min_life");
  if (min_life !== undefined) out.min_life = min_life;

  const min_ele_overcap_pct = validateNonNegativeNumber(data.min_ele_overcap_pct, "min_ele_overcap_pct");
  if (min_ele_overcap_pct !== undefined) out.min_ele_overcap_pct = min_ele_overcap_pct;

  const never_divine = validateStringList(data.never_divine, "never_divine", MAX_LIST_ITEMS, MAX_LIST_ITEM_CHARS);
  if (never_divine) out.never_divine = never_divine;

  const notes = validateStringList(data.notes, "notes", MAX_NOTES_ITEMS, MAX_NOTE_CHARS);
  if (notes) out.notes = notes;

  return out;
}

function stripUpdatedAt(stored: StoredBuildConstraints): BuildConstraints {
  const { updated_at: _unused, ...rest } = stored;
  return rest;
}

export function hasActiveBuildConstraints(
  constraints: BuildConstraints | null | undefined,
): constraints is BuildConstraints {
  if (!constraints || typeof constraints !== "object") return false;
  return Object.keys(constraints).length > 0;
}

function createEmptyStore(): BuildConstraintsStore {
  return {
    schemaVersion: BUILD_CONSTRAINTS_SCHEMA_VERSION,
    characters: {},
  };
}

function loadStore(opts: BuildConstraintsOptions = {}): BuildConstraintsStore {
  const file = getBuildConstraintsPath(opts.memoryPath);
  if (!existsSync(file)) return createEmptyStore();
  try {
    const stat = statSync(file);
    if (stat.size > MAX_BUILD_CONSTRAINTS_FILE_BYTES) {
      return createEmptyStore();
    }
    const parsed = JSON.parse(stripBom(readFileSync(file, "utf8"))) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return createEmptyStore();
    }
    const obj = parsed as Record<string, unknown>;
    if (obj.schemaVersion !== BUILD_CONSTRAINTS_SCHEMA_VERSION) {
      return createEmptyStore();
    }
    if (!obj.characters || typeof obj.characters !== "object" || Array.isArray(obj.characters)) {
      return createEmptyStore();
    }
    const characters: Record<string, StoredBuildConstraints> = {};
    for (const [rawKey, rawEntry] of Object.entries(obj.characters as Record<string, unknown>)) {
      const cleanKey = sanitizeCharacterKey(rawKey);
      if (!cleanKey) continue;
      try {
        const validated = validateBuildConstraints(rawEntry);
        if (!hasActiveBuildConstraints(validated)) continue;
        const rec = rawEntry as Record<string, unknown>;
        const updated_at =
          typeof rec.updated_at === "string" && rec.updated_at.trim()
            ? scrubSecrets(rec.updated_at.trim(), 64).trim()
            : undefined;
        characters[cleanKey] = {
          ...validated,
          ...(updated_at ? { updated_at } : {}),
        };
      } catch {
        // Skip corrupt per-character entries rather than failing the whole store.
      }
    }
    return {
      schemaVersion: BUILD_CONSTRAINTS_SCHEMA_VERSION,
      characters,
    };
  } catch {
    return createEmptyStore();
  }
}

function writeStoreAtomic(store: BuildConstraintsStore, opts: BuildConstraintsOptions = {}): string {
  const file = getBuildConstraintsPath(opts.memoryPath);
  const serialized = `${JSON.stringify(store, null, 2)}\n`;
  if (Buffer.byteLength(serialized, "utf8") > MAX_BUILD_CONSTRAINTS_FILE_BYTES) {
    throw new Error(`Build constraints exceed ${MAX_BUILD_CONSTRAINTS_FILE_BYTES} byte limit`);
  }
  writeFileAtomicSync(file, serialized);
  return file;
}

/**
 * Loads active `BuildConstraints` for `characterOrDefault` (or the active character in `memory.json`).
 * Returns `null` when no constraints are stored for that character.
 */
export function loadBuildConstraints(
  characterOrDefault?: string,
  opts: BuildConstraintsOptions = {},
): BuildConstraints | null {
  const store = loadStore(opts);
  const target = resolveCharacterKey(characterOrDefault, opts);
  const matched = findCharacterKey(store.characters, target);
  if (!matched) return null;
  const entry = stripUpdatedAt(store.characters[matched]!);
  return hasActiveBuildConstraints(entry) ? entry : null;
}

function getBuildConstraintsLockPath(opts: BuildConstraintsOptions = {}): string {
  return `${getBuildConstraintsPath(opts.memoryPath)}.lock`;
}

/**
 * Validates and atomically persists `BuildConstraints` for `characterOrDefault`
 * (or the active character in `memory.json`) under an advisory lock.
 * Passing an empty object clears the character's stored constraints entry.
 */
export function saveBuildConstraints(
  constraints: BuildConstraints,
  characterOrDefault?: string,
  opts: BuildConstraintsOptions = {},
): SaveBuildConstraintsResult {
  const validated = validateBuildConstraints(constraints);
  const lockPath = getBuildConstraintsLockPath(opts);
  const nowImpl = opts.nowImpl ? () => opts.nowImpl!().getTime() : Date.now;
  return withAdvisoryLockSync(
    lockPath,
    () => {
      const store = loadStore(opts);
      const target = resolveCharacterKey(characterOrDefault, opts);
      const existingKey = findCharacterKey(store.characters, target);
      const character = existingKey ?? target;

      if (!hasActiveBuildConstraints(validated)) {
        if (existingKey) {
          delete store.characters[existingKey];
        }
      } else {
        const updated_at = (opts.nowImpl ? opts.nowImpl() : new Date()).toISOString();
        store.characters[character] = {
          ...validated,
          updated_at,
        };
      }

      const path = writeStoreAtomic(store, opts);
      return {
        character,
        constraints: validated,
        path,
      };
    },
    { nowImpl },
  );
}

/**
 * Removes saved `BuildConstraints` for `characterOrDefault`
 * (or the active character in `memory.json`) under an advisory lock.
 */
export function clearBuildConstraints(
  characterOrDefault?: string,
  opts: BuildConstraintsOptions = {},
): ClearBuildConstraintsResult {
  const lockPath = getBuildConstraintsLockPath(opts);
  const nowImpl = opts.nowImpl ? () => opts.nowImpl!().getTime() : Date.now;
  return withAdvisoryLockSync(
    lockPath,
    () => {
      const store = loadStore(opts);
      const target = resolveCharacterKey(characterOrDefault, opts);
      const existingKey = findCharacterKey(store.characters, target);
      let cleared = false;
      if (existingKey) {
        delete store.characters[existingKey];
        cleared = true;
        writeStoreAtomic(store, opts);
      }
      return {
        character: existingKey ?? target,
        cleared,
        path: getBuildConstraintsPath(opts.memoryPath),
      };
    },
    { nowImpl },
  );
}

/**
 * Merges two `BuildConstraints` objects, deduplicating list entries and letting `patch`
 * override scalar thresholds.
 */
export function mergeBuildConstraints(
  base: BuildConstraints | null | undefined,
  patch: BuildConstraints,
): BuildConstraints {
  const validPatch = validateBuildConstraints(patch);
  if (!base) return validPatch;
  const merged: Record<string, unknown> = { ...base };
  for (const [key, val] of Object.entries(validPatch)) {
    if (val !== undefined) {
      merged[key] = val;
    }
  }
  return validateBuildConstraints(merged);
}

function normalizeBaseTypeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s/-]+/g, "_")
    .replace(/_+/g, "_");
}

function findBannedEsEntries(bannedBaseTypes?: string[]): string[] {
  if (!bannedBaseTypes || bannedBaseTypes.length === 0) return [];
  const matched: string[] = [];
  for (const entry of bannedBaseTypes) {
    if (ES_BANNED_BASE_KEYS.has(normalizeBaseTypeKey(entry))) {
      matched.push(entry);
    }
  }
  return matched;
}

function hasExplicitMaxEs(params: Record<string, unknown>): boolean {
  if (params.max_es !== undefined && params.max_es !== null) return true;
  const filters = params.filters;
  if (filters && typeof filters === "object" && !Array.isArray(filters)) {
    const eq = (filters as Record<string, unknown>).equipment_filters;
    if (eq && typeof eq === "object" && !Array.isArray(eq)) {
      const inner = (eq as Record<string, unknown>).filters;
      if (inner && typeof inner === "object" && !Array.isArray(inner)) {
        const es = (inner as Record<string, unknown>).es;
        if (es && typeof es === "object" && !Array.isArray(es)) {
          const max = (es as Record<string, unknown>).max;
          if (max !== undefined && max !== null) return true;
        }
      }
    }
  }
  return false;
}

function hasPositiveMinEs(params: Record<string, unknown>): boolean {
  if (typeof params.min_es === "number" && Number.isFinite(params.min_es) && params.min_es > 0) {
    return true;
  }
  const filters = params.filters;
  if (filters && typeof filters === "object" && !Array.isArray(filters)) {
    const eq = (filters as Record<string, unknown>).equipment_filters;
    if (eq && typeof eq === "object" && !Array.isArray(eq)) {
      const inner = (eq as Record<string, unknown>).filters;
      if (inner && typeof inner === "object" && !Array.isArray(inner)) {
        const es = (inner as Record<string, unknown>).es;
        if (es && typeof es === "object" && !Array.isArray(es)) {
          const min = (es as Record<string, unknown>).min;
          if (typeof min === "number" && Number.isFinite(min) && min > 0) return true;
        }
      }
    }
  }
  return false;
}

function isNonArmourCategory(category: unknown): boolean {
  if (typeof category !== "string") return false;
  const lower = category.trim().toLowerCase();
  if (!lower) return false;
  return NON_ARMOUR_CATEGORY_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(`${prefix}.`));
}

/**
 * Automatically enforces active `BuildConstraints` on Trade2 search/URL params without
 * mutating the caller's object.
 *
 * - Injects `max_es: 0` when `"es"`, `"armour_es"`, or `"evasion_es"` (or normalized
 *   equivalents) is in `banned_base_types`, unless the caller explicitly set `max_es`,
 *   set a positive `min_es`, or targeted a non-armour category.
 */
export function applyConstraintsToTradeParams<T extends Record<string, unknown>>(
  params: T,
  constraints: BuildConstraints | null | undefined,
): ApplyConstraintsToTradeResult<T> {
  if (!hasActiveBuildConstraints(constraints)) {
    return { params: { ...params }, applied_constraints: [] };
  }

  const next: Record<string, unknown> = { ...params };
  const applied_constraints: string[] = [];

  const bannedEs = findBannedEsEntries(constraints.banned_base_types);
  if (
    bannedEs.length > 0 &&
    !hasExplicitMaxEs(next) &&
    !hasPositiveMinEs(next) &&
    !isNonArmourCategory(next.category)
  ) {
    next.max_es = 0;
    applied_constraints.push(`max_es=0 (banned_base_types: ${bannedEs.join(", ")})`);
  }

  return {
    params: next as T,
    applied_constraints,
  };
}
