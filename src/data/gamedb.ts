import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { POE2_BOSS_STATS_1_0, type BossStats } from "./boss-stats-1.0.js";
import { POE2_BOSSES_1_0 } from "./bosses-1.0.js";
import { loadEntitiesPack10 } from "./entities.js";
import { getUserDataDir } from "./pools.js";

export interface KeywordEntry {
  id: string;
  name: string;
  description: string;
}

export interface AscendancyNodeEntry {
  id: number;
  name: string;
  stats: string[];
}

export interface AscendancyEntry {
  name: string;
  baseClass: string | null;
  startNodeId: number | null;
  notables: AscendancyNodeEntry[];
  smallNodes: AscendancyNodeEntry[];
}

export interface GemLevelSnapshot {
  levelReq?: number;
  manaCost?: number;
  lifeCost?: number;
  esCost?: number;
  manaPerMin?: number;
  lifePctCost?: number;
  critChance?: number;
  spiritCost?: number;
  baseMultiplier?: number;
  attackSpeedMultiplier?: number;
  additionalAttackTime?: number;
  damageEffectiveness?: number;
  manaMultiplier?: number;
  cooldown?: number;
  reservationMultiplier?: number;
  stats?: Record<string, number>;
}

export interface GemScalingEntry {
  name: string;
  gemId: string;
  grantedEffectId?: string;
  kind: "active" | "support" | "spirit";
  gemType?: string;
  tags: string[];
  tagString?: string;
  req: { str: number; dex: number; int: number };
  tier?: number;
  naturalMaxLevel?: number;
  castTime?: number;
  critChance?: number;
  spiritCost?: number;
  weaponTypes?: string[];
  weaponRequirements?: string;
  baseEffectiveness?: number;
  incrementalEffectiveness?: number;
  constantStats?: Record<string, number>;
  qualityStats?: Array<{ stat: string; perQuality: number }>;
  description?: string;
  levels: Record<string, GemLevelSnapshot>;
}

export interface SpectreEntry {
  id: string;
  name: string;
  spiritCost: number;
  isMinion?: boolean;
  companionReservation?: number;
  lifeMult?: number;
  damageMult?: number;
  damageSpread?: number;
  armour?: number;
  evasion?: number;
  energyShield?: number;
  resists: { fire: number; cold: number; lightning: number; chaos: number };
  attackTime?: number;
  attackRange?: number;
  critChance?: number;
  movementSpeed?: number;
  category?: string;
  tags: string[];
  spawnAreas: string[];
  skills: string[];
  skillNames?: string[];
  damageTypes?: string[];
}

export type ExtendedModSource =
  | "desecrated"
  | "rune"
  | "jewel"
  | "flask"
  | "charm"
  | "charm_empowerment"
  | "essence"
  | "waystone";

export interface ExtendedModEntry {
  id: string;
  source: ExtendedModSource;
  name?: string;
  affix?: string;
  type?: string;
  text: string;
  lines?: string[];
  slots?: string[];
  tags?: string[];
  level?: number;
  limit?: number;
  group?: string;
  bySlot?: Record<string, string>;
}

export interface BossSkillEntry {
  name: string;
  damageType: string;
  damageElements: string[];
  penetration?: Record<string, number>;
  speedMs?: number;
  critChance?: number;
  uberDamageMultiplier?: number;
  flags?: string[];
  tooltip?: string;
}

export interface WorldAreaEntry {
  id: string;
  name: string;
  baseName: string;
  act?: number;
  level: number;
  isMap: boolean;
  isHideout: boolean;
  tags?: string[];
  description?: string;
}

export interface VaalEnchantSlotEntry {
  id: string;
  mod: string;
  weight: number;
  group: string;
  tags: string[];
}

export interface VaalEnchantModEntry {
  id: string;
  mod: string;
  group: string;
  slots: string[];
  weights: Record<string, number>;
  tags: string[];
}

export interface AnointRecipeEntry {
  nodeId: number;
  name: string;
  stats: string[];
  emotions: string[];
  emotionsShort: string[];
  provenance: string;
}

export interface GameDbPack10 {
  version: "1_0";
  source: {
    license: string;
    pob: string;
    files: string[];
    generated: string;
  };
  keywords: Record<string, KeywordEntry>;
  ascendancies: Record<string, AscendancyEntry>;
  gem_scaling: GemScalingEntry[];
  spectres: SpectreEntry[];
  mods_extended: ExtendedModEntry[];
  vaal_enchants: {
    bySlot: Record<string, VaalEnchantSlotEntry[]>;
    mods: VaalEnchantModEntry[];
  };
  anoints: Record<string, AnointRecipeEntry>;
  boss_skills: BossSkillEntry[];
  world_areas: WorldAreaEntry[];
  renamed_bases: Record<string, string>;
}

export interface KeywordLookupResult {
  keyword: KeywordEntry | null;
  matches: KeywordEntry[];
}

export interface RenamedBaseResult {
  oldName: string;
  newName: string;
  changed: boolean;
}

export interface GameDbSearchResult {
  query: string;
  keywords: KeywordEntry[];
  ascendancies: Array<{ ascendancy: string; node?: AscendancyNodeEntry; baseClass?: string | null }>;
  gems: GemScalingEntry[];
  spectres: SpectreEntry[];
  mods_extended: ExtendedModEntry[];
  vaal_enchants: VaalEnchantModEntry[];
  anoints: AnointRecipeEntry[];
  boss_skills: BossSkillEntry[];
  totalMatches: number;
  elapsedMs: number;
}

export interface AscendancyLookupResult {
  ascendancy: AscendancyEntry | null;
  matchedNotables: Array<{ ascendancy: string; node: AscendancyNodeEntry }>;
  matches: string[];
}

export interface GemScalingLookupResult {
  gem: GemScalingEntry | null;
  matches: GemScalingEntry[];
}

export interface VaalEnchantSearchResult {
  query: string;
  resolvedSlot: string | null;
  results: Array<{
    id: string;
    mod: string;
    weight?: number;
    slot?: string;
    slots?: string[];
    group: string;
    tags: string[];
  }>;
}

export interface AnointLookupResult {
  recipe: AnointRecipeEntry | null;
  matches: AnointRecipeEntry[];
}

export interface BossEntityLookupResult {
  id: string;
  name: string;
  arena: string | null;
  arenaId: string | null;
  level: number | null;
  base_life: number | null;
  base_energy_shield: number | null;
  life_multiplier: number | null;
  phase_threshold: number | null;
  damage_types: BossStats["damage_types"];
  summary: string | null;
  rules: string[];
  drops: string[];
  key_items: string[];
  sources: string[];
  caveat?: string;
}

interface IndexedText<T> {
  item: T;
  primary: string;
  haystack: string;
}

interface GameDbIndex {
  pack: GameDbPack10;
  ascLower: Map<string, AscendancyEntry>;
  gemByNameLower: Map<string, GemScalingEntry[]>;
  anointLower: Map<string, AnointRecipeEntry>;
  keywordByIdLower: Map<string, KeywordEntry>;
  keywordByNameLower: Map<string, KeywordEntry[]>;
  keywordSearch: IndexedText<KeywordEntry>[];
  ascNotableSearch: Array<{ ascendancy: string; baseClass: string | null; node: AscendancyNodeEntry; nameL: string; statsL: string }>;
  gemSearch: IndexedText<GemScalingEntry>[];
  spectreSearch: IndexedText<SpectreEntry>[];
  modExtSearch: Array<{ item: ExtendedModEntry; sourceL: string; primary: string; haystack: string; slotsL: string[] }>;
  vaalSearch: IndexedText<VaalEnchantModEntry>[];
  anointSearch: IndexedText<AnointRecipeEntry>[];
  bossSkillSearch: IndexedText<BossSkillEntry>[];
  worldAreaSearch: IndexedText<WorldAreaEntry>[];
  renamedLower: Map<string, { oldName: string; newName: string }>;
}

const cache = new Map<string, GameDbIndex>();
let resolvedDefaultPath: string | null = null;

export function clearGameDbCache(): void {
  cache.clear();
  resolvedDefaultPath = null;
}

function resolveGameDbPath(dataPath?: string): string {
  const explicit = dataPath?.trim();
  const envPath = process.env.EXILE_MCP_GAMEDB_PATH?.trim();
  if (!explicit && !envPath && resolvedDefaultPath) {
    return resolvedDefaultPath;
  }
  const userPack = join(getUserDataDir(), "gamedb-1.0.json.gz");
  const candidates = [
    explicit,
    envPath,
    existsSync(userPack) ? userPack : undefined,
    fileURLToPath(new URL("../../data/gamedb-1.0.json.gz", import.meta.url)),
    resolve(process.cwd(), "data/gamedb-1.0.json.gz"),
    resolve(process.cwd(), "packages/exile-mcp/data/gamedb-1.0.json.gz"),
  ].filter((p): p is string => Boolean(p));

  const found = candidates.find((p) => existsSync(p));
  if (!found) {
    throw new Error(
      `Bundled GameDB pack "gamedb-1.0.json.gz" not found. Run "node scripts/build-gamedb-1.0.mjs". Checked: ${candidates.join(", ")}.`,
    );
  }
  if (!explicit && !envPath) resolvedDefaultPath = found;
  return found;
}

/**
 * PoE 1-only boss names inherited from upstream PoB1 `Data/BossSkills.lua`.
 * Applied at index time as defense-in-depth for custom/older `gamedb-1.0.json.gz` packs.
 */
const POE1_ONLY_BOSS_SKILL_RE =
  /\b(shaper|sirus|maven|eater(?:\s+of\s+worlds)?|(?:searing\s+)?exarch|cortex|uber\s+elder|elder|aul|venarius|black\s+star|infinite\s+hunger|synthesis)\b/i;

function getGameDbIndex(dataPath?: string): GameDbIndex {
  const filePath = resolveGameDbPath(dataPath);
  const existing = cache.get(filePath);
  if (existing) return existing;

  const rawPack = JSON.parse(gunzipSync(readFileSync(filePath)).toString("utf8")) as GameDbPack10;
  const keywords = rawPack.keywords ?? {};
  const modsExtended = rawPack.mods_extended ?? [];
  const bossSkills = (rawPack.boss_skills ?? []).filter((b) => !POE1_ONLY_BOSS_SKILL_RE.test(b.name));
  const worldAreas = rawPack.world_areas ?? [];
  const renamedBases = rawPack.renamed_bases ?? {};
  const pack: GameDbPack10 = { ...rawPack, boss_skills: bossSkills };

  const ascLower = new Map<string, AscendancyEntry>();
  const ascNotableSearch: GameDbIndex["ascNotableSearch"] = [];
  for (const entry of Object.values(pack.ascendancies)) {
    ascLower.set(entry.name.toLowerCase(), entry);
    for (const node of entry.notables) {
      ascNotableSearch.push({
        ascendancy: entry.name,
        baseClass: entry.baseClass,
        node,
        nameL: node.name.toLowerCase(),
        statsL: node.stats.join(" ").toLowerCase(),
      });
    }
  }

  const gemByNameLower = new Map<string, GemScalingEntry[]>();
  const gemSearch: IndexedText<GemScalingEntry>[] = [];
  for (const gem of pack.gem_scaling) {
    const key = gem.name.toLowerCase();
    const list = gemByNameLower.get(key);
    if (list) list.push(gem);
    else gemByNameLower.set(key, [gem]);
    gemSearch.push({
      item: gem,
      primary: key,
      haystack: `${key} ${(gem.grantedEffectId || "").toLowerCase()} ${gem.tags.join(" ")} ${(gem.tagString || "").toLowerCase()} ${(gem.description || "").toLowerCase()}`,
    });
  }

  const anointLower = new Map<string, AnointRecipeEntry>();
  const anointSearch: IndexedText<AnointRecipeEntry>[] = [];
  for (const entry of Object.values(pack.anoints)) {
    const nameL = entry.name.toLowerCase();
    anointLower.set(nameL, entry);
    anointSearch.push({
      item: entry,
      primary: nameL,
      haystack: `${nameL} ${entry.stats.join(" ").toLowerCase()} ${entry.emotionsShort.join(" ").toLowerCase()}`,
    });
  }

  const keywordByIdLower = new Map<string, KeywordEntry>();
  const keywordByNameLower = new Map<string, KeywordEntry[]>();
  const keywordSearch: IndexedText<KeywordEntry>[] = [];
  for (const kw of Object.values(keywords)) {
    const idL = kw.id.toLowerCase();
    const nameL = kw.name.toLowerCase();
    keywordByIdLower.set(idL, kw);
    const list = keywordByNameLower.get(nameL);
    if (list) list.push(kw);
    else keywordByNameLower.set(nameL, [kw]);
    keywordSearch.push({
      item: kw,
      primary: nameL,
      haystack: `${idL} ${nameL} ${kw.description.toLowerCase()}`,
    });
  }

  const spectreSearch: IndexedText<SpectreEntry>[] = pack.spectres.map((s) => {
    const nameL = s.name.toLowerCase();
    return {
      item: s,
      primary: nameL,
      haystack: `${nameL} ${(s.category || "").toLowerCase()} ${s.tags.join(" ").toLowerCase()} ${(s.damageTypes || []).join(" ")} ${(s.skillNames || []).join(" ").toLowerCase()} ${s.skills.join(" ").toLowerCase()} ${s.spawnAreas.join(" ").toLowerCase()}`,
    };
  });

  const modExtSearch: GameDbIndex["modExtSearch"] = modsExtended.map((m) => {
    const primary = `${m.name || ""} ${m.affix || ""}`.trim().toLowerCase();
    const slotsL = (m.slots || []).map((s) => s.toLowerCase());
    return {
      item: m,
      sourceL: m.source.toLowerCase(),
      primary,
      slotsL,
      haystack: `${m.source} ${primary} ${(m.type || "").toLowerCase()} ${m.text.toLowerCase()} ${(m.tags || []).join(" ").toLowerCase()} ${slotsL.join(" ")} ${(m.group || "").toLowerCase()}`,
    };
  });

  const vaalSearch: IndexedText<VaalEnchantModEntry>[] = pack.vaal_enchants.mods.map((m) => ({
    item: m,
    primary: m.mod.toLowerCase(),
    haystack: `${m.mod.toLowerCase()} ${m.group.toLowerCase()} ${m.tags.join(" ").toLowerCase()} ${m.slots.join(" ").toLowerCase()}`,
  }));

  const bossSkillSearch: IndexedText<BossSkillEntry>[] = bossSkills.map((b) => {
    const nameL = b.name.toLowerCase();
    return {
      item: b,
      primary: nameL,
      haystack: `${nameL} ${b.damageType.toLowerCase()} ${b.damageElements.join(" ").toLowerCase()} ${(b.flags || []).join(" ").toLowerCase()} ${(b.tooltip || "").toLowerCase()}`,
    };
  });

  const worldAreaSearch: IndexedText<WorldAreaEntry>[] = worldAreas.map((a) => {
    const nameL = a.name.toLowerCase();
    return {
      item: a,
      primary: nameL,
      haystack: `${a.id.toLowerCase()} ${nameL} ${a.baseName.toLowerCase()} ${(a.tags || []).join(" ").toLowerCase()} ${(a.description || "").toLowerCase()}`,
    };
  });

  const renamedLower = new Map<string, { oldName: string; newName: string }>();
  for (const [oldName, newName] of Object.entries(renamedBases)) {
    renamedLower.set(oldName.toLowerCase(), { oldName, newName });
  }

  const indexed: GameDbIndex = {
    pack,
    ascLower,
    gemByNameLower,
    anointLower,
    keywordByIdLower,
    keywordByNameLower,
    keywordSearch,
    ascNotableSearch,
    gemSearch,
    spectreSearch,
    modExtSearch,
    vaalSearch,
    anointSearch,
    bossSkillSearch,
    worldAreaSearch,
    renamedLower,
  };
  cache.set(filePath, indexed);
  return indexed;
}

/** Lazy-loads and caches `data/gamedb-1.0.json.gz`. */
export function loadGameDb(dataPath?: string): GameDbPack10 {
  return getGameDbIndex(dataPath).pack;
}

/**
 * Looks up a PoE2 ascendancy by name (returning all its notables & small nodes)
 * or searches across ascendancy notable names and stats.
 */
export function lookupAscendancy(query: string, dataPath?: string): AscendancyLookupResult {
  const q = query.trim().toLowerCase();
  const { pack, ascLower } = getGameDbIndex(dataPath);
  if (!q) {
    return { ascendancy: null, matchedNotables: [], matches: Object.keys(pack.ascendancies) };
  }

  const exact = ascLower.get(q);
  if (exact) {
    return {
      ascendancy: exact,
      matchedNotables: exact.notables.map((node) => ({ ascendancy: exact.name, node })),
      matches: [exact.name],
    };
  }

  const ascMatches: AscendancyEntry[] = [];
  for (const [k, entry] of ascLower.entries()) {
    if (k.includes(q) || (entry.baseClass && entry.baseClass.toLowerCase().includes(q))) {
      ascMatches.push(entry);
    }
  }

  const matchedNotables: Array<{ ascendancy: string; node: AscendancyNodeEntry }> = [];
  for (const entry of Object.values(pack.ascendancies)) {
    for (const node of entry.notables) {
      if (
        node.name.toLowerCase().includes(q) ||
        node.stats.some((s) => s.toLowerCase().includes(q))
      ) {
        matchedNotables.push({ ascendancy: entry.name, node });
      }
    }
  }

  if (ascMatches.length > 0) {
    return {
      ascendancy: ascMatches[0]!,
      matchedNotables:
        matchedNotables.length > 0
          ? matchedNotables
          : ascMatches[0]!.notables.map((node) => ({ ascendancy: ascMatches[0]!.name, node })),
      matches: ascMatches.map((a) => a.name),
    };
  }

  if (matchedNotables.length > 0) {
    const firstAsc = pack.ascendancies[matchedNotables[0]!.ascendancy] ?? null;
    const uniqueAscs = [...new Set(matchedNotables.map((m) => m.ascendancy))];
    return { ascendancy: firstAsc, matchedNotables, matches: uniqueAscs };
  }

  return { ascendancy: null, matchedNotables: [], matches: [] };
}

function gemPreferenceScore(gem: GemScalingEntry): number {
  let score = 0;
  if (gem.kind === "active") score += 3;
  else if (gem.kind === "spirit") score += 2;
  if (Object.keys(gem.levels).length >= 3) score += 2;
  if (gem.levels["20"]) score += 1;
  return score;
}

/**
 * Looks up active, spirit, or support gem scaling snapshots (levels 1, 5, 10, 15, 18-22, 24, 26, 28, 30).
 */
export function lookupGemScaling(query: string, dataPath?: string): GemScalingLookupResult {
  const q = query.trim().toLowerCase();
  const { pack, gemByNameLower } = getGameDbIndex(dataPath);
  if (!q) return { gem: null, matches: [] };

  const exactList = gemByNameLower.get(q);
  if (exactList && exactList.length > 0) {
    const sorted = [...exactList].sort((a, b) => gemPreferenceScore(b) - gemPreferenceScore(a));
    return { gem: sorted[0]!, matches: sorted };
  }

  const tokens = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ gem: GemScalingEntry; rank: number }> = [];
  for (const gem of pack.gem_scaling) {
    const nameL = gem.name.toLowerCase();
    const effectL = (gem.grantedEffectId || "").toLowerCase();
    let rank = 0;
    if (nameL.startsWith(q)) rank = 100;
    else if (nameL.includes(q)) rank = 70;
    else if (tokens.length > 1 && tokens.every((t) => nameL.includes(t))) rank = 50;
    else if (effectL.includes(q)) rank = 30;
    else if (gem.tags.some((t) => t === q) || (gem.tagString || "").toLowerCase().includes(q)) rank = 20;
    if (rank > 0) {
      scored.push({ gem, rank: rank + gemPreferenceScore(gem) });
    }
  }

  scored.sort((a, b) => b.rank - a.rank || a.gem.name.localeCompare(b.gem.name));
  const matches = scored.slice(0, 12).map((s) => s.gem);
  return { gem: matches[0] ?? null, matches };
}

function clampLimit(value: number | undefined, fallback: number, max: number): number {
  const safe = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.max(1, Math.min(max, Math.trunc(safe)));
}

/**
 * Searches Bind Spectre monsters with exact numeric Spirit reservation costs.
 */
export function searchSpectres(
  query: string,
  opts: { maxSpirit?: number; limit?: number; dataPath?: string } = {},
): SpectreEntry[] {
  const { pack } = getGameDbIndex(opts.dataPath);
  const q = query.trim().toLowerCase();
  const maxSpirit = typeof opts.maxSpirit === "number" && Number.isFinite(opts.maxSpirit) ? opts.maxSpirit : Infinity;
  const limit = clampLimit(opts.limit, 25, 200);
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];

  const matched: Array<{ entry: SpectreEntry; rank: number }> = [];
  for (const s of pack.spectres) {
    if (s.spiritCost > maxSpirit) continue;
    if (!q) {
      matched.push({ entry: s, rank: 10 });
      continue;
    }
    const nameL = s.name.toLowerCase();
    const catL = (s.category || "").toLowerCase();
    const areaHit = s.spawnAreas.some((a) => a.toLowerCase().includes(q));
    const tagHit = s.tags.some((t) => t.toLowerCase().includes(q));
    const skillHit = s.skills.some((sk) => sk.toLowerCase().includes(q));
    let rank = 0;
    if (nameL === q) rank = 100;
    else if (nameL.startsWith(q)) rank = 80;
    else if (nameL.includes(q)) rank = 60;
    else if (tokens.length > 1 && tokens.every((t) => nameL.includes(t) || catL.includes(t))) rank = 50;
    else if (catL.includes(q)) rank = 35;
    else if (areaHit) rank = 25;
    else if (tagHit || skillHit) rank = 15;
    if (rank > 0) matched.push({ entry: s, rank });
  }

  matched.sort((a, b) => b.rank - a.rank || a.entry.spiritCost - b.entry.spiritCost || a.entry.name.localeCompare(b.entry.name));
  return matched.slice(0, limit).map((m) => m.entry);
}

const SLOT_ALIASES: Record<string, string> = {
  ring: "ring",
  rings: "ring",
  amulet: "amulet",
  amulets: "amulet",
  belt: "belt",
  belts: "belt",
  helm: "helmet",
  helmet: "helmet",
  helmets: "helmet",
  body: "body_armour",
  chest: "body_armour",
  "body armour": "body_armour",
  "body armor": "body_armour",
  body_armour: "body_armour",
  boot: "boots",
  boots: "boots",
  glove: "gloves",
  gloves: "gloves",
  bow: "bow",
  bows: "bow",
  crossbow: "crossbow",
  crossbows: "crossbow",
  wand: "wand",
  wands: "wand",
  staff: "staff",
  staves: "staff",
  quarterstaff: "warstaff",
  warstaff: "warstaff",
  sceptre: "sceptre",
  scepter: "sceptre",
  focus: "focus",
  shield: "shield",
  shields: "shield",
  quiver: "quiver",
  quivers: "quiver",
  jewel: "jewel",
  jewels: "jewel",
  mace: "mace",
  sword: "sword",
  axe: "axe",
  dagger: "dagger",
  claw: "claw",
  claws: "claw",
  flail: "flail",
  spear: "spear",
  talisman: "talisman",
  talismans: "talisman",
  weapon: "weapon",
  weapons: "weapon",
  "1h": "one_hand_weapon",
  "one hand": "one_hand_weapon",
  one_hand_weapon: "one_hand_weapon",
  "2h": "two_hand_weapon",
  "two hand": "two_hand_weapon",
  two_hand_weapon: "two_hand_weapon",
  armour: "armour",
  armor: "armour",
};

const SLOT_PARENTS: Record<string, string[]> = {
  helmet: ["armour"],
  body_armour: ["armour"],
  gloves: ["armour"],
  boots: ["armour"],
  shield: ["armour"],
  bow: ["weapon", "two_hand_weapon"],
  crossbow: ["weapon", "two_hand_weapon"],
  warstaff: ["weapon", "two_hand_weapon"],
  mace: ["weapon"],
  sword: ["weapon"],
  axe: ["weapon"],
  dagger: ["weapon", "one_hand_weapon"],
  claw: ["weapon", "one_hand_weapon"],
  flail: ["weapon", "one_hand_weapon"],
  spear: ["weapon", "one_hand_weapon"],
  talisman: ["weapon", "two_hand_weapon"],
  wand: ["weapon"],
  staff: ["weapon"],
  sceptre: ["weapon"],
};

/**
 * Searches Vaal corrupted implicit/enchant pools by item slot (e.g. `"ring"`, `"body armour"`)
 * or by free-text query across mod lines and tags.
 */
export function searchVaalEnchants(
  slotOrQuery: string,
  limit = 50,
  dataPath?: string,
): VaalEnchantSearchResult {
  const { pack } = getGameDbIndex(dataPath);
  const rawQ = slotOrQuery.trim();
  const q = rawQ.toLowerCase().replace(/\s+/g, " ");
  const cap = clampLimit(limit, 50, 200);

  const normalizedSlot = q.replace(/[\s-]+/g, "_");
  const resolvedSlot =
    SLOT_ALIASES[q] ??
    SLOT_ALIASES[normalizedSlot] ??
    (pack.vaal_enchants.bySlot[normalizedSlot] ? normalizedSlot : null);

  const slotsToCheck = resolvedSlot
    ? [resolvedSlot, ...(SLOT_PARENTS[resolvedSlot] ?? [])].filter((sl) => Boolean(pack.vaal_enchants.bySlot[sl]))
    : [];

  if (resolvedSlot && slotsToCheck.length > 0) {
    const seen = new Set<string>();
    const results: VaalEnchantSearchResult["results"] = [];
    for (const sl of slotsToCheck) {
      for (const m of pack.vaal_enchants.bySlot[sl] ?? []) {
        if (seen.has(m.id)) continue;
        seen.add(m.id);
        results.push({
          id: m.id,
          mod: m.mod,
          weight: m.weight,
          slot: sl,
          group: m.group,
          tags: m.tags,
        });
      }
    }
    return { query: rawQ, resolvedSlot, results: results.slice(0, cap) };
  }

  if (!q) {
    return {
      query: rawQ,
      resolvedSlot: null,
      results: pack.vaal_enchants.mods.slice(0, cap).map((m) => ({
        id: m.id,
        mod: m.mod,
        slots: m.slots,
        group: m.group,
        tags: m.tags,
      })),
    };
  }

  const hits = pack.vaal_enchants.mods
    .filter(
      (m) =>
        m.mod.toLowerCase().includes(q) ||
        m.group.toLowerCase().includes(q) ||
        m.tags.some((t) => t.toLowerCase().includes(q)) ||
        m.slots.some((s) => s.toLowerCase().includes(normalizedSlot)),
    )
    .slice(0, cap)
    .map((m) => ({
      id: m.id,
      mod: m.mod,
      slots: m.slots,
      group: m.group,
      tags: m.tags,
    }));

  return { query: rawQ, resolvedSlot: null, results: hits };
}

/**
 * Looks up the 3 Liquid Emotions anoint recipe and notable stats for a passive notable.
 */
export function lookupAnointRecipe(notableQuery: string, dataPath?: string): AnointLookupResult {
  const { pack, anointLower } = getGameDbIndex(dataPath);
  const q = notableQuery.trim().toLowerCase();
  if (!q) return { recipe: null, matches: [] };

  const exact = anointLower.get(q);
  if (exact) return { recipe: exact, matches: [exact] };

  const matches: Array<{ entry: AnointRecipeEntry; rank: number }> = [];
  for (const entry of Object.values(pack.anoints)) {
    const nameL = entry.name.toLowerCase();
    let rank = 0;
    if (nameL.startsWith(q)) rank = 100;
    else if (nameL.includes(q)) rank = 70;
    else if (entry.stats.some((s) => s.toLowerCase().includes(q))) rank = 30;
    else if (entry.emotionsShort.some((e) => e.toLowerCase() === q)) rank = 15;
    if (rank > 0) matches.push({ entry, rank });
  }

  matches.sort((a, b) => b.rank - a.rank || a.entry.name.localeCompare(b.entry.name));
  const out = matches.slice(0, 15).map((m) => m.entry);
  return { recipe: out[0] ?? null, matches: out };
}

const BOSS_DROP_RE = /Named drops?:\s*([^.]+)/i;
const BOSS_KEY_RE = /\b(Origin Core|Origin Spark|Origin Cradle|Ancient Crisis Fragment|Faded Crisis Fragment|Weathered Crisis Fragment|Breachlord Sac|Raven's Reflection|Call of the Shadows|Triskelion Reforged|Kulemak's Invitation|Sevira's (?:First|Second|Third )?Signets?)\b/gi;

const stripLeadingThe = (s: string): string => s.trim().toLowerCase().replace(/^the\s+/, "");

/**
 * Looks up a PoE2 1.0 pinnacle / endgame boss combining `bosses-1.0.ts`, `boss-stats-1.0.ts`,
 * and bundled `entities-1.0.json.gz` arena/key metadata.
 */
export function lookupBossEntity(query: string): BossEntityLookupResult | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const normQ = stripLeadingThe(q);

  // Match boss stats first (preferring exact matches, then longest alias/name substring matches
  // so "The Arbiter of Ash" never collides with Arbiter of Divinity's shorter "arbiter" alias).
  const statMatch =
    POE2_BOSS_STATS_1_0.find((b) => {
      const idL = b.id.toLowerCase();
      const nameL = b.name.toLowerCase();
      return (
        idL === q ||
        idL === normQ ||
        nameL === q ||
        stripLeadingThe(nameL) === normQ ||
        b.aliases.some((a) => {
          const al = a.toLowerCase();
          return al === q || stripLeadingThe(al) === normQ;
        })
      );
    }) ??
    POE2_BOSS_STATS_1_0.map((b) => {
      const idL = b.id.toLowerCase();
      const nameNorm = stripLeadingThe(b.name);
      let score = 0;
      if (nameNorm.includes(normQ)) score = Math.max(score, 200 + normQ.length);
      if (normQ.includes(nameNorm)) score = Math.max(score, 150 + nameNorm.length);
      if (idL.includes(normQ)) score = Math.max(score, 120 + normQ.length);
      for (const a of b.aliases) {
        const an = stripLeadingThe(a);
        if (an.includes(normQ)) score = Math.max(score, 100 + normQ.length);
        else if (normQ.includes(an)) score = Math.max(score, 50 + an.length);
      }
      return { b, score };
    })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)[0]?.b;

  // Match mechanic entry from bosses-1.0.ts, prioritizing direct id/topic/alias/keyword hits
  // for the resolved statMatch BEFORE ever falling back to cross-references inside `rules`
  // (e.g. Arbiter of Divinity's unlock rule mentions "defeat the Arbiter of Ash").
  const mechByStat = statMatch
    ? POE2_BOSSES_1_0.find(
        (m) =>
          m.id.toLowerCase().includes(statMatch.id.toLowerCase()) ||
          stripLeadingThe(m.topic).includes(stripLeadingThe(statMatch.name)) ||
          m.keywords.some((k) => stripLeadingThe(k) === stripLeadingThe(statMatch.name)) ||
          (m.aliases ?? []).some((a) => {
            const an = stripLeadingThe(a);
            return an === statMatch.id.toLowerCase() || an === stripLeadingThe(statMatch.name);
          }),
      )
    : undefined;

  const mechByQuery = POE2_BOSSES_1_0.find(
    (m) =>
      m.id.toLowerCase().includes(normQ) ||
      stripLeadingThe(m.topic).includes(normQ) ||
      (m.aliases ?? []).some((a) => {
        const an = stripLeadingThe(a);
        return an === normQ || an.includes(normQ);
      }) ||
      m.keywords.some((k) => stripLeadingThe(k).includes(normQ)),
  );

  const mechMatch = mechByStat ?? mechByQuery;

  // Also check entities-1.0.json.gz areas/keyItems for bosses like Olroth
  let entityArea: { id: string; n: string; lv: number; b: string[] } | undefined;
  let entityKeyItems: string[] = [];
  try {
    const entities = loadEntitiesPack10();
    const matchEntityArea = (needle: string) =>
      entities.areas.find(
        (a) =>
          a.b.some((bn) => stripLeadingThe(bn).includes(needle)) ||
          stripLeadingThe(a.n).includes(needle) ||
          a.bm.some((bm) => bm.toLowerCase().includes(needle)),
      );
    entityArea =
      (statMatch ? matchEntityArea(stripLeadingThe(statMatch.name)) : undefined) ??
      matchEntityArea(normQ);
    entityKeyItems = entities.keyItems
      .filter((k) => stripLeadingThe(k.n).includes(normQ) || (k.x || "").toLowerCase().includes(normQ))
      .map((k) => k.n)
      .slice(0, 8);
  } catch {
    // optional enrichment
  }

  // Special check for bosses mentioned inside rules (e.g., Olroth -> The Aberration)
  const ruleMech =
    mechMatch ??
    POE2_BOSSES_1_0.find((m) => m.rules.some((r) => r.toLowerCase().includes(normQ)));

  if (!statMatch && !ruleMech && !entityArea) return null;

  const rules = ruleMech?.rules ?? [];
  const drops: string[] = [];
  const keyItems = new Set<string>(entityKeyItems);
  for (const r of rules) {
    const dropMatch = r.match(BOSS_DROP_RE);
    if (dropMatch && dropMatch[1]) {
      drops.push(dropMatch[1].trim());
    }
    for (const km of r.matchAll(BOSS_KEY_RE)) {
      keyItems.add(km[1]!);
    }
  }

  const sources = [...new Set([...(statMatch?.sources ?? []), ...(ruleMech?.sources ?? [])])];

  return {
    id: statMatch?.id ?? entityArea?.id ?? ruleMech?.id ?? q,
    name: statMatch?.name ?? entityArea?.b[0] ?? ruleMech?.topic ?? query.trim(),
    arena: statMatch?.export?.area_name ?? entityArea?.n ?? null,
    arenaId: statMatch?.export?.area_id ?? entityArea?.id ?? null,
    level: statMatch?.level ?? entityArea?.lv ?? null,
    base_life: statMatch?.base_life ?? null,
    base_energy_shield: statMatch?.base_energy_shield ?? null,
    life_multiplier: statMatch?.life_multiplier ?? null,
    phase_threshold: statMatch?.phase_threshold ?? null,
    damage_types: statMatch?.damage_types ?? [],
    summary: ruleMech?.summary ?? null,
    rules,
    drops,
    key_items: [...keyItems],
    sources,
    ...(statMatch?.caveat || ruleMech?.caveat ? { caveat: statMatch?.caveat ?? ruleMech?.caveat } : {}),
  };
}

const KEYWORD_ALIASES: Record<string, string> = {
  deflection: "deflect",
  "deflection rating": "deflect",
  pin: "pinned",
  electrocution: "electrocute",
  "heavy stun": "heavystun",
  "armour break": "armourbreak",
  "ailment threshold": "ailmentthreshold",
  "elemental ailment threshold": "ailmentthreshold",
  "stun threshold": "stunthreshold",
  "energy shield": "energyshield",
  "skill speed": "skillspeed",
  "crit": "critical",
  "critical hit": "critical",
};

/**
 * Looks up official in-game PoE2 keyword definitions extracted from `KeywordPopups.lua`.
 */
export function lookupKeyword(
  query: string,
  opts: { limit?: number; dataPath?: string } = {},
): KeywordLookupResult {
  const idx = getGameDbIndex(opts.dataPath);
  const rawQ = query.trim().toLowerCase();
  const limit = clampLimit(opts.limit, 10, 50);
  if (!rawQ) return { keyword: null, matches: [] };

  const aliasTarget = KEYWORD_ALIASES[rawQ];
  const exactId =
    idx.keywordByIdLower.get(rawQ) ??
    idx.keywordByIdLower.get(rawQ.replace(/[\s_-]+/g, "")) ??
    (aliasTarget ? idx.keywordByIdLower.get(aliasTarget) : undefined);

  const exactName =
    idx.keywordByNameLower.get(rawQ) ??
    (aliasTarget ? idx.keywordByNameLower.get(aliasTarget) : undefined);

  const topExact = exactId ?? exactName?.[0] ?? null;

  const scored: Array<{ entry: KeywordEntry; rank: number }> = [];
  const seen = new Set<string>();
  const pushScored = (entry: KeywordEntry, rank: number) => {
    if (seen.has(entry.id)) return;
    seen.add(entry.id);
    scored.push({ entry, rank });
  };

  if (exactId) pushScored(exactId, 200);
  if (exactName) {
    for (const e of exactName) pushScored(e, 190);
  }

  for (const row of idx.keywordSearch) {
    if (seen.has(row.item.id)) continue;
    const idL = row.item.id.toLowerCase();
    let rank = 0;
    if (row.primary.startsWith(rawQ) || idL.startsWith(rawQ)) rank = 120;
    else if (row.primary.includes(rawQ) || idL.includes(rawQ)) rank = 90;
    else if (aliasTarget && (row.primary.includes(aliasTarget) || idL.includes(aliasTarget))) rank = 85;
    else if (row.haystack.includes(rawQ)) rank = 40;
    if (rank > 0) pushScored(row.item, rank);
  }

  scored.sort((a, b) => b.rank - a.rank || a.entry.name.localeCompare(b.entry.name));
  const matches = scored.slice(0, limit).map((s) => s.entry);
  return { keyword: topExact ?? matches[0] ?? null, matches };
}

const EXTENDED_MOD_SOURCES = new Set<string>([
  "desecrated",
  "rune",
  "jewel",
  "flask",
  "charm",
  "charm_empowerment",
  "essence",
  "waystone",
]);

/**
 * Searches extended mod tables (`desecrated`, `rune`, `jewel`, `flask`, `charm`,
 * `charm_empowerment`, `essence`, `waystone`).
 */
export function searchExtendedMods(
  query: string,
  opts: { source?: ExtendedModSource | string; slot?: string; limit?: number; dataPath?: string } = {},
): ExtendedModEntry[] {
  const idx = getGameDbIndex(opts.dataPath);
  const q = query.trim().toLowerCase();
  const limit = clampLimit(opts.limit, 30, 200);
  const srcFilter = opts.source?.trim().toLowerCase() || (EXTENDED_MOD_SOURCES.has(q) ? q : "");
  const slotFilter = opts.slot?.trim().toLowerCase() || "";
  const effectiveQ = srcFilter && q === srcFilter ? "" : q;
  const tokens = effectiveQ ? effectiveQ.split(/\s+/).filter(Boolean) : [];

  const matched: Array<{ entry: ExtendedModEntry; rank: number }> = [];
  for (const row of idx.modExtSearch) {
    if (srcFilter && row.sourceL !== srcFilter) continue;
    if (slotFilter && !row.slotsL.some((s) => s === slotFilter || s.includes(slotFilter))) continue;
    if (!effectiveQ) {
      matched.push({ entry: row.item, rank: 10 });
      continue;
    }
    let rank = 0;
    if (row.primary === effectiveQ) rank = 120;
    else if (row.primary.startsWith(effectiveQ)) rank = 90;
    else if (row.primary.includes(effectiveQ)) rank = 70;
    else if (row.haystack.includes(effectiveQ)) rank = 50;
    else if (tokens.length > 1 && tokens.every((t) => row.haystack.includes(t))) rank = 35;
    if (rank > 0) matched.push({ entry: row.item, rank });
  }

  matched.sort(
    (a, b) =>
      b.rank - a.rank ||
      (b.entry.level ?? 0) - (a.entry.level ?? 0) ||
      (a.entry.name || a.entry.text).localeCompare(b.entry.name || b.entry.text),
  );
  return matched.slice(0, limit).map((m) => m.entry);
}

/**
 * Searches PoE2 boss skill presets extracted from `Data/BossSkills.lua`
 * (excluding PoE1-only boss presets).
 */
export function lookupBossSkills(query: string, limit = 20, dataPath?: string): BossSkillEntry[] {
  const idx = getGameDbIndex(dataPath);
  const q = query.trim().toLowerCase();
  const cap = clampLimit(limit, 20, 100);
  if (!q) return idx.bossSkillSearch.slice(0, cap).map((r) => r.item);

  const matched: Array<{ entry: BossSkillEntry; rank: number }> = [];
  for (const row of idx.bossSkillSearch) {
    let rank = 0;
    if (row.primary === q) rank = 100;
    else if (row.primary.startsWith(q)) rank = 80;
    else if (row.primary.includes(q)) rank = 60;
    else if (row.haystack.includes(q)) rank = 30;
    if (rank > 0) matched.push({ entry: row.item, rank });
  }
  matched.sort((a, b) => b.rank - a.rank || a.entry.name.localeCompare(b.entry.name));
  return matched.slice(0, cap).map((m) => m.entry);
}

/**
 * Searches campaign and endgame world areas extracted from `Data/WorldAreas.lua`.
 */
export function lookupWorldArea(query: string, limit = 20, dataPath?: string): WorldAreaEntry[] {
  const idx = getGameDbIndex(dataPath);
  const q = query.trim().toLowerCase();
  const cap = clampLimit(limit, 20, 100);
  if (!q) return (idx.pack.world_areas ?? []).slice(0, cap);

  const matched: Array<{ entry: WorldAreaEntry; rank: number }> = [];
  for (const row of idx.worldAreaSearch) {
    const baseL = row.item.baseName.toLowerCase();
    let rank = 0;
    if (baseL === q || row.primary === q || row.item.id.toLowerCase() === q) rank = 120;
    else if (baseL.startsWith(q) || row.primary.startsWith(q)) rank = 90;
    else if (row.primary.includes(q)) rank = 70;
    else if (row.haystack.includes(q)) rank = 35;
    if (rank > 0) matched.push({ entry: row.item, rank });
  }
  matched.sort((a, b) => b.rank - a.rank || a.entry.level - b.entry.level || a.entry.name.localeCompare(b.entry.name));
  return matched.slice(0, cap).map((m) => m.entry);
}

/**
 * Resolves a pre-1.0 item base name to its PoE2 1.0 renamed base name.
 */
export function resolveRenamedBase(oldName: string, dataPath?: string): RenamedBaseResult | null {
  const idx = getGameDbIndex(dataPath);
  const q = oldName.trim().toLowerCase();
  if (!q) return null;
  const hit = idx.renamedLower.get(q);
  if (!hit) return null;
  return { oldName: hit.oldName, newName: hit.newName, changed: hit.oldName !== hit.newName };
}

/**
 * Fast cross-table synergy search (<2 ms warm) across keywords, ascendancies, gems,
 * spectres, extended mods, Vaal enchants, anoints, and boss skills.
 */
export function searchGameDb(
  query: string,
  opts: { limit?: number; dataPath?: string } = {},
): GameDbSearchResult {
  const idx = getGameDbIndex(opts.dataPath);
  const t0 = performance.now();
  const q = query.trim().toLowerCase();
  const perTable = clampLimit(opts.limit, 5, 25);

  if (!q) {
    return {
      query: query.trim(),
      keywords: [],
      ascendancies: [],
      gems: [],
      spectres: [],
      mods_extended: [],
      vaal_enchants: [],
      anoints: [],
      boss_skills: [],
      totalMatches: 0,
      elapsedMs: Number((performance.now() - t0).toFixed(3)),
    };
  }

  const aliasQ = KEYWORD_ALIASES[q];

  // 1. Keywords
  const keywords: KeywordEntry[] = [];
  const exactKw = idx.keywordByIdLower.get(q) ?? (aliasQ ? idx.keywordByIdLower.get(aliasQ) : undefined);
  const kwSeen = new Set<string>();
  if (exactKw) {
    keywords.push(exactKw);
    kwSeen.add(exactKw.id);
  }
  for (const row of idx.keywordSearch) {
    if (keywords.length >= perTable) break;
    if (kwSeen.has(row.item.id)) continue;
    if (row.haystack.includes(q) || (aliasQ && row.primary === aliasQ)) {
      keywords.push(row.item);
      kwSeen.add(row.item.id);
    }
  }

  // 2. Ascendancies & notables
  const ascendancies: GameDbSearchResult["ascendancies"] = [];
  for (const [nameL, asc] of idx.ascLower.entries()) {
    if (ascendancies.length >= perTable) break;
    if (nameL.includes(q)) {
      ascendancies.push({ ascendancy: asc.name, baseClass: asc.baseClass });
    }
  }
  for (const row of idx.ascNotableSearch) {
    if (ascendancies.length >= perTable) break;
    if (row.nameL.includes(q) || row.statsL.includes(q)) {
      ascendancies.push({ ascendancy: row.ascendancy, baseClass: row.baseClass, node: row.node });
    }
  }

  // 3. Gems
  const gems: GemScalingEntry[] = [];
  for (const row of idx.gemSearch) {
    if (gems.length >= perTable) break;
    if (row.haystack.includes(q)) gems.push(row.item);
  }

  // 4. Spectres
  const spectres: SpectreEntry[] = [];
  for (const row of idx.spectreSearch) {
    if (spectres.length >= perTable) break;
    if (row.haystack.includes(q)) spectres.push(row.item);
  }

  // 5. Extended mods
  const mods_extended: ExtendedModEntry[] = [];
  for (const row of idx.modExtSearch) {
    if (mods_extended.length >= perTable) break;
    if (row.haystack.includes(q)) mods_extended.push(row.item);
  }

  // 6. Vaal enchants
  const vaal_enchants: VaalEnchantModEntry[] = [];
  for (const row of idx.vaalSearch) {
    if (vaal_enchants.length >= perTable) break;
    if (row.haystack.includes(q)) vaal_enchants.push(row.item);
  }

  // 7. Anoints
  const anoints: AnointRecipeEntry[] = [];
  for (const row of idx.anointSearch) {
    if (anoints.length >= perTable) break;
    if (row.haystack.includes(q)) anoints.push(row.item);
  }

  // 8. Boss skills
  const boss_skills: BossSkillEntry[] = [];
  for (const row of idx.bossSkillSearch) {
    if (boss_skills.length >= perTable) break;
    if (row.haystack.includes(q)) boss_skills.push(row.item);
  }

  const totalMatches =
    keywords.length +
    ascendancies.length +
    gems.length +
    spectres.length +
    mods_extended.length +
    vaal_enchants.length +
    anoints.length +
    boss_skills.length;

  return {
    query: query.trim(),
    keywords,
    ascendancies,
    gems,
    spectres,
    mods_extended,
    vaal_enchants,
    anoints,
    boss_skills,
    totalMatches,
    elapsedMs: Number((performance.now() - t0).toFixed(3)),
  };
}
