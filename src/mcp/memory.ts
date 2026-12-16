import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const MEMORY_SCHEMA_VERSION = 1 as const;
export const MAX_MEMORY_NOTES = 100;
export const MAX_MEMORY_NOTE_CHARS = 500;
export const MAX_MEMORY_FILE_BYTES = 256 * 1024; // 256 KiB hard cap
const MAX_PROFILE_FIELD_CHARS = 500;
const MAX_TAGS_PER_NOTE = 10;
const MAX_TAG_CHARS = 40;

export const PLAYER_MEMORY_CATEGORIES = [
  "goal",
  "preference",
  "gear",
  "craft",
  "farm",
  "general",
] as const;

export type PlayerMemoryCategory = (typeof PLAYER_MEMORY_CATEGORIES)[number];

const VALID_CATEGORIES = new Set<string>(PLAYER_MEMORY_CATEGORIES);

export interface PlayerMemoryProfile {
  league?: string;
  mode?: string;
  character_name?: string;
  ascendancy?: string;
  main_skill?: string;
  pob_path?: string;
  filter_path?: string;
  budget_div?: number;
  active_goal?: string;
  farming_strat?: string;
  updated_at?: string;
}

export type PlayerMemoryProfilePatch = {
  league?: string | null;
  mode?: string | null;
  character_name?: string | null;
  ascendancy?: string | null;
  main_skill?: string | null;
  pob_path?: string | null;
  filter_path?: string | null;
  budget_div?: number | string | null;
  active_goal?: string | null;
  farming_strat?: string | null;
};

const PROFILE_STRING_KEYS = [
  "league",
  "mode",
  "character_name",
  "ascendancy",
  "main_skill",
  "pob_path",
  "filter_path",
  "active_goal",
  "farming_strat",
] as const;

type ProfileStringKey = (typeof PROFILE_STRING_KEYS)[number];

export interface PlayerMemoryNote {
  id: string;
  category: PlayerMemoryCategory;
  text: string;
  tags?: string[];
  created_at: string;
  updated_at: string;
}

export interface PlayerMemoryStore {
  schemaVersion: 1;
  profile: PlayerMemoryProfile;
  notes: PlayerMemoryNote[];
}

export interface PlayerMemoryOptions {
  /** Override path to memory.json (takes precedence over EXILE_MCP_MEMORY_PATH and default). */
  memoryPath?: string;
  /** Optional clock provider for deterministic tests. */
  nowImpl?: () => Date;
}

export type PlayerMemoryAction = "get" | "set_profile" | "remember" | "forget" | "clear";
export type PlayerMemoryClearScope = "all" | "profile" | "notes";

export interface PlayerMemoryInput extends PlayerMemoryProfilePatch {
  action: PlayerMemoryAction;
  profile?: PlayerMemoryProfilePatch;
  category?: PlayerMemoryCategory;
  text?: string;
  tags?: string[];
  id?: string;
  query?: string;
  limit?: number;
  scope?: PlayerMemoryClearScope;
  clear_profile?: boolean;
  clear_notes?: boolean;
  confirm?: boolean;
}

export interface PlayerMemoryGetResult {
  action: "get";
  profile: PlayerMemoryProfile;
  notes: PlayerMemoryNote[];
  count: number;
  total_notes: number;
  path: string;
}

export interface PlayerMemorySetProfileResult {
  action: "set_profile";
  profile: PlayerMemoryProfile;
  updated_fields: string[];
  cleared_fields: string[];
  path: string;
}

export interface PlayerMemoryRememberResult {
  action: "remember";
  note: PlayerMemoryNote;
  deduplicated: boolean;
  evicted_count: number;
  count: number;
  path: string;
}

export interface PlayerMemoryForgetResult {
  action: "forget";
  removed_count: number;
  removed_ids: string[];
  count: number;
  path: string;
}

export interface PlayerMemoryClearResult {
  action: "clear";
  cleared: true;
  scope: PlayerMemoryClearScope;
  profile: PlayerMemoryProfile;
  count: number;
  path: string;
}

export type PlayerMemoryResult =
  | PlayerMemoryGetResult
  | PlayerMemorySetProfileResult
  | PlayerMemoryRememberResult
  | PlayerMemoryForgetResult
  | PlayerMemoryClearResult;

/**
 * Resolves the local JSON path for player memory.
 * Priority: `overridePath` > `EXILE_MCP_MEMORY_PATH` > `~/.exile-mcp/memory.json`.
 */
export function getPlayerMemoryPath(overridePath?: string): string {
  const explicit = overridePath?.trim();
  if (explicit) return explicit;
  const envPath = process.env.EXILE_MCP_MEMORY_PATH?.trim();
  if (envPath) return envPath;
  return join(homedir(), ".exile-mcp", "memory.json");
}

/**
 * Scrubs authentication secrets (`POESESSID`, `Bearer` tokens, credential assignments,
 * and bare 32+ hex session tokens) while intentionally preserving local build/filter file paths.
 */
export function scrubMemorySecrets(raw: string, maxLen?: number): string {
  const scrubbed = raw
    // Strip POESESSID cookie assignments (with `=` or `:`)
    .replace(/\bPOESESSID\s*[:=]\s*["']?[^\s"'`;,&]+["']?/gi, "[redacted-poesessid]")
    // Strip Bearer tokens
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "[redacted-token]")
    // Strip explicit auth/secret key-value assignments
    .replace(
      /\b(?:token|api[_-]?key|access[_-]?token|auth[_-]?token|secret|password|cookie)\s*[:=]\s*["']?[^\s"'`;,&]{6,}["']?/gi,
      "[redacted-token]",
    )
    // Strip bare 32+ hex session cookies / tokens (does not match hyphenated UUIDs)
    .replace(/\b[a-f0-9]{32,}\b/gi, "[redacted-hex-token]");

  return typeof maxLen === "number" && maxLen > 0 ? scrubbed.slice(0, maxLen) : scrubbed;
}

function createEmptyStore(): PlayerMemoryStore {
  return {
    schemaVersion: MEMORY_SCHEMA_VERSION,
    profile: {},
    notes: [],
  };
}

function normalizeTags(rawTags: unknown): string[] | undefined {
  if (!Array.isArray(rawTags)) return undefined;
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of rawTags) {
    if (typeof item !== "string") continue;
    const tag = scrubMemorySecrets(item.trim(), MAX_TAG_CHARS).trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(tag);
    if (cleaned.length >= MAX_TAGS_PER_NOTE) break;
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

function sanitizeLoadedProfile(raw: unknown): PlayerMemoryProfile {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const profile: PlayerMemoryProfile = {};
  for (const key of PROFILE_STRING_KEYS) {
    const val = obj[key];
    if (typeof val === "string") {
      const cleaned = scrubMemorySecrets(val.trim(), MAX_PROFILE_FIELD_CHARS).trim();
      if (cleaned) profile[key] = cleaned;
    }
  }
  if (typeof obj.budget_div === "number" && Number.isFinite(obj.budget_div) && obj.budget_div >= 0) {
    profile.budget_div = obj.budget_div;
  }
  if (typeof obj.updated_at === "string" && obj.updated_at.trim()) {
    profile.updated_at = obj.updated_at.trim();
  }
  return profile;
}

function sanitizeLoadedNotes(raw: unknown): PlayerMemoryNote[] {
  if (!Array.isArray(raw)) return [];
  const notes: PlayerMemoryNote[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : `mem_${randomUUID().slice(0, 8)}`;
    const category: PlayerMemoryCategory =
      typeof rec.category === "string" && VALID_CATEGORIES.has(rec.category)
        ? (rec.category as PlayerMemoryCategory)
        : "general";
    if (typeof rec.text !== "string") continue;
    const text = scrubMemorySecrets(rec.text.trim(), MAX_MEMORY_NOTE_CHARS).trim();
    if (!text) continue;
    const created_at =
      typeof rec.created_at === "string" && rec.created_at.trim()
        ? rec.created_at.trim()
        : new Date(0).toISOString();
    const updated_at =
      typeof rec.updated_at === "string" && rec.updated_at.trim() ? rec.updated_at.trim() : created_at;
    const tags = normalizeTags(rec.tags);
    notes.push({
      id,
      category,
      text,
      ...(tags ? { tags } : {}),
      created_at,
      updated_at,
    });
  }
  return enforceLruCap(notes).notes;
}

function timestampSortKey(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function findOldestNoteIndex(notes: PlayerMemoryNote[]): number {
  let oldestIdx = 0;
  let oldestUpdated = timestampSortKey(notes[0]!.updated_at);
  let oldestCreated = timestampSortKey(notes[0]!.created_at);
  for (let i = 1; i < notes.length; i++) {
    const u = timestampSortKey(notes[i]!.updated_at);
    const c = timestampSortKey(notes[i]!.created_at);
    if (u < oldestUpdated || (u === oldestUpdated && c < oldestCreated)) {
      oldestIdx = i;
      oldestUpdated = u;
      oldestCreated = c;
    }
  }
  return oldestIdx;
}

function enforceLruCap(notes: PlayerMemoryNote[], maxNotes = MAX_MEMORY_NOTES): {
  notes: PlayerMemoryNote[];
  evicted: number;
} {
  const copy = [...notes];
  let evicted = 0;
  while (copy.length > maxNotes) {
    const idx = findOldestNoteIndex(copy);
    copy.splice(idx, 1);
    evicted++;
  }
  return { notes: copy, evicted };
}

function safeUnlink(filePath: string): void {
  try {
    unlinkSync(filePath);
  } catch {
    // Best-effort cleanup of temp file.
  }
}

/**
 * Loads the local player memory store from disk.
 * Returns an empty store if the file does not exist, is corrupt, or exceeds the 256 KiB cap.
 */
export function loadPlayerMemory(opts: PlayerMemoryOptions = {}): PlayerMemoryStore {
  const file = getPlayerMemoryPath(opts.memoryPath);
  if (!existsSync(file)) return createEmptyStore();

  try {
    const stat = statSync(file);
    if (stat.size > MAX_MEMORY_FILE_BYTES) {
      return createEmptyStore();
    }
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<PlayerMemoryStore> | null;
    if (!raw || typeof raw !== "object" || raw.schemaVersion !== MEMORY_SCHEMA_VERSION) {
      return createEmptyStore();
    }
    return {
      schemaVersion: MEMORY_SCHEMA_VERSION,
      profile: sanitizeLoadedProfile(raw.profile),
      notes: sanitizeLoadedNotes(raw.notes),
    };
  } catch {
    return createEmptyStore();
  }
}

/**
 * Atomically persists the player memory store (`*.tmp.*` + `renameSync`) while enforcing
 * the 100-note LRU cap and 256 KiB file size cap.
 */
export function savePlayerMemory(store: PlayerMemoryStore, opts: PlayerMemoryOptions = {}): string {
  const file = getPlayerMemoryPath(opts.memoryPath);
  const boundedNotes = enforceLruCap(store.notes, MAX_MEMORY_NOTES).notes;
  const doc: PlayerMemoryStore = {
    schemaVersion: MEMORY_SCHEMA_VERSION,
    profile: { ...store.profile },
    notes: boundedNotes,
  };

  let serialized = `${JSON.stringify(doc, null, 2)}\n`;
  while (Buffer.byteLength(serialized, "utf8") > MAX_MEMORY_FILE_BYTES && doc.notes.length > 0) {
    const idx = findOldestNoteIndex(doc.notes);
    doc.notes.splice(idx, 1);
    serialized = `${JSON.stringify(doc, null, 2)}\n`;
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_MEMORY_FILE_BYTES) {
    throw new Error(`Player memory exceeds ${MAX_MEMORY_FILE_BYTES} byte limit`);
  }

  mkdirSync(dirname(file), { recursive: true });
  const tmpPath = `${file}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    writeFileSync(tmpPath, serialized, "utf8");
    renameSync(tmpPath, file);
  } catch (err) {
    safeUnlink(tmpPath);
    throw err;
  }
  return file;
}

function assertValidCategory(category: unknown): PlayerMemoryCategory {
  if (typeof category !== "string" || !VALID_CATEGORIES.has(category)) {
    throw new Error(
      `Invalid memory category "${String(category)}" (expected one of: ${PLAYER_MEMORY_CATEGORIES.join(", ")})`,
    );
  }
  return category as PlayerMemoryCategory;
}

function extractProfilePatch(input: PlayerMemoryInput): PlayerMemoryProfilePatch {
  if (input.profile && typeof input.profile === "object" && !Array.isArray(input.profile)) {
    return input.profile;
  }
  const patch: PlayerMemoryProfilePatch = {};
  for (const key of PROFILE_STRING_KEYS) {
    if (key in input) {
      patch[key] = input[key];
    }
  }
  if ("budget_div" in input) {
    patch.budget_div = input.budget_div;
  }
  return patch;
}

function matchesNoteQuery(note: PlayerMemoryNote, normalizedQuery: string): boolean {
  if (note.text.toLowerCase().includes(normalizedQuery)) return true;
  if (note.category.toLowerCase().includes(normalizedQuery)) return true;
  if (note.tags?.some((tag) => tag.toLowerCase().includes(normalizedQuery))) return true;
  return false;
}

/**
 * Handles all `poe2_memory` tool actions against the local player memory JSON store.
 */
export function handlePlayerMemory(
  input: PlayerMemoryInput,
  opts: PlayerMemoryOptions = {},
): PlayerMemoryResult {
  const file = getPlayerMemoryPath(opts.memoryPath);
  const nowIso = (opts.nowImpl ? opts.nowImpl() : new Date()).toISOString();

  switch (input.action) {
    case "get": {
      const store = loadPlayerMemory(opts);
      const categoryFilter = input.category !== undefined ? assertValidCategory(input.category) : undefined;
      const queryFilter = typeof input.query === "string" ? input.query.trim().toLowerCase() : "";

      let notes = store.notes;
      if (categoryFilter) {
        notes = notes.filter((n) => n.category === categoryFilter);
      }
      if (queryFilter) {
        notes = notes.filter((n) => matchesNoteQuery(n, queryFilter));
      }
      if (typeof input.limit === "number" && Number.isFinite(input.limit) && input.limit > 0) {
        notes = notes.slice(0, Math.trunc(input.limit));
      }

      return {
        action: "get",
        profile: store.profile,
        notes,
        count: notes.length,
        total_notes: store.notes.length,
        path: file,
      };
    }

    case "set_profile": {
      const patch = extractProfilePatch(input);
      const patchKeys = Object.keys(patch);
      if (patchKeys.length === 0) {
        throw new Error("set_profile requires at least one profile field to update or clear");
      }

      const store = loadPlayerMemory(opts);
      const nextProfile: PlayerMemoryProfile = { ...store.profile };
      const updated_fields: string[] = [];
      const cleared_fields: string[] = [];

      for (const key of PROFILE_STRING_KEYS) {
        if (!(key in patch)) continue;
        const rawVal = patch[key as ProfileStringKey];
        if (rawVal === undefined) continue;
        if (rawVal === null || (typeof rawVal === "string" && rawVal.trim() === "")) {
          delete nextProfile[key];
          cleared_fields.push(key);
          continue;
        }
        if (typeof rawVal !== "string") {
          throw new Error(`Invalid profile field "${key}": expected string, null, or ""`);
        }
        const cleaned = scrubMemorySecrets(rawVal.trim(), MAX_PROFILE_FIELD_CHARS).trim();
        if (!cleaned) {
          delete nextProfile[key];
          cleared_fields.push(key);
        } else {
          nextProfile[key] = cleaned;
          updated_fields.push(key);
        }
      }

      if ("budget_div" in patch && patch.budget_div !== undefined) {
        const rawBudget = patch.budget_div;
        if (rawBudget === null || (typeof rawBudget === "string" && rawBudget.trim() === "")) {
          delete nextProfile.budget_div;
          cleared_fields.push("budget_div");
        } else {
          const parsed = typeof rawBudget === "number" ? rawBudget : Number(rawBudget);
          if (!Number.isFinite(parsed) || parsed < 0) {
            throw new Error("Invalid budget_div: must be a non-negative finite number, null, or empty string");
          }
          nextProfile.budget_div = Math.round(parsed * 100) / 100;
          updated_fields.push("budget_div");
        }
      }

      if (updated_fields.length === 0 && cleared_fields.length === 0) {
        throw new Error("set_profile requires at least one valid profile field");
      }

      nextProfile.updated_at = nowIso;
      store.profile = nextProfile;
      savePlayerMemory(store, opts);

      return {
        action: "set_profile",
        profile: store.profile,
        updated_fields,
        cleared_fields,
        path: file,
      };
    }

    case "remember": {
      if (typeof input.text !== "string") {
        throw new Error("remember requires a non-empty text string");
      }
      const scrubbedText = scrubMemorySecrets(input.text.trim(), MAX_MEMORY_NOTE_CHARS).trim();
      if (!scrubbedText) {
        throw new Error("remember requires a non-empty text string");
      }
      const hasExplicitCategory = input.category !== undefined;
      const category: PlayerMemoryCategory = hasExplicitCategory ? assertValidCategory(input.category) : "general";
      const normalizedTags = input.tags !== undefined ? normalizeTags(input.tags) : undefined;

      const store = loadPlayerMemory(opts);
      const matchKey = scrubbedText.toLowerCase();
      const existingIdx = store.notes.findIndex((n) => n.text.trim().toLowerCase() === matchKey);

      let note: PlayerMemoryNote;
      let deduplicated = false;
      let evicted_count = 0;

      if (existingIdx >= 0) {
        const existing = store.notes[existingIdx]!;
        const updatedTags = input.tags !== undefined ? normalizedTags : existing.tags;
        note = {
          id: existing.id,
          category: hasExplicitCategory ? category : existing.category,
          text: scrubbedText,
          ...(updatedTags ? { tags: updatedTags } : {}),
          created_at: existing.created_at,
          updated_at: nowIso,
        };
        store.notes[existingIdx] = note;
        deduplicated = true;
      } else {
        note = {
          id: `mem_${randomUUID().slice(0, 8)}`,
          category,
          text: scrubbedText,
          ...(normalizedTags ? { tags: normalizedTags } : {}),
          created_at: nowIso,
          updated_at: nowIso,
        };
        store.notes.push(note);
        const capped = enforceLruCap(store.notes, MAX_MEMORY_NOTES);
        store.notes = capped.notes;
        evicted_count = capped.evicted;
      }

      savePlayerMemory(store, opts);

      return {
        action: "remember",
        note,
        deduplicated,
        evicted_count,
        count: store.notes.length,
        path: file,
      };
    }

    case "forget": {
      const targetId = typeof input.id === "string" ? input.id.trim() : "";
      const targetQuery = typeof input.query === "string" ? input.query.trim().toLowerCase() : "";
      if (!targetId && !targetQuery) {
        throw new Error("forget requires id or query");
      }

      const store = loadPlayerMemory(opts);
      const removed_ids: string[] = [];
      const kept: PlayerMemoryNote[] = [];

      for (const note of store.notes) {
        const idMatch = targetId !== "" && note.id === targetId;
        const queryMatch = targetQuery !== "" && matchesNoteQuery(note, targetQuery);
        if (idMatch || queryMatch) {
          removed_ids.push(note.id);
        } else {
          kept.push(note);
        }
      }

      if (removed_ids.length > 0) {
        store.notes = kept;
        savePlayerMemory(store, opts);
      }

      return {
        action: "forget",
        removed_count: removed_ids.length,
        removed_ids,
        count: store.notes.length,
        path: file,
      };
    }

    case "clear": {
      if (input.confirm !== true) {
        throw new Error("Refusing to clear player memory without confirm: true");
      }

      let scope: PlayerMemoryClearScope = input.scope ?? "all";
      if (!input.scope && (input.clear_profile !== undefined || input.clear_notes !== undefined)) {
        const clearP = Boolean(input.clear_profile);
        const clearN = Boolean(input.clear_notes);
        if (clearP && !clearN) scope = "profile";
        else if (!clearP && clearN) scope = "notes";
        else scope = "all";
      }
      if (scope !== "all" && scope !== "profile" && scope !== "notes") {
        throw new Error(`Invalid clear scope "${String(scope)}" (expected "all" | "profile" | "notes")`);
      }

      const store = loadPlayerMemory(opts);
      if (scope === "all" || scope === "profile") {
        store.profile = {};
      }
      if (scope === "all" || scope === "notes") {
        store.notes = [];
      }
      savePlayerMemory(store, opts);

      return {
        action: "clear",
        cleared: true,
        scope,
        profile: store.profile,
        count: store.notes.length,
        path: file,
      };
    }

    default:
      throw new Error(
        `Invalid memory action "${String((input as { action?: unknown }).action)}" (expected "get" | "set_profile" | "remember" | "forget" | "clear")`,
      );
  }
}
