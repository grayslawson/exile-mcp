import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { withAdvisoryLockSync, writeFileAtomicSync } from "../fs/atomicWrite.js";
import {
  clearBuildConstraints,
  getBuildConstraintsPath,
  loadBuildConstraints,
  mergeBuildConstraints,
  saveBuildConstraints,
  validateBuildConstraints,
  type BuildConstraints,
} from "../memory/buildConstraints.js";

export const MEMORY_SCHEMA_VERSION = 2 as const;
export const DEFAULT_CHARACTER_KEY = "default";
export const MAX_MEMORY_NOTES = 100;
export const MAX_MEMORY_NOTE_CHARS = 500;
export const MAX_MEMORY_CRAFTS = 30;
export const MAX_MEMORY_UPGRADES = 50;
export const MAX_MEMORY_FILE_BYTES = 256 * 1024; // 256 KiB hard cap

const MAX_PROFILE_FIELD_CHARS = 500;
const MAX_CHARACTER_NAME_CHARS = 64;
const MAX_TAGS_PER_NOTE = 10;
const MAX_TAG_CHARS = 40;
const MAX_TARGET_MODS_PER_CRAFT = 12;
const MAX_MOD_TEXT_CHARS = 120;
const MAX_CRAFT_BASE_CHARS = 120;
const MAX_CRAFT_NOTES_CHARS = 500;
const MAX_UPGRADE_SLOT_CHARS = 60;
const MAX_UPGRADE_SUMMARY_CHARS = 300;
const MAX_CONTEXT_CHARS = 1000;
const MAX_CONTEXT_CRAFTS = 4;
const MAX_CONTEXT_UPGRADES = 4;
const MAX_CONTEXT_NOTES = 5;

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

export const PLAYER_MEMORY_NOTE_STATUSES = ["active", "completed", "archived"] as const;
export type PlayerMemoryNoteStatus = (typeof PLAYER_MEMORY_NOTE_STATUSES)[number];
const VALID_NOTE_STATUSES = new Set<string>(PLAYER_MEMORY_NOTE_STATUSES);

export const PLAYER_CRAFT_STATUSES = ["active", "completed", "abandoned", "archived"] as const;
export type PlayerCraftStatus = (typeof PLAYER_CRAFT_STATUSES)[number];
const VALID_CRAFT_STATUSES = new Set<string>(PLAYER_CRAFT_STATUSES);

export const PLAYER_MEMORY_PROVENANCES = [
  "user_stated",
  "client_log",
  "pob_sync",
  "overlay_equip",
] as const;
export type PlayerMemoryProvenance = (typeof PLAYER_MEMORY_PROVENANCES)[number];
const VALID_PROVENANCES = new Set<string>(PLAYER_MEMORY_PROVENANCES);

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
  league?: string;
  character?: string;
  status?: PlayerMemoryNoteStatus;
  provenance?: PlayerMemoryProvenance;
  created_at: string;
  updated_at: string;
}

export interface PlayerCraftRecord {
  id: string;
  base: string;
  ilvl?: number;
  target_mods: string[];
  spent_div: number;
  bailout_div?: number;
  status: PlayerCraftStatus;
  notes?: string;
  character?: string;
  league?: string;
  updated_at: string;
}

export interface PlayerUpgradeRecord {
  id: string;
  slot: string;
  item_summary: string;
  price_div?: number;
  dps_delta_pct?: number;
  ehp_delta_pct?: number;
  character?: string;
  league?: string;
  provenance: PlayerMemoryProvenance;
  recorded_at: string;
}

export interface PlayerCharacterSummary {
  name: string;
  active: boolean;
  league?: string;
  mode?: string;
  ascendancy?: string;
  main_skill?: string;
  budget_div?: number;
  active_goal?: string;
  updated_at?: string;
}

export interface PlayerMemoryStore {
  schemaVersion: 2;
  active_character: string;
  characters: Record<string, PlayerMemoryProfile>;
  /** Always synced with `characters[active_character]` for backward compatibility. */
  profile: PlayerMemoryProfile;
  notes: PlayerMemoryNote[];
  crafts: PlayerCraftRecord[];
  upgrades: PlayerUpgradeRecord[];
}

export interface PlayerMemoryExportSnapshot {
  schemaVersion: 2;
  exported_at: string;
  active_character: string;
  characters: Record<string, PlayerMemoryProfile>;
  notes: PlayerMemoryNote[];
  crafts: PlayerCraftRecord[];
  upgrades: PlayerUpgradeRecord[];
}

export interface PlayerMemoryOptions {
  /** Override path to memory.json (takes precedence over EXILE_MCP_MEMORY_PATH and default). */
  memoryPath?: string;
  /** Optional clock provider for deterministic tests. */
  nowImpl?: () => Date;
}

export type PlayerMemoryAction =
  | "get"
  | "set_profile"
  | "remember"
  | "forget"
  | "clear"
  | "switch_character"
  | "list_characters"
  | "record_craft"
  | "record_upgrade"
  | "export"
  | "import"
  | "set_constraints"
  | "get_constraints"
  | "clear_constraints";

export type PlayerMemoryClearScope = "all" | "profile" | "notes";

export interface PlayerMemoryInput extends PlayerMemoryProfilePatch {
  action: PlayerMemoryAction;
  profile?: PlayerMemoryProfilePatch;
  character?: string;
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
  /** Note/craft lifecycle status. */
  status?: PlayerMemoryNoteStatus | PlayerCraftStatus;
  /** Provenance source tag for notes and upgrades. */
  provenance?: PlayerMemoryProvenance;
  /** Include archived/completed/abandoned entries on `get`. */
  include_archived?: boolean;
  /** Craft ledger fields (`record_craft`). */
  base?: string;
  ilvl?: number;
  target_mods?: string[];
  spent_div?: number;
  add_spent_div?: number;
  bailout_div?: number | null;
  notes?: string | string[];
  /** Upgrade ledger fields (`record_upgrade`). */
  slot?: string;
  item_summary?: string;
  price_div?: number;
  dps_delta_pct?: number;
  ehp_delta_pct?: number;
  /** Export/import options. */
  strip_paths?: boolean;
  snapshot?: PlayerMemoryExportSnapshot | Record<string, unknown> | string;
  /** Build constraint fields (`set_constraints`). */
  constraints?: BuildConstraints | Record<string, unknown>;
  merge?: boolean;
  locked_gems?: string[];
  locked_slots?: string[];
  min_rarity_pct?: number;
  banned_base_types?: string[];
  min_armour?: number;
  min_life?: number;
  min_ele_overcap_pct?: number;
  never_divine?: string[];
}

export interface PlayerMemoryGetResult {
  action: "get";
  active_character: string;
  profile: PlayerMemoryProfile;
  notes: PlayerMemoryNote[];
  crafts: PlayerCraftRecord[];
  upgrades: PlayerUpgradeRecord[];
  count: number;
  total_notes: number;
  total_crafts: number;
  total_upgrades: number;
  archived_notes_count: number;
  archived_crafts_count: number;
  build_constraints?: BuildConstraints;
  path: string;
}

export interface PlayerMemorySetConstraintsResult {
  action: "set_constraints";
  character: string;
  active_character: string;
  constraints: BuildConstraints;
  path: string;
}

export interface PlayerMemoryGetConstraintsResult {
  action: "get_constraints";
  character: string;
  active_character: string;
  has_constraints: boolean;
  constraints: BuildConstraints;
  path: string;
}

export interface PlayerMemoryClearConstraintsResult {
  action: "clear_constraints";
  character: string;
  active_character: string;
  cleared: boolean;
  path: string;
}

export interface PlayerMemorySetProfileResult {
  action: "set_profile";
  active_character: string;
  character: string;
  profile: PlayerMemoryProfile;
  updated_fields: string[];
  cleared_fields: string[];
  archived_previous_league_count: number;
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

export interface PlayerMemorySwitchCharacterResult {
  action: "switch_character";
  active_character: string;
  previous_character: string;
  created: boolean;
  profile: PlayerMemoryProfile;
  character_count: number;
  path: string;
}

export interface PlayerMemoryListCharactersResult {
  action: "list_characters";
  active_character: string;
  characters: PlayerCharacterSummary[];
  count: number;
  path: string;
}

export interface PlayerMemoryRecordCraftResult {
  action: "record_craft";
  craft: PlayerCraftRecord;
  created: boolean;
  evicted_count: number;
  count: number;
  path: string;
}

export interface PlayerMemoryRecordUpgradeResult {
  action: "record_upgrade";
  upgrade: PlayerUpgradeRecord;
  evicted_count: number;
  count: number;
  path: string;
}

export interface PlayerMemoryExportResult {
  action: "export";
  snapshot: PlayerMemoryExportSnapshot;
  strip_paths: boolean;
  counts: {
    characters: number;
    notes: number;
    crafts: number;
    upgrades: number;
  };
  path: string;
}

export interface PlayerMemoryImportResult {
  action: "import";
  imported: {
    characters: number;
    notes: number;
    crafts: number;
    upgrades: number;
  };
  skipped_duplicates: number;
  active_character: string;
  counts: {
    characters: number;
    notes: number;
    crafts: number;
    upgrades: number;
  };
  path: string;
}

export type PlayerMemoryResult =
  | PlayerMemoryGetResult
  | PlayerMemorySetProfileResult
  | PlayerMemoryRememberResult
  | PlayerMemoryForgetResult
  | PlayerMemoryClearResult
  | PlayerMemorySwitchCharacterResult
  | PlayerMemoryListCharactersResult
  | PlayerMemoryRecordCraftResult
  | PlayerMemoryRecordUpgradeResult
  | PlayerMemoryExportResult
  | PlayerMemoryImportResult
  | PlayerMemorySetConstraintsResult
  | PlayerMemoryGetConstraintsResult
  | PlayerMemoryClearConstraintsResult;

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

function stripLocalPaths(raw: string): string {
  return raw
    .replace(
      /\b[A-Za-z]:[\\/](?:[^"'`\r\n]*?\.(?:xml|filter|json|txt|log)|[^\s"'`,;()]+)/gi,
      "[redacted-path]",
    )
    .replace(
      /(?:^|(?<=[\s"'`(=,:]))\/(?:Users|home|root|mnt|tmp|var|opt|etc)\/(?:[^"'`\r\n]*?\.(?:xml|filter|json|txt|log)|[^\s"'`,;()]+)/gi,
      "[redacted-path]",
    );
}

function roundDiv(val: number): number {
  return Math.round(val * 100) / 100;
}

function sanitizeCharacterName(raw: string): string {
  return scrubMemorySecrets(raw.trim(), MAX_CHARACTER_NAME_CHARS).trim();
}

function findCharacterKey(characters: Record<string, PlayerMemoryProfile>, name: string): string | undefined {
  if (Object.prototype.hasOwnProperty.call(characters, name)) return name;
  const target = name.toLowerCase();
  for (const key of Object.keys(characters)) {
    if (key.toLowerCase() === target) return key;
  }
  return undefined;
}

function syncActiveProfile(store: PlayerMemoryStore): void {
  const existingKey = findCharacterKey(store.characters, store.active_character);
  if (existingKey) {
    store.active_character = existingKey;
    store.profile = { ...store.characters[existingKey]! };
  } else {
    store.profile = {};
  }
}

function createEmptyStore(): PlayerMemoryStore {
  return {
    schemaVersion: MEMORY_SCHEMA_VERSION,
    active_character: DEFAULT_CHARACTER_KEY,
    characters: {},
    profile: {},
    notes: [],
    crafts: [],
    upgrades: [],
  };
}

function normalizeStringList(rawList: unknown, maxItems: number, maxChars: number): string[] | undefined {
  if (!Array.isArray(rawList)) return undefined;
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of rawList) {
    if (typeof item !== "string") continue;
    const entry = scrubMemorySecrets(item.trim(), maxChars).trim();
    if (!entry) continue;
    const key = entry.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(entry);
    if (cleaned.length >= maxItems) break;
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

function normalizeTags(rawTags: unknown): string[] | undefined {
  return normalizeStringList(rawTags, MAX_TAGS_PER_NOTE, MAX_TAG_CHARS);
}

function normalizeTargetMods(rawMods: unknown): string[] {
  return normalizeStringList(rawMods, MAX_TARGET_MODS_PER_CRAFT, MAX_MOD_TEXT_CHARS) ?? [];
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
    profile.budget_div = roundDiv(obj.budget_div);
  }
  if (typeof obj.updated_at === "string" && obj.updated_at.trim()) {
    profile.updated_at = scrubMemorySecrets(obj.updated_at.trim(), 64).trim();
  }
  return profile;
}

function sanitizeCharactersMap(raw: unknown): Record<string, PlayerMemoryProfile> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, PlayerMemoryProfile> = {};
  for (const [rawKey, rawProfile] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = sanitizeCharacterName(rawKey);
    if (!cleanKey) continue;
    const profile = sanitizeLoadedProfile(rawProfile);
    const existingKey = findCharacterKey(out, cleanKey);
    if (existingKey) {
      out[existingKey] = { ...out[existingKey], ...profile };
    } else {
      out[cleanKey] = profile;
    }
  }
  return out;
}

function sanitizeLoadedNotes(
  raw: unknown,
  fallbackLeague?: string,
  fallbackCharacter?: string,
): PlayerMemoryNote[] {
  if (!Array.isArray(raw)) return [];
  const notes: PlayerMemoryNote[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const id =
      typeof rec.id === "string" && rec.id.trim()
        ? scrubMemorySecrets(rec.id.trim(), 64).trim()
        : `mem_${randomUUID().slice(0, 8)}`;
    const category: PlayerMemoryCategory =
      typeof rec.category === "string" && VALID_CATEGORIES.has(rec.category)
        ? (rec.category as PlayerMemoryCategory)
        : "general";
    if (typeof rec.text !== "string") continue;
    const text = scrubMemorySecrets(rec.text.trim(), MAX_MEMORY_NOTE_CHARS).trim();
    if (!text) continue;
    const created_at =
      typeof rec.created_at === "string" && rec.created_at.trim()
        ? scrubMemorySecrets(rec.created_at.trim(), 64).trim()
        : new Date(0).toISOString();
    const updated_at =
      typeof rec.updated_at === "string" && rec.updated_at.trim()
        ? scrubMemorySecrets(rec.updated_at.trim(), 64).trim()
        : created_at;
    const tags = normalizeTags(rec.tags);
    const league =
      typeof rec.league === "string" && rec.league.trim()
        ? scrubMemorySecrets(rec.league.trim(), MAX_PROFILE_FIELD_CHARS).trim()
        : fallbackLeague;
    const character =
      typeof rec.character === "string" && rec.character.trim()
        ? sanitizeCharacterName(rec.character)
        : fallbackCharacter;
    const status =
      typeof rec.status === "string" && VALID_NOTE_STATUSES.has(rec.status)
        ? (rec.status as PlayerMemoryNoteStatus)
        : undefined;
    const provenance =
      typeof rec.provenance === "string" && VALID_PROVENANCES.has(rec.provenance)
        ? (rec.provenance as PlayerMemoryProvenance)
        : undefined;

    notes.push({
      id,
      category,
      text,
      ...(tags ? { tags } : {}),
      ...(league ? { league } : {}),
      ...(character ? { character } : {}),
      ...(status ? { status } : {}),
      ...(provenance ? { provenance } : {}),
      created_at,
      updated_at,
    });
  }
  return enforceLruCap(notes, MAX_MEMORY_NOTES).notes;
}

function sanitizeLoadedCrafts(raw: unknown): PlayerCraftRecord[] {
  if (!Array.isArray(raw)) return [];
  const crafts: PlayerCraftRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.base !== "string") continue;
    const base = scrubMemorySecrets(rec.base.trim(), MAX_CRAFT_BASE_CHARS).trim();
    if (!base) continue;

    const id =
      typeof rec.id === "string" && rec.id.trim()
        ? scrubMemorySecrets(rec.id.trim(), 64).trim()
        : `craft_${randomUUID().slice(0, 8)}`;
    const spent_div =
      typeof rec.spent_div === "number" && Number.isFinite(rec.spent_div) && rec.spent_div >= 0
        ? roundDiv(rec.spent_div)
        : 0;
    const bailout_div =
      typeof rec.bailout_div === "number" && Number.isFinite(rec.bailout_div) && rec.bailout_div >= 0
        ? roundDiv(rec.bailout_div)
        : undefined;
    const ilvl =
      typeof rec.ilvl === "number" && Number.isFinite(rec.ilvl) && rec.ilvl >= 1 && rec.ilvl <= 100
        ? Math.trunc(rec.ilvl)
        : undefined;
    const status: PlayerCraftStatus =
      typeof rec.status === "string" && VALID_CRAFT_STATUSES.has(rec.status)
        ? (rec.status as PlayerCraftStatus)
        : "active";
    const target_mods = normalizeTargetMods(rec.target_mods);
    const notes =
      typeof rec.notes === "string" && rec.notes.trim()
        ? scrubMemorySecrets(rec.notes.trim(), MAX_CRAFT_NOTES_CHARS).trim()
        : undefined;
    const character =
      typeof rec.character === "string" && rec.character.trim()
        ? sanitizeCharacterName(rec.character)
        : undefined;
    const league =
      typeof rec.league === "string" && rec.league.trim()
        ? scrubMemorySecrets(rec.league.trim(), MAX_PROFILE_FIELD_CHARS).trim()
        : undefined;
    const updated_at =
      typeof rec.updated_at === "string" && rec.updated_at.trim()
        ? scrubMemorySecrets(rec.updated_at.trim(), 64).trim()
        : new Date(0).toISOString();

    crafts.push({
      id,
      base,
      ...(ilvl !== undefined ? { ilvl } : {}),
      target_mods,
      spent_div,
      ...(bailout_div !== undefined ? { bailout_div } : {}),
      status,
      ...(notes ? { notes } : {}),
      ...(character ? { character } : {}),
      ...(league ? { league } : {}),
      updated_at,
    });
  }
  return enforceCraftCap(crafts, MAX_MEMORY_CRAFTS).crafts;
}

function sanitizeLoadedUpgrades(raw: unknown): PlayerUpgradeRecord[] {
  if (!Array.isArray(raw)) return [];
  const upgrades: PlayerUpgradeRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.slot !== "string" || typeof rec.item_summary !== "string") continue;
    const slot = scrubMemorySecrets(rec.slot.trim(), MAX_UPGRADE_SLOT_CHARS).trim();
    const item_summary = scrubMemorySecrets(rec.item_summary.trim(), MAX_UPGRADE_SUMMARY_CHARS).trim();
    if (!slot || !item_summary) continue;

    const id =
      typeof rec.id === "string" && rec.id.trim()
        ? scrubMemorySecrets(rec.id.trim(), 64).trim()
        : `upg_${randomUUID().slice(0, 8)}`;
    const price_div =
      typeof rec.price_div === "number" && Number.isFinite(rec.price_div) && rec.price_div >= 0
        ? roundDiv(rec.price_div)
        : undefined;
    const dps_delta_pct =
      typeof rec.dps_delta_pct === "number" && Number.isFinite(rec.dps_delta_pct)
        ? roundDiv(rec.dps_delta_pct)
        : undefined;
    const ehp_delta_pct =
      typeof rec.ehp_delta_pct === "number" && Number.isFinite(rec.ehp_delta_pct)
        ? roundDiv(rec.ehp_delta_pct)
        : undefined;
    const character =
      typeof rec.character === "string" && rec.character.trim()
        ? sanitizeCharacterName(rec.character)
        : undefined;
    const league =
      typeof rec.league === "string" && rec.league.trim()
        ? scrubMemorySecrets(rec.league.trim(), MAX_PROFILE_FIELD_CHARS).trim()
        : undefined;
    const provenance: PlayerMemoryProvenance =
      typeof rec.provenance === "string" && VALID_PROVENANCES.has(rec.provenance)
        ? (rec.provenance as PlayerMemoryProvenance)
        : "user_stated";
    const recorded_at =
      typeof rec.recorded_at === "string" && rec.recorded_at.trim()
        ? scrubMemorySecrets(rec.recorded_at.trim(), 64).trim()
        : new Date(0).toISOString();

    upgrades.push({
      id,
      slot,
      item_summary,
      ...(price_div !== undefined ? { price_div } : {}),
      ...(dps_delta_pct !== undefined ? { dps_delta_pct } : {}),
      ...(ehp_delta_pct !== undefined ? { ehp_delta_pct } : {}),
      ...(character ? { character } : {}),
      ...(league ? { league } : {}),
      provenance,
      recorded_at,
    });
  }
  return enforceUpgradeCap(upgrades, MAX_MEMORY_UPGRADES).upgrades;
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

function findOldestCraftIndex(crafts: PlayerCraftRecord[]): number {
  // Prefer evicting oldest non-active crafts before active crafts.
  let oldestNonActiveIdx = -1;
  let oldestNonActiveTs = Infinity;
  let oldestIdx = 0;
  let oldestTs = timestampSortKey(crafts[0]!.updated_at);

  for (let i = 0; i < crafts.length; i++) {
    const c = crafts[i]!;
    const ts = timestampSortKey(c.updated_at);
    if (ts < oldestTs) {
      oldestTs = ts;
      oldestIdx = i;
    }
    if (c.status !== "active" && ts < oldestNonActiveTs) {
      oldestNonActiveTs = ts;
      oldestNonActiveIdx = i;
    }
  }

  return oldestNonActiveIdx >= 0 ? oldestNonActiveIdx : oldestIdx;
}

function enforceCraftCap(crafts: PlayerCraftRecord[], maxCrafts = MAX_MEMORY_CRAFTS): {
  crafts: PlayerCraftRecord[];
  evicted: number;
} {
  const copy = [...crafts];
  let evicted = 0;
  while (copy.length > maxCrafts) {
    copy.splice(findOldestCraftIndex(copy), 1);
    evicted++;
  }
  return { crafts: copy, evicted };
}

function findOldestUpgradeIndex(upgrades: PlayerUpgradeRecord[]): number {
  let oldestIdx = 0;
  let oldestTs = timestampSortKey(upgrades[0]!.recorded_at);
  for (let i = 1; i < upgrades.length; i++) {
    const ts = timestampSortKey(upgrades[i]!.recorded_at);
    if (ts < oldestTs) {
      oldestTs = ts;
      oldestIdx = i;
    }
  }
  return oldestIdx;
}

function enforceUpgradeCap(upgrades: PlayerUpgradeRecord[], maxUpgrades = MAX_MEMORY_UPGRADES): {
  upgrades: PlayerUpgradeRecord[];
  evicted: number;
} {
  const copy = [...upgrades];
  let evicted = 0;
  while (copy.length > maxUpgrades) {
    copy.splice(findOldestUpgradeIndex(copy), 1);
    evicted++;
  }
  return { upgrades: copy, evicted };
}

function migrateOrNormalizeRawStore(raw: unknown): PlayerMemoryStore | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  if (obj.schemaVersion === 1) {
    const profile = sanitizeLoadedProfile(obj.profile);
    const activeChar = profile.character_name ? sanitizeCharacterName(profile.character_name) : DEFAULT_CHARACTER_KEY;
    const active_character = activeChar || DEFAULT_CHARACTER_KEY;
    const hasProfileFields = Object.keys(profile).length > 0;
    const characters: Record<string, PlayerMemoryProfile> = hasProfileFields
      ? { [active_character]: { ...profile } }
      : {};
    const notes = sanitizeLoadedNotes(obj.notes, profile.league, hasProfileFields ? active_character : undefined);
    const store: PlayerMemoryStore = {
      schemaVersion: MEMORY_SCHEMA_VERSION,
      active_character,
      characters,
      profile: hasProfileFields ? { ...profile } : {},
      notes,
      crafts: [],
      upgrades: [],
    };
    return store;
  }

  if (obj.schemaVersion === MEMORY_SCHEMA_VERSION) {
    const characters = sanitizeCharactersMap(obj.characters);
    const topProfile = sanitizeLoadedProfile(obj.profile);
    const rawActive =
      typeof obj.active_character === "string" && obj.active_character.trim()
        ? sanitizeCharacterName(obj.active_character)
        : "";
    let active_character = rawActive || DEFAULT_CHARACTER_KEY;

    const charKeys = Object.keys(characters);
    if (charKeys.length === 0 && Object.keys(topProfile).length > 0) {
      characters[active_character] = { ...topProfile };
    } else if (charKeys.length > 0) {
      const matched = findCharacterKey(characters, active_character);
      if (matched) {
        active_character = matched;
      } else if (Object.keys(topProfile).length > 0) {
        characters[active_character] = { ...topProfile };
      } else {
        active_character = charKeys[0]!;
      }
    }

    const store: PlayerMemoryStore = {
      schemaVersion: MEMORY_SCHEMA_VERSION,
      active_character,
      characters,
      profile: {},
      notes: sanitizeLoadedNotes(obj.notes),
      crafts: sanitizeLoadedCrafts(obj.crafts),
      upgrades: sanitizeLoadedUpgrades(obj.upgrades),
    };
    syncActiveProfile(store);
    return store;
  }

  return null;
}

function stripBom(raw: string): string {
  return raw.replace(/^\uFEFF/, "");
}

function backupCorruptMemoryFile(file: string): string | null {
  if (!existsSync(file)) return null;
  let reason: string | null = null;
  try {
    const stat = statSync(file);
    if (stat.size > MAX_MEMORY_FILE_BYTES) {
      reason = `oversized (${stat.size} bytes > ${MAX_MEMORY_FILE_BYTES})`;
    } else {
      const parsed = JSON.parse(stripBom(readFileSync(file, "utf8"))) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        reason = "root value is not a JSON object";
      } else {
        const ver = (parsed as Record<string, unknown>).schemaVersion;
        if (ver !== 1 && ver !== MEMORY_SCHEMA_VERSION) {
          reason = `unsupported schemaVersion (${String(ver)})`;
        }
      }
    }
  } catch (err) {
    reason = err instanceof Error ? err.message : String(err);
  }
  if (!reason) return null;

  const backupPath = `${file}.corrupt-${Date.now()}.bak`;
  try {
    copyFileSync(file, backupPath);
    process.stderr.write(
      `[exile-mcp] Backed up corrupt/unsupported player memory (${reason}) to ${backupPath}\n`,
    );
    return backupPath;
  } catch {
    return null;
  }
}

/**
 * Loads the local player memory store from disk, transparently migrating v1 stores to v2.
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
    const raw = JSON.parse(stripBom(readFileSync(file, "utf8"))) as unknown;
    return migrateOrNormalizeRawStore(raw) ?? createEmptyStore();
  } catch {
    return createEmptyStore();
  }
}

/**
 * Atomically persists the player memory store (`*.tmp.*` + `renameSync`) while enforcing
 * the 100-note LRU cap, 30-craft cap, 50-upgrade cap, and 256 KiB file size cap.
 */
export function savePlayerMemory(store: PlayerMemoryStore, opts: PlayerMemoryOptions = {}): string {
  const file = getPlayerMemoryPath(opts.memoryPath);
  const characters = sanitizeCharactersMap(store.characters);
  const active_character = sanitizeCharacterName(store.active_character) || DEFAULT_CHARACTER_KEY;

  const doc: PlayerMemoryStore = {
    schemaVersion: MEMORY_SCHEMA_VERSION,
    active_character,
    characters,
    profile: {},
    notes: enforceLruCap(store.notes, MAX_MEMORY_NOTES).notes,
    crafts: enforceCraftCap(store.crafts, MAX_MEMORY_CRAFTS).crafts,
    upgrades: enforceUpgradeCap(store.upgrades, MAX_MEMORY_UPGRADES).upgrades,
  };
  syncActiveProfile(doc);

  let serialized = `${JSON.stringify(doc, null, 2)}\n`;
  while (Buffer.byteLength(serialized, "utf8") > MAX_MEMORY_FILE_BYTES) {
    if (doc.notes.length > 0) {
      doc.notes.splice(findOldestNoteIndex(doc.notes), 1);
    } else if (doc.upgrades.length > 0) {
      doc.upgrades.splice(findOldestUpgradeIndex(doc.upgrades), 1);
    } else if (doc.crafts.length > 0) {
      doc.crafts.splice(findOldestCraftIndex(doc.crafts), 1);
    } else {
      throw new Error(`Player memory exceeds ${MAX_MEMORY_FILE_BYTES} byte limit`);
    }
    serialized = `${JSON.stringify(doc, null, 2)}\n`;
  }

  backupCorruptMemoryFile(file);
  writeFileAtomicSync(file, serialized);
  return file;
}

function truncateLine(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 3)).trimEnd()}...`;
}

/**
 * Renders a compact (~150-250 token) plain-text summary of player memory
 * suitable for the `exile-mcp://memory/context` MCP resource.
 */
export function renderPlayerMemoryContext(
  store: PlayerMemoryStore,
  constraints?: BuildConstraints | null,
): string {
  const p = store.profile;
  const activeCrafts = store.crafts
    .filter((c) => c.status === "active")
    .sort((a, b) => timestampSortKey(b.updated_at) - timestampSortKey(a.updated_at));
  const recentUpgrades = [...store.upgrades].sort(
    (a, b) => timestampSortKey(b.recorded_at) - timestampSortKey(a.recorded_at),
  );
  const activeNotes = store.notes
    .filter((n) => (n.status ?? "active") === "active")
    .sort((a, b) => timestampSortKey(b.updated_at) - timestampSortKey(a.updated_at));

  const lines: string[] = [];

  const headerParts: string[] = [];
  if (p.character_name) {
    headerParts.push(p.character_name);
  } else if (store.active_character && store.active_character !== DEFAULT_CHARACTER_KEY) {
    headerParts.push(store.active_character);
  }
  if (p.ascendancy) headerParts.push(p.ascendancy);
  if (p.main_skill) headerParts.push(p.main_skill);
  const leagueParts = [p.league, p.mode].filter(Boolean).join(" / ");
  if (headerParts.length > 0 || leagueParts) {
    const label = headerParts.length > 0 ? headerParts.join(" | ") : "Player";
    lines.push(leagueParts ? `${label} (${leagueParts})` : label);
  }

  if (p.budget_div !== undefined) {
    lines.push(`Budget: ${p.budget_div} div`);
  }
  if (p.active_goal) {
    lines.push(`Goal: ${truncateLine(p.active_goal, 120)}`);
  }
  if (p.farming_strat) {
    lines.push(`Farm: ${truncateLine(p.farming_strat, 90)}`);
  }
  if (p.pob_path) {
    lines.push(`PoB: ${truncateLine(p.pob_path, 120)}`);
  }
  if (p.filter_path) {
    lines.push(`Filter: ${truncateLine(p.filter_path, 120)}`);
  }

  if (activeCrafts.length > 0) {
    lines.push("Active crafts:");
    for (const c of activeCrafts.slice(0, MAX_CONTEXT_CRAFTS)) {
      const ilvlPart = c.ilvl ? ` ilvl ${c.ilvl}` : "";
      const budgetPart = c.bailout_div !== undefined ? `${c.spent_div}/${c.bailout_div} div` : `${c.spent_div} div`;
      const modsPart = c.target_mods.length > 0 ? ` -> ${c.target_mods.slice(0, 3).join(", ")}` : "";
      lines.push(`- ${truncateLine(`${c.base}${ilvlPart} (${budgetPart})${modsPart}`, 140)}`);
    }
  }

  if (recentUpgrades.length > 0) {
    lines.push("Recent upgrades:");
    for (const u of recentUpgrades.slice(0, MAX_CONTEXT_UPGRADES)) {
      const stats: string[] = [];
      if (u.price_div !== undefined) stats.push(`${u.price_div} div`);
      if (u.dps_delta_pct !== undefined) stats.push(`${u.dps_delta_pct >= 0 ? "+" : ""}${u.dps_delta_pct}% DPS`);
      if (u.ehp_delta_pct !== undefined) stats.push(`${u.ehp_delta_pct >= 0 ? "+" : ""}${u.ehp_delta_pct}% EHP`);
      const statPart = stats.length > 0 ? ` (${stats.join(", ")})` : "";
      lines.push(`- ${truncateLine(`${u.slot}: ${u.item_summary}${statPart}`, 140)}`);
    }
  }

  if (activeNotes.length > 0) {
    lines.push("Notes:");
    for (const n of activeNotes.slice(0, MAX_CONTEXT_NOTES)) {
      lines.push(`- [${n.category}] ${truncateLine(n.text, 110)}`);
    }
  }

  if (constraints && Object.keys(constraints).length > 0) {
    const parts: string[] = [];
    if (constraints.locked_gems?.length) parts.push(`locked_gems=${constraints.locked_gems.join(",")}`);
    if (constraints.locked_slots?.length) parts.push(`locked_slots=${constraints.locked_slots.join(",")}`);
    if (constraints.min_rarity_pct !== undefined) parts.push(`min_rarity=${constraints.min_rarity_pct}%`);
    if (constraints.banned_base_types?.length) parts.push(`ban_bases=${constraints.banned_base_types.join(",")}`);
    if (constraints.min_armour !== undefined) parts.push(`min_armour=${constraints.min_armour}`);
    if (constraints.min_life !== undefined) parts.push(`min_life=${constraints.min_life}`);
    if (constraints.min_ele_overcap_pct !== undefined) parts.push(`min_overcap=${constraints.min_ele_overcap_pct}%`);
    if (constraints.never_divine?.length) parts.push(`never_divine=${constraints.never_divine.join(",")}`);
    if (parts.length > 0) {
      lines.push(`Constraints: ${truncateLine(parts.join("; "), 240)}`);
    }
  }

  if (lines.length === 0) {
    return "No saved player memory yet.";
  }

  const out: string[] = [];
  let len = 0;
  for (const line of lines) {
    const clean = scrubMemorySecrets(line);
    const added = out.length === 0 ? clean.length : clean.length + 1;
    if (len + added > MAX_CONTEXT_CHARS) {
      if (out.length === 0) {
        out.push(truncateLine(clean, MAX_CONTEXT_CHARS));
      }
      break;
    }
    out.push(clean);
    len += added;
  }
  return out.join("\n");
}

function assertValidCategory(category: unknown): PlayerMemoryCategory {
  if (typeof category !== "string" || !VALID_CATEGORIES.has(category)) {
    throw new Error(
      `Invalid memory category "${String(category)}" (expected one of: ${PLAYER_MEMORY_CATEGORIES.join(", ")})`,
    );
  }
  return category as PlayerMemoryCategory;
}

function assertValidNoteStatus(status: unknown): PlayerMemoryNoteStatus {
  if (typeof status !== "string" || !VALID_NOTE_STATUSES.has(status)) {
    throw new Error(
      `Invalid note status "${String(status)}" (expected one of: ${PLAYER_MEMORY_NOTE_STATUSES.join(", ")})`,
    );
  }
  return status as PlayerMemoryNoteStatus;
}

function assertValidCraftStatus(status: unknown): PlayerCraftStatus {
  if (typeof status !== "string" || !VALID_CRAFT_STATUSES.has(status)) {
    throw new Error(
      `Invalid craft status "${String(status)}" (expected one of: ${PLAYER_CRAFT_STATUSES.join(", ")})`,
    );
  }
  return status as PlayerCraftStatus;
}

function assertValidProvenance(provenance: unknown): PlayerMemoryProvenance {
  if (typeof provenance !== "string" || !VALID_PROVENANCES.has(provenance)) {
    throw new Error(
      `Invalid provenance "${String(provenance)}" (expected one of: ${PLAYER_MEMORY_PROVENANCES.join(", ")})`,
    );
  }
  return provenance as PlayerMemoryProvenance;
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

function applyProfilePatch(
  baseProfile: PlayerMemoryProfile,
  patch: PlayerMemoryProfilePatch,
): { nextProfile: PlayerMemoryProfile; updated_fields: string[]; cleared_fields: string[] } {
  const nextProfile: PlayerMemoryProfile = { ...baseProfile };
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
      nextProfile.budget_div = roundDiv(parsed);
      updated_fields.push("budget_div");
    }
  }

  return { nextProfile, updated_fields, cleared_fields };
}

function matchesNoteQuery(note: PlayerMemoryNote, normalizedQuery: string): boolean {
  if (note.text.toLowerCase().includes(normalizedQuery)) return true;
  if (note.category.toLowerCase().includes(normalizedQuery)) return true;
  if (note.tags?.some((tag) => tag.toLowerCase().includes(normalizedQuery))) return true;
  return false;
}

function sanitizeExportText(raw: string, stripPaths: boolean): string {
  const scrubbed = scrubMemorySecrets(raw);
  return stripPaths ? stripLocalPaths(scrubbed) : scrubbed;
}

function buildExportSnapshot(
  store: PlayerMemoryStore,
  nowIso: string,
  stripPaths: boolean,
): PlayerMemoryExportSnapshot {
  const characters: Record<string, PlayerMemoryProfile> = {};
  for (const [charKey, rawProfile] of Object.entries(store.characters)) {
    const cleanKey = sanitizeExportText(charKey, stripPaths).trim() || DEFAULT_CHARACTER_KEY;
    const cleanProfile: PlayerMemoryProfile = {};
    for (const key of PROFILE_STRING_KEYS) {
      if (stripPaths && (key === "pob_path" || key === "filter_path")) continue;
      const val = rawProfile[key];
      if (typeof val === "string" && val.trim()) {
        const cleaned = sanitizeExportText(val.trim(), stripPaths).trim();
        if (cleaned) cleanProfile[key] = cleaned;
      }
    }
    if (typeof rawProfile.budget_div === "number" && Number.isFinite(rawProfile.budget_div) && rawProfile.budget_div >= 0) {
      cleanProfile.budget_div = roundDiv(rawProfile.budget_div);
    }
    if (rawProfile.updated_at) cleanProfile.updated_at = rawProfile.updated_at;
    characters[cleanKey] = cleanProfile;
  }

  const notes: PlayerMemoryNote[] = store.notes.map((n) => ({
    id: n.id,
    category: n.category,
    text: sanitizeExportText(n.text, stripPaths),
    ...(n.tags ? { tags: n.tags.map((t) => sanitizeExportText(t, stripPaths)) } : {}),
    ...(n.league ? { league: sanitizeExportText(n.league, stripPaths) } : {}),
    ...(n.character ? { character: sanitizeExportText(n.character, stripPaths) } : {}),
    ...(n.status ? { status: n.status } : {}),
    ...(n.provenance ? { provenance: n.provenance } : {}),
    created_at: n.created_at,
    updated_at: n.updated_at,
  }));

  const crafts: PlayerCraftRecord[] = store.crafts.map((c) => ({
    id: c.id,
    base: sanitizeExportText(c.base, stripPaths),
    ...(c.ilvl !== undefined ? { ilvl: c.ilvl } : {}),
    target_mods: c.target_mods.map((m) => sanitizeExportText(m, stripPaths)),
    spent_div: c.spent_div,
    ...(c.bailout_div !== undefined ? { bailout_div: c.bailout_div } : {}),
    status: c.status,
    ...(c.notes ? { notes: sanitizeExportText(c.notes, stripPaths) } : {}),
    ...(c.character ? { character: sanitizeExportText(c.character, stripPaths) } : {}),
    ...(c.league ? { league: sanitizeExportText(c.league, stripPaths) } : {}),
    updated_at: c.updated_at,
  }));

  const upgrades: PlayerUpgradeRecord[] = store.upgrades.map((u) => ({
    id: u.id,
    slot: sanitizeExportText(u.slot, stripPaths),
    item_summary: sanitizeExportText(u.item_summary, stripPaths),
    ...(u.price_div !== undefined ? { price_div: u.price_div } : {}),
    ...(u.dps_delta_pct !== undefined ? { dps_delta_pct: u.dps_delta_pct } : {}),
    ...(u.ehp_delta_pct !== undefined ? { ehp_delta_pct: u.ehp_delta_pct } : {}),
    ...(u.character ? { character: sanitizeExportText(u.character, stripPaths) } : {}),
    ...(u.league ? { league: sanitizeExportText(u.league, stripPaths) } : {}),
    provenance: u.provenance,
    recorded_at: u.recorded_at,
  }));

  return {
    schemaVersion: MEMORY_SCHEMA_VERSION,
    exported_at: nowIso,
    active_character: sanitizeExportText(store.active_character, stripPaths).trim() || DEFAULT_CHARACTER_KEY,
    characters,
    notes,
    crafts,
    upgrades,
  };
}

function assertNonNegativeFinite(value: unknown, fieldName: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid ${fieldName}: must be a non-negative finite number`);
  }
  return roundDiv(value);
}

/**
 * Handles all `poe2_memory` tool actions against the local player memory JSON store.
 */
export function handlePlayerMemory(
  input: PlayerMemoryInput,
  opts: PlayerMemoryOptions = {},
): PlayerMemoryResult {
  const file = getPlayerMemoryPath(opts.memoryPath);
  const lockPath = `${file}.lock`;
  const nowIso = (opts.nowImpl ? opts.nowImpl() : new Date()).toISOString();

  switch (input.action) {
    case "get": {
      const store = loadPlayerMemory(opts);
      const categoryFilter = input.category !== undefined ? assertValidCategory(input.category) : undefined;
      const queryFilter = typeof input.query === "string" ? input.query.trim().toLowerCase() : "";
      const includeArchived = Boolean(input.include_archived);
      const requestedChar =
        typeof input.character === "string" && input.character.trim()
          ? sanitizeCharacterName(input.character)
          : "";
      const resolvedChar = requestedChar
        ? (findCharacterKey(store.characters, requestedChar) ?? requestedChar)
        : undefined;
      const charLower = resolvedChar?.toLowerCase();

      const archived_notes_count = store.notes.filter((n) => (n.status ?? "active") !== "active").length;
      const archived_crafts_count = store.crafts.filter((c) => c.status !== "active").length;

      let notes = store.notes;
      if (!includeArchived) {
        notes = notes.filter((n) => (n.status ?? "active") === "active");
      }
      if (charLower) {
        notes = notes.filter((n) => n.character?.toLowerCase() === charLower);
      }
      if (categoryFilter) {
        notes = notes.filter((n) => n.category === categoryFilter);
      }
      if (queryFilter) {
        notes = notes.filter((n) => matchesNoteQuery(n, queryFilter));
      }
      if (typeof input.limit === "number" && Number.isFinite(input.limit) && input.limit > 0) {
        notes = notes.slice(0, Math.trunc(input.limit));
      }

      let crafts = store.crafts;
      if (!includeArchived) {
        crafts = crafts.filter((c) => c.status === "active");
      }
      if (charLower) {
        crafts = crafts.filter((c) => c.character?.toLowerCase() === charLower);
      }

      let upgrades = store.upgrades;
      if (charLower) {
        upgrades = upgrades.filter((u) => u.character?.toLowerCase() === charLower);
      }

      const profile = resolvedChar ? (store.characters[resolvedChar] ?? {}) : store.profile;
      const constraintsChar = resolvedChar ?? store.active_character;
      const buildConstraints = loadBuildConstraints(constraintsChar, opts);

      return {
        action: "get",
        active_character: store.active_character,
        profile,
        notes,
        crafts,
        upgrades,
        count: notes.length,
        total_notes: store.notes.length,
        total_crafts: store.crafts.length,
        total_upgrades: store.upgrades.length,
        archived_notes_count,
        archived_crafts_count,
        ...(buildConstraints ? { build_constraints: buildConstraints } : {}),
        path: file,
      };
    }

    case "set_profile": {
      const patch = extractProfilePatch(input);
      if (Object.keys(patch).length === 0) {
        throw new Error("set_profile requires at least one profile field to update or clear");
      }

      return withAdvisoryLockSync(lockPath, () => {
        const store = loadPlayerMemory(opts);
        const requestedChar =
          typeof input.character === "string" && input.character.trim()
            ? sanitizeCharacterName(input.character)
            : "";
        const targetChar = requestedChar
          ? (findCharacterKey(store.characters, requestedChar) ?? requestedChar)
          : store.active_character;
        const existingProfile = store.characters[targetChar] ?? {};
        const previousLeague = existingProfile.league?.trim() ?? "";

        const { nextProfile, updated_fields, cleared_fields } = applyProfilePatch(existingProfile, patch);
        if (updated_fields.length === 0 && cleared_fields.length === 0) {
          throw new Error("set_profile requires at least one valid profile field");
        }

        nextProfile.updated_at = nowIso;
        store.characters[targetChar] = nextProfile;
        syncActiveProfile(store);

        const nextLeague = nextProfile.league?.trim() ?? "";
        let archived_previous_league_count = 0;
        if (
          previousLeague !== "" &&
          nextLeague !== "" &&
          previousLeague.toLowerCase() !== nextLeague.toLowerCase()
        ) {
          const prevLower = previousLeague.toLowerCase();
          for (const note of store.notes) {
            if ((note.status ?? "active") === "active" && note.league?.trim().toLowerCase() === prevLower) {
              note.status = "archived";
              note.updated_at = nowIso;
              archived_previous_league_count++;
            }
          }
          for (const craft of store.crafts) {
            if (craft.status === "active" && craft.league?.trim().toLowerCase() === prevLower) {
              craft.status = "archived";
              craft.updated_at = nowIso;
              archived_previous_league_count++;
            }
          }
        }

        savePlayerMemory(store, opts);

        return {
          action: "set_profile" as const,
          active_character: store.active_character,
          character: targetChar,
          profile: nextProfile,
          updated_fields,
          cleared_fields,
          archived_previous_league_count,
          path: file,
        };
      });
    }

    case "switch_character": {
      const rawName =
        typeof input.character === "string" && input.character.trim()
          ? input.character
          : typeof input.character_name === "string"
            ? input.character_name
            : "";
      const cleanName = sanitizeCharacterName(rawName);
      if (!cleanName) {
        throw new Error("switch_character requires a non-empty character name");
      }

      return withAdvisoryLockSync(lockPath, () => {
        const store = loadPlayerMemory(opts);
        const previous_character = store.active_character;
        const existingKey = findCharacterKey(store.characters, cleanName);
        let created = false;
        let targetKey: string;

        if (existingKey) {
          targetKey = existingKey;
        } else {
          targetKey = cleanName;
          store.characters[targetKey] = {
            character_name: targetKey,
            updated_at: nowIso,
          };
          created = true;
        }

        // Optionally apply any profile fields supplied alongside switch_character.
        const patch = extractProfilePatch(input);
        if (Object.keys(patch).length > 0) {
          const { nextProfile, updated_fields, cleared_fields } = applyProfilePatch(
            store.characters[targetKey]!,
            patch,
          );
          if (updated_fields.length > 0 || cleared_fields.length > 0) {
            nextProfile.updated_at = nowIso;
            store.characters[targetKey] = nextProfile;
          }
        }

        store.active_character = targetKey;
        syncActiveProfile(store);
        savePlayerMemory(store, opts);

        return {
          action: "switch_character" as const,
          active_character: store.active_character,
          previous_character,
          created,
          profile: store.profile,
          character_count: Object.keys(store.characters).length,
          path: file,
        };
      });
    }

    case "list_characters": {
      const store = loadPlayerMemory(opts);
      const summaries: PlayerCharacterSummary[] = Object.entries(store.characters).map(([name, profile]) => ({
        name,
        active: name === store.active_character,
        ...(profile.league ? { league: profile.league } : {}),
        ...(profile.mode ? { mode: profile.mode } : {}),
        ...(profile.ascendancy ? { ascendancy: profile.ascendancy } : {}),
        ...(profile.main_skill ? { main_skill: profile.main_skill } : {}),
        ...(profile.budget_div !== undefined ? { budget_div: profile.budget_div } : {}),
        ...(profile.active_goal ? { active_goal: profile.active_goal } : {}),
        ...(profile.updated_at ? { updated_at: profile.updated_at } : {}),
      }));
      summaries.sort((a, b) => {
        if (a.active !== b.active) return a.active ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

      return {
        action: "list_characters",
        active_character: store.active_character,
        characters: summaries,
        count: summaries.length,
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
      const hasExplicitStatus = input.status !== undefined;
      const status: PlayerMemoryNoteStatus = hasExplicitStatus
        ? assertValidNoteStatus(input.status)
        : "active";
      const hasExplicitProvenance = input.provenance !== undefined;
      const provenance: PlayerMemoryProvenance = hasExplicitProvenance
        ? assertValidProvenance(input.provenance)
        : "user_stated";
      const normalizedTags = input.tags !== undefined ? normalizeTags(input.tags) : undefined;

      return withAdvisoryLockSync(lockPath, () => {
        const store = loadPlayerMemory(opts);
        const explicitChar =
          typeof input.character === "string" && input.character.trim()
            ? sanitizeCharacterName(input.character)
            : undefined;
        const noteChar = explicitChar ?? store.active_character;
        const charProfile = store.characters[findCharacterKey(store.characters, noteChar) ?? noteChar];
        const explicitLeague =
          typeof input.league === "string" && input.league.trim()
            ? scrubMemorySecrets(input.league.trim(), MAX_PROFILE_FIELD_CHARS).trim()
            : undefined;
        const noteLeague = explicitLeague ?? charProfile?.league ?? store.profile.league;

        const matchKey = scrubbedText.toLowerCase();
        const noteCharLower = (noteChar ?? DEFAULT_CHARACTER_KEY).toLowerCase();
        const noteLeagueLower = noteLeague?.trim().toLowerCase() ?? "";
        const existingIdx = store.notes.findIndex((n) => {
          if (n.text.trim().toLowerCase() !== matchKey) return false;
          // Scope deduplication to matching character (case-insensitive).
          if ((n.character?.toLowerCase() ?? DEFAULT_CHARACTER_KEY) !== noteCharLower) {
            return false;
          }
          // Scope deduplication to matching league when set on either side.
          if (noteLeagueLower || n.league?.trim()) {
            if ((n.league?.trim().toLowerCase() ?? "") !== noteLeagueLower) {
              return false;
            }
          }
          // Keep archived notes from previous leagues intact rather than overwriting them.
          if (
            (n.status ?? "active") === "archived" &&
            noteLeagueLower &&
            n.league?.toLowerCase() !== noteLeagueLower
          ) {
            return false;
          }
          return true;
        });

        let note: PlayerMemoryNote;
        let deduplicated = false;
        let evicted_count = 0;

        if (existingIdx >= 0) {
          const existing = store.notes[existingIdx]!;
          const updatedTags = input.tags !== undefined ? normalizedTags : existing.tags;
          const updatedLeague = explicitLeague ?? existing.league ?? noteLeague;
          const updatedChar = explicitChar ?? existing.character ?? noteChar;
          const updatedStatus = hasExplicitStatus ? status : existing.status;
          const updatedProvenance = hasExplicitProvenance ? provenance : existing.provenance;
          note = {
            id: existing.id,
            category: hasExplicitCategory ? category : existing.category,
            text: scrubbedText,
            ...(updatedTags ? { tags: updatedTags } : {}),
            ...(updatedLeague ? { league: updatedLeague } : {}),
            ...(updatedChar ? { character: updatedChar } : {}),
            ...(updatedStatus ? { status: updatedStatus } : {}),
            ...(updatedProvenance ? { provenance: updatedProvenance } : {}),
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
            ...(noteLeague ? { league: noteLeague } : {}),
            ...(noteChar ? { character: noteChar } : {}),
            status,
            provenance,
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
          action: "remember" as const,
          note,
          deduplicated,
          evicted_count,
          count: store.notes.length,
          path: file,
        };
      });
    }

    case "record_craft": {
      const targetId = typeof input.id === "string" && input.id.trim() ? input.id.trim() : "";
      const rawBase = typeof input.base === "string" ? scrubMemorySecrets(input.base.trim(), MAX_CRAFT_BASE_CHARS).trim() : "";
      const hasExplicitStatus = input.status !== undefined;
      const status: PlayerCraftStatus = hasExplicitStatus ? assertValidCraftStatus(input.status) : "active";

      const spentInput =
        input.spent_div !== undefined ? assertNonNegativeFinite(input.spent_div, "spent_div") : undefined;
      const addSpentInput =
        input.add_spent_div !== undefined
          ? assertNonNegativeFinite(input.add_spent_div, "add_spent_div")
          : undefined;
      const bailoutInput =
        input.bailout_div === null
          ? null
          : input.bailout_div !== undefined
            ? assertNonNegativeFinite(input.bailout_div, "bailout_div")
            : undefined;
      const ilvlInput =
        input.ilvl !== undefined
          ? (() => {
              if (typeof input.ilvl !== "number" || !Number.isFinite(input.ilvl) || input.ilvl < 1 || input.ilvl > 100) {
                throw new Error("Invalid ilvl: must be a number between 1 and 100");
              }
              return Math.trunc(input.ilvl);
            })()
          : undefined;
      const notesInput =
        typeof input.notes === "string"
          ? scrubMemorySecrets(input.notes.trim(), MAX_CRAFT_NOTES_CHARS).trim() || undefined
          : undefined;

      return withAdvisoryLockSync(lockPath, () => {
        const store = loadPlayerMemory(opts);
        const explicitChar =
          typeof input.character === "string" && input.character.trim()
            ? sanitizeCharacterName(input.character)
            : undefined;
        const craftChar = explicitChar ?? store.active_character;
        const charProfile = store.characters[findCharacterKey(store.characters, craftChar) ?? craftChar];
        const explicitLeague =
          typeof input.league === "string" && input.league.trim()
            ? scrubMemorySecrets(input.league.trim(), MAX_PROFILE_FIELD_CHARS).trim()
            : undefined;
        const craftLeague = explicitLeague ?? charProfile?.league ?? store.profile.league;

        let existingIdx = -1;
        if (targetId) {
          existingIdx = store.crafts.findIndex((c) => c.id === targetId);
        } else if (rawBase) {
          const baseLower = rawBase.toLowerCase();
          const craftCharLower = (craftChar ?? DEFAULT_CHARACTER_KEY).toLowerCase();
          const craftLeagueLower = craftLeague?.trim().toLowerCase() ?? "";
          existingIdx = store.crafts.findIndex(
            (c) =>
              c.status === "active" &&
              c.base.toLowerCase() === baseLower &&
              (c.character?.toLowerCase() ?? DEFAULT_CHARACTER_KEY) === craftCharLower &&
              (c.league?.trim().toLowerCase() ?? "") === craftLeagueLower,
          );
        }

        let craft: PlayerCraftRecord;
        let created = false;
        let evicted_count = 0;

        if (existingIdx >= 0) {
          const existing = store.crafts[existingIdx]!;
          let nextSpent = spentInput !== undefined ? spentInput : existing.spent_div;
          if (addSpentInput !== undefined) {
            nextSpent = roundDiv(nextSpent + addSpentInput);
          }
          const nextBailout = bailoutInput === null ? undefined : bailoutInput ?? existing.bailout_div;
          const nextTargetMods =
            input.target_mods !== undefined ? normalizeTargetMods(input.target_mods) : existing.target_mods;
          const nextNotes = input.notes !== undefined ? notesInput : existing.notes;
          const nextLeague = explicitLeague ?? existing.league ?? craftLeague;
          const nextChar = explicitChar ?? existing.character ?? craftChar;

          craft = {
            id: existing.id,
            base: rawBase || existing.base,
            ...(ilvlInput !== undefined
              ? { ilvl: ilvlInput }
              : existing.ilvl !== undefined
                ? { ilvl: existing.ilvl }
                : {}),
            target_mods: nextTargetMods,
            spent_div: nextSpent,
            ...(nextBailout !== undefined ? { bailout_div: nextBailout } : {}),
            status: hasExplicitStatus ? status : existing.status,
            ...(nextNotes ? { notes: nextNotes } : {}),
            ...(nextChar ? { character: nextChar } : {}),
            ...(nextLeague ? { league: nextLeague } : {}),
            updated_at: nowIso,
          };
          store.crafts[existingIdx] = craft;
        } else {
          if (!rawBase) {
            throw new Error("record_craft requires a non-empty base name when creating a new craft");
          }
          const initialSpent = roundDiv((spentInput ?? 0) + (addSpentInput ?? 0));
          craft = {
            id: targetId ? scrubMemorySecrets(targetId, 64).trim() : `craft_${randomUUID().slice(0, 8)}`,
            base: rawBase,
            ...(ilvlInput !== undefined ? { ilvl: ilvlInput } : {}),
            target_mods: input.target_mods !== undefined ? normalizeTargetMods(input.target_mods) : [],
            spent_div: initialSpent,
            ...(bailoutInput !== undefined && bailoutInput !== null ? { bailout_div: bailoutInput } : {}),
            status,
            ...(notesInput ? { notes: notesInput } : {}),
            ...(craftChar ? { character: craftChar } : {}),
            ...(craftLeague ? { league: craftLeague } : {}),
            updated_at: nowIso,
          };
          store.crafts.push(craft);
          const capped = enforceCraftCap(store.crafts, MAX_MEMORY_CRAFTS);
          store.crafts = capped.crafts;
          evicted_count = capped.evicted;
          created = true;
        }

        savePlayerMemory(store, opts);

        return {
          action: "record_craft" as const,
          craft,
          created,
          evicted_count,
          count: store.crafts.length,
          path: file,
        };
      });
    }

    case "record_upgrade": {
      if (typeof input.slot !== "string" || typeof input.item_summary !== "string") {
        throw new Error("record_upgrade requires non-empty slot and item_summary strings");
      }
      const slot = scrubMemorySecrets(input.slot.trim(), MAX_UPGRADE_SLOT_CHARS).trim();
      const item_summary = scrubMemorySecrets(input.item_summary.trim(), MAX_UPGRADE_SUMMARY_CHARS).trim();
      if (!slot || !item_summary) {
        throw new Error("record_upgrade requires non-empty slot and item_summary strings");
      }
      const price_div =
        input.price_div !== undefined ? assertNonNegativeFinite(input.price_div, "price_div") : undefined;
      const dps_delta_pct =
        input.dps_delta_pct !== undefined
          ? (() => {
              if (typeof input.dps_delta_pct !== "number" || !Number.isFinite(input.dps_delta_pct)) {
                throw new Error("Invalid dps_delta_pct: must be a finite number");
              }
              return roundDiv(input.dps_delta_pct);
            })()
          : undefined;
      const ehp_delta_pct =
        input.ehp_delta_pct !== undefined
          ? (() => {
              if (typeof input.ehp_delta_pct !== "number" || !Number.isFinite(input.ehp_delta_pct)) {
                throw new Error("Invalid ehp_delta_pct: must be a finite number");
              }
              return roundDiv(input.ehp_delta_pct);
            })()
          : undefined;
      const provenance: PlayerMemoryProvenance =
        input.provenance !== undefined ? assertValidProvenance(input.provenance) : "user_stated";

      return withAdvisoryLockSync(lockPath, () => {
        const store = loadPlayerMemory(opts);
        const explicitChar =
          typeof input.character === "string" && input.character.trim()
            ? sanitizeCharacterName(input.character)
            : undefined;
        const upgradeChar = explicitChar ?? store.active_character;
        const charProfile = store.characters[findCharacterKey(store.characters, upgradeChar) ?? upgradeChar];
        const explicitLeague =
          typeof input.league === "string" && input.league.trim()
            ? scrubMemorySecrets(input.league.trim(), MAX_PROFILE_FIELD_CHARS).trim()
            : undefined;
        const upgradeLeague = explicitLeague ?? charProfile?.league ?? store.profile.league;

        const upgrade: PlayerUpgradeRecord = {
          id:
            typeof input.id === "string" && input.id.trim()
              ? scrubMemorySecrets(input.id.trim(), 64).trim()
              : `upg_${randomUUID().slice(0, 8)}`,
          slot,
          item_summary,
          ...(price_div !== undefined ? { price_div } : {}),
          ...(dps_delta_pct !== undefined ? { dps_delta_pct } : {}),
          ...(ehp_delta_pct !== undefined ? { ehp_delta_pct } : {}),
          ...(upgradeChar ? { character: upgradeChar } : {}),
          ...(upgradeLeague ? { league: upgradeLeague } : {}),
          provenance,
          recorded_at: nowIso,
        };

        store.upgrades.push(upgrade);
        const capped = enforceUpgradeCap(store.upgrades, MAX_MEMORY_UPGRADES);
        store.upgrades = capped.upgrades;
        savePlayerMemory(store, opts);

        return {
          action: "record_upgrade" as const,
          upgrade,
          evicted_count: capped.evicted,
          count: store.upgrades.length,
          path: file,
        };
      });
    }

    case "forget": {
      const targetId = typeof input.id === "string" ? input.id.trim() : "";
      const targetQuery = typeof input.query === "string" ? input.query.trim().toLowerCase() : "";
      if (!targetId && !targetQuery) {
        throw new Error("forget requires id or query");
      }

      return withAdvisoryLockSync(lockPath, () => {
        const store = loadPlayerMemory(opts);
        const removed_ids: string[] = [];
        const keptNotes: PlayerMemoryNote[] = [];

        for (const note of store.notes) {
          const idMatch = targetId !== "" && note.id === targetId;
          const queryMatch = targetQuery !== "" && matchesNoteQuery(note, targetQuery);
          if (idMatch || queryMatch) {
            removed_ids.push(note.id);
          } else {
            keptNotes.push(note);
          }
        }

        if (targetId !== "") {
          const keptCrafts: PlayerCraftRecord[] = [];
          for (const craft of store.crafts) {
            if (craft.id === targetId) {
              removed_ids.push(craft.id);
            } else {
              keptCrafts.push(craft);
            }
          }
          store.crafts = keptCrafts;

          const keptUpgrades: PlayerUpgradeRecord[] = [];
          for (const upgrade of store.upgrades) {
            if (upgrade.id === targetId) {
              removed_ids.push(upgrade.id);
            } else {
              keptUpgrades.push(upgrade);
            }
          }
          store.upgrades = keptUpgrades;
        }

        if (removed_ids.length > 0) {
          store.notes = keptNotes;
          savePlayerMemory(store, opts);
        }

        return {
          action: "forget" as const,
          removed_count: removed_ids.length,
          removed_ids,
          count: store.notes.length,
          path: file,
        };
      });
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

      return withAdvisoryLockSync(lockPath, () => {
        const store = loadPlayerMemory(opts);
        if (scope === "all") {
          store.active_character = DEFAULT_CHARACTER_KEY;
          store.characters = {};
          store.profile = {};
          store.notes = [];
          store.crafts = [];
          store.upgrades = [];
        } else if (scope === "profile") {
          const activeKey = findCharacterKey(store.characters, store.active_character);
          if (activeKey) {
            delete store.characters[activeKey];
          }
          const remainingKeys = Object.keys(store.characters);
          store.active_character = remainingKeys[0] ?? DEFAULT_CHARACTER_KEY;
          syncActiveProfile(store);
        } else if (scope === "notes") {
          store.notes = [];
        }
        savePlayerMemory(store, opts);

        return {
          action: "clear" as const,
          cleared: true,
          scope,
          profile: store.profile,
          count: store.notes.length,
          path: file,
        };
      });
    }

    case "export": {
      const store = loadPlayerMemory(opts);
      const stripPaths = Boolean(input.strip_paths);
      const snapshot = buildExportSnapshot(store, nowIso, stripPaths);

      return {
        action: "export",
        snapshot,
        strip_paths: stripPaths,
        counts: {
          characters: Object.keys(snapshot.characters).length,
          notes: snapshot.notes.length,
          crafts: snapshot.crafts.length,
          upgrades: snapshot.upgrades.length,
        },
        path: file,
      };
    }

    case "import": {
      if (input.snapshot === undefined || input.snapshot === null) {
        throw new Error("import requires a snapshot object or JSON string");
      }

      let parsedRaw: unknown = input.snapshot;
      if (typeof parsedRaw === "string") {
        if (Buffer.byteLength(parsedRaw, "utf8") > MAX_MEMORY_FILE_BYTES) {
          throw new Error(`Import snapshot exceeds ${MAX_MEMORY_FILE_BYTES} byte limit`);
        }
        try {
          parsedRaw = JSON.parse(parsedRaw) as unknown;
        } catch {
          throw new Error("import snapshot is not valid JSON");
        }
      } else {
        const approxBytes = Buffer.byteLength(JSON.stringify(parsedRaw), "utf8");
        if (approxBytes > MAX_MEMORY_FILE_BYTES) {
          throw new Error(`Import snapshot exceeds ${MAX_MEMORY_FILE_BYTES} byte limit`);
        }
      }

      const incoming = migrateOrNormalizeRawStore(parsedRaw);
      if (!incoming) {
        throw new Error("Invalid import snapshot: expected schemaVersion 1 or 2 player memory JSON");
      }

      return withAdvisoryLockSync(lockPath, () => {
        const store = loadPlayerMemory(opts);
        const imported = { characters: 0, notes: 0, crafts: 0, upgrades: 0 };
        let skipped_duplicates = 0;

        // Merge characters
        for (const [charName, charProfile] of Object.entries(incoming.characters)) {
          const existingKey = findCharacterKey(store.characters, charName);
          if (existingKey) {
            store.characters[existingKey] = {
              ...store.characters[existingKey],
              ...charProfile,
            };
          } else {
            store.characters[charName] = { ...charProfile };
          }
          imported.characters++;
        }

        // Adopt incoming active character if local store has no characters yet
        if (
          Object.keys(store.characters).length > 0 &&
          !findCharacterKey(store.characters, store.active_character)
        ) {
          const preferred = findCharacterKey(store.characters, incoming.active_character);
          store.active_character = preferred ?? Object.keys(store.characters)[0]!;
        }
        syncActiveProfile(store);

        // Merge notes by id or (text, league)
        for (const inNote of incoming.notes) {
          const existingIdx = store.notes.findIndex(
            (n) =>
              n.id === inNote.id ||
              (n.text.toLowerCase() === inNote.text.toLowerCase() &&
                (n.league ?? "").toLowerCase() === (inNote.league ?? "").toLowerCase()),
          );
          if (existingIdx >= 0) {
            const existing = store.notes[existingIdx]!;
            if (timestampSortKey(inNote.updated_at) > timestampSortKey(existing.updated_at)) {
              store.notes[existingIdx] = inNote;
              imported.notes++;
            } else {
              skipped_duplicates++;
            }
          } else {
            store.notes.push(inNote);
            imported.notes++;
          }
        }
        store.notes = enforceLruCap(store.notes, MAX_MEMORY_NOTES).notes;

        // Merge crafts by id
        for (const inCraft of incoming.crafts) {
          const existingIdx = store.crafts.findIndex((c) => c.id === inCraft.id);
          if (existingIdx >= 0) {
            const existing = store.crafts[existingIdx]!;
            if (timestampSortKey(inCraft.updated_at) > timestampSortKey(existing.updated_at)) {
              store.crafts[existingIdx] = inCraft;
              imported.crafts++;
            } else {
              skipped_duplicates++;
            }
          } else {
            store.crafts.push(inCraft);
            imported.crafts++;
          }
        }
        store.crafts = enforceCraftCap(store.crafts, MAX_MEMORY_CRAFTS).crafts;

        // Merge upgrades by id
        const existingUpgradeIds = new Set(store.upgrades.map((u) => u.id));
        for (const inUpgrade of incoming.upgrades) {
          if (existingUpgradeIds.has(inUpgrade.id)) {
            skipped_duplicates++;
            continue;
          }
          store.upgrades.push(inUpgrade);
          existingUpgradeIds.add(inUpgrade.id);
          imported.upgrades++;
        }
        store.upgrades = enforceUpgradeCap(store.upgrades, MAX_MEMORY_UPGRADES).upgrades;

        savePlayerMemory(store, opts);

        return {
          action: "import" as const,
          imported,
          skipped_duplicates,
          active_character: store.active_character,
          counts: {
            characters: Object.keys(store.characters).length,
            notes: store.notes.length,
            crafts: store.crafts.length,
            upgrades: store.upgrades.length,
          },
          path: file,
        };
      });
    }

    case "set_constraints": {
      const store = loadPlayerMemory(opts);
      const requestedChar =
        typeof input.character === "string" && input.character.trim()
          ? sanitizeCharacterName(input.character)
          : "";
      const targetChar = requestedChar
        ? (findCharacterKey(store.characters, requestedChar) ?? requestedChar)
        : store.active_character;

      let rawConstraints: Record<string, unknown>;
      if (input.constraints && typeof input.constraints === "object" && !Array.isArray(input.constraints)) {
        rawConstraints = input.constraints as Record<string, unknown>;
      } else {
        rawConstraints = {};
        if (input.locked_gems !== undefined) rawConstraints.locked_gems = input.locked_gems;
        if (input.locked_slots !== undefined) rawConstraints.locked_slots = input.locked_slots;
        if (input.min_rarity_pct !== undefined) rawConstraints.min_rarity_pct = input.min_rarity_pct;
        if (input.banned_base_types !== undefined) rawConstraints.banned_base_types = input.banned_base_types;
        if (input.min_armour !== undefined) rawConstraints.min_armour = input.min_armour;
        if (input.min_life !== undefined) rawConstraints.min_life = input.min_life;
        if (input.min_ele_overcap_pct !== undefined) rawConstraints.min_ele_overcap_pct = input.min_ele_overcap_pct;
        if (input.never_divine !== undefined) rawConstraints.never_divine = input.never_divine;
        if (input.notes !== undefined) rawConstraints.notes = input.notes;
      }

      const validated = validateBuildConstraints(rawConstraints);
      const toSave =
        input.merge === true
          ? mergeBuildConstraints(loadBuildConstraints(targetChar, opts), validated)
          : validated;
      const saved = saveBuildConstraints(toSave, targetChar, opts);

      return {
        action: "set_constraints",
        character: saved.character,
        active_character: store.active_character,
        constraints: saved.constraints,
        path: saved.path,
      };
    }

    case "get_constraints": {
      const store = loadPlayerMemory(opts);
      const requestedChar =
        typeof input.character === "string" && input.character.trim()
          ? sanitizeCharacterName(input.character)
          : "";
      const targetChar = requestedChar
        ? (findCharacterKey(store.characters, requestedChar) ?? requestedChar)
        : store.active_character;
      const loaded = loadBuildConstraints(targetChar, opts);

      return {
        action: "get_constraints",
        character: targetChar,
        active_character: store.active_character,
        has_constraints: Boolean(loaded),
        constraints: loaded ?? {},
        path: getBuildConstraintsPath(opts.memoryPath),
      };
    }

    case "clear_constraints": {
      const store = loadPlayerMemory(opts);
      const requestedChar =
        typeof input.character === "string" && input.character.trim()
          ? sanitizeCharacterName(input.character)
          : "";
      const targetChar = requestedChar
        ? (findCharacterKey(store.characters, requestedChar) ?? requestedChar)
        : store.active_character;
      const res = clearBuildConstraints(targetChar, opts);

      return {
        action: "clear_constraints",
        character: res.character,
        active_character: store.active_character,
        cleared: res.cleared,
        path: res.path,
      };
    }

    default:
      throw new Error(
        `Invalid memory action "${String((input as { action?: unknown }).action)}" (expected "get" | "set_profile" | "remember" | "forget" | "clear" | "switch_character" | "list_characters" | "record_craft" | "record_upgrade" | "export" | "import" | "set_constraints" | "get_constraints" | "clear_constraints")`,
      );
  }
}
