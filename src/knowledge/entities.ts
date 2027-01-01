import { CATALYST_SPECS, type CatalystSpec } from "../crafting/odds.js";
import { loadEntitiesPack10, type EntitiesPack10 } from "../data/entities.js";
import { ESSENCE_CATALOG_1_0 } from "../data/essences-1.0.js";
import {
  loadRunesPack10,
  type RuneSlotEntry10,
  type RunesPack10,
} from "../data/gamedata.js";
import { translateQueryToEnglish } from "../data/i18n.js";
import { POE2_MECHANICS_1_0 } from "../data/mechanics-1.0.js";
import {
  inspectModPool,
  searchAllModPools,
  type CrossPoolModTier,
  type InspectedModTier,
} from "../data/modPoolInspector.js";
import { listBundledModPoolClasses } from "../data/pools.js";
import { POE2_GUARDRAIL_MECHANICS_1_0 } from "./guardrails.js";
import { KnowledgeQueryError } from "./search.js";
import { validateSupportGemTier } from "./supportTiers.js";

export type EntityKind = "base" | "unique" | "gem" | "mod" | "rune" | "catalyst";

export type EntityKindQuery = EntityKind | "all";

const ENTITY_KIND_ALIASES: Record<string, EntityKindQuery> = {
  base: "base",
  bases: "base",
  base_item: "base",
  base_items: "base",
  base_type: "base",
  base_types: "base",
  basetype: "base",
  basetypes: "base",
  item: "base",
  items: "base",
  item_base: "base",
  item_bases: "base",
  unique: "unique",
  uniques: "unique",
  unique_item: "unique",
  unique_items: "unique",
  gem: "gem",
  gems: "gem",
  skill: "gem",
  skills: "gem",
  support: "gem",
  supports: "gem",
  support_gem: "gem",
  support_gems: "gem",
  skill_gem: "gem",
  skill_gems: "gem",
  active_gem: "gem",
  active_gems: "gem",
  mod: "mod",
  mods: "mod",
  modifier: "mod",
  modifiers: "mod",
  affix: "mod",
  affixes: "mod",
  stat: "mod",
  stats: "mod",
  rune: "rune",
  runes: "rune",
  augment: "rune",
  augments: "rune",
  idol: "rune",
  idols: "rune",
  soul_core: "rune",
  soul_cores: "rune",
  talisman: "rune",
  talismans: "rune",
  catalyst: "catalyst",
  catalysts: "catalyst",
  all: "all",
  any: "all",
};

/**
 * Normalizes a raw `kind` argument into a canonical `EntityKind` or `"all"`.
 * Accepts case-insensitive plurals, whitespace/hyphen variants, and common
 * synonyms. Omitted/empty values map to `"all"`. Returns `undefined` when the
 * value is genuinely unrecognized.
 */
export function normalizeEntityKind(raw: unknown): EntityKindQuery | undefined {
  if (raw === undefined || raw === null) return "all";
  if (typeof raw !== "string") return undefined;
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (key === "") return "all";
  return ENTITY_KIND_ALIASES[key];
}

export type EntityInfluenceFilter =
  | "all"
  | "base"
  | "desecrated"
  | "kurgal"
  | "amanamu"
  | "ulaman"
  | "chronomancy"
  | "soul"
  | "berserking"
  | "marksman"
  | "decay"
  | "destruction";

export interface EntityLookupInput {
  kind?: EntityKindQuery;
  query?: string;
  ilvl?: number;
  side?: "prefix" | "suffix" | "all";
  influence?: EntityInfluenceFilter;
  limit?: number;
  /** Item base or class scoping a mod-pool lookup. Optional; omitting searches across all bundled mod pools. */
  base_type?: string;
}

export interface BaseLookup {
  kind: "base";
  name: string;
  class: string;
  level: number;
  requirement?: number[];
  defences?: number[];
  weapon?: number[];
  implicits?: string[];
}

export interface UniqueLookup {
  kind: "unique";
  name: string;
  base?: string;
  class?: string;
  level?: number;
  league?: string;
  influence?: number;
  mods: string[];
}

export interface GemLookup {
  kind: "gem";
  name: string;
  type: string;
  tags: string[];
  attributes: number[];
  tier?: number;
  obtainable?: boolean;
  warning?: string;
}

export interface ModLookup {
  kind: "mod";
  id: string;
  group: string;
  side: string;
  tier: number;
  ilvl: number;
  weight: number;
  influence: string;
  lineage: string | null;
  required_rune?: string;
  text: string;
  base_pool?: string;
  pools?: string[];
  pool_count?: number;
}

export interface RuneLookup {
  kind: "rune";
  name: string;
  type: string;
  slots: string[];
  statsBySlot: Record<string, string[]>;
  limit?: number;
  isSocketBound?: boolean;
  levelReq?: number;
}

export interface CatalystLookup {
  kind: "catalyst";
  id: string;
  name: string;
  modifierLabel: string;
  tags: string[];
  aliases: string[];
}

export type EntityLookup =
  | BaseLookup
  | UniqueLookup
  | GemLookup
  | ModLookup
  | RuneLookup
  | CatalystLookup;

export interface EntityLookupOutput {
  kind: EntityKindQuery;
  query: string;
  count: number;
  total: number;
  results: EntityLookup[];
  available_kinds?: EntityKindQuery[];
  counts?: {
    base: number;
    unique: number;
    gem: number;
    rune: number;
    catalyst: number;
    mod_pools: number;
  };
  note?: string;
  provenance: string;
}

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 200;

function clampLimit(rawLimit: number | undefined): number {
  if (rawLimit === undefined || !Number.isFinite(rawLimit)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, Math.floor(rawLimit)));
}

const LOCALIZED_SCRIPT_RE =
  /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Cyrillic}]/u;

const APOSTROPHE_RE = /['’`]/g;

const REAL_CATALYST_SPECS: readonly CatalystSpec[] = CATALYST_SPECS.filter(
  (spec) => spec.isRealCatalyst,
);

function tokenize(query: string): string[] {
  const effective = LOCALIZED_SCRIPT_RE.test(query)
    ? translateQueryToEnglish(query).translated
    : query;
  return effective.toLowerCase().split(/\s+/).filter(Boolean);
}

function matchesAll(haystack: string, tokens: string[]): boolean {
  const normalizedHaystack = haystack.replace(APOSTROPHE_RE, "");
  return tokens.every((token) => {
    if (haystack.includes(token)) return true;
    const stripped = token.replace(APOSTROPHE_RE, "");
    return stripped.length > 0 && normalizedHaystack.includes(stripped);
  });
}

function mapBase(b: EntitiesPack10["bases"][number]): BaseLookup {
  const out: BaseLookup = { kind: "base", name: b.n, class: b.c, level: b.l };
  if (b.r) out.requirement = b.r;
  if (b.d) out.defences = b.d;
  if (b.w) out.weapon = b.w;
  if (b.m) out.implicits = b.m;
  return out;
}

function mapUnique(u: EntitiesPack10["uniques"][number]): UniqueLookup {
  const out: UniqueLookup = { kind: "unique", name: u.n, mods: u.m ?? [] };
  if (u.b) out.base = u.b;
  if (u.c) out.class = u.c;
  if (u.l !== undefined) out.level = u.l;
  if (u.lg) out.league = u.lg;
  if (u.i !== undefined) out.influence = u.i;
  return out;
}

function mapGem(g: EntitiesPack10["gems"][number]): GemLookup {
  const out: GemLookup = {
    kind: "gem",
    name: g.n,
    type: g.t,
    tags: g.g ?? [],
    attributes: g.r ?? [],
  };
  if (g.t === "support") {
    const check = validateSupportGemTier(g.n);
    if (check.status === "legacy_tier_zero") {
      out.tier = 0;
      out.obtainable = false;
      if (check.warning) out.warning = check.warning;
    } else if (check.status === "live_obtainable" && check.tier !== null) {
      out.tier = check.tier;
      out.obtainable = true;
    }
  }
  return out;
}

function mapMod(m: InspectedModTier | CrossPoolModTier): ModLookup {
  const out: ModLookup = {
    kind: "mod",
    id: m.id,
    group: m.group,
    side: m.side,
    tier: m.tier,
    ilvl: m.ilvl,
    weight: m.weight,
    influence: m.influence,
    lineage: m.lineage,
    text: m.text,
  };
  if (m.required_rune) out.required_rune = m.required_rune;
  if ("base_pool" in m) {
    out.base_pool = m.base_pool;
    out.pools = m.pools;
    out.pool_count = m.pool_count;
  }
  return out;
}

function humanizeRuneType(type: string): string {
  return type.replace(/([a-z])([A-Z])/g, "$1 $2");
}

function mapRune(name: string, slotMap: Record<string, RuneSlotEntry10>): RuneLookup {
  const slots = Object.keys(slotMap);
  const statsBySlot: Record<string, string[]> = {};
  let type = "Rune";
  let limit: number | undefined;
  let isSocketBound = false;
  let levelReq: number | undefined;

  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i]!;
    const entry = slotMap[slot]!;
    if (i === 0 && entry.type) type = entry.type;
    statsBySlot[slot] = entry.stats;
    if (limit === undefined && entry.limit !== undefined) limit = entry.limit;
    if (entry.isSocketBound) isSocketBound = true;
    if (entry.levelReq !== undefined) {
      levelReq = levelReq === undefined ? entry.levelReq : Math.max(levelReq, entry.levelReq);
    }
  }

  const out: RuneLookup = { kind: "rune", name, type, slots, statsBySlot };
  if (limit !== undefined) out.limit = limit;
  if (isSocketBound) out.isSocketBound = true;
  if (levelReq !== undefined) out.levelReq = levelReq;
  return out;
}

function buildRuneHaystack(name: string, slotMap: Record<string, RuneSlotEntry10>): string {
  const parts: string[] = [name];
  for (const [slot, entry] of Object.entries(slotMap)) {
    parts.push(slot, entry.type, humanizeRuneType(entry.type), ...entry.stats);
    if (entry.isSocketBound) parts.push("socket-bound", "socket bound");
  }
  return parts.join(" ").toLowerCase();
}

function mapCatalyst(spec: CatalystSpec): CatalystLookup {
  return {
    kind: "catalyst",
    id: spec.id,
    name: spec.name,
    modifierLabel: spec.modifierLabel,
    tags: [...spec.tags],
    aliases: [...spec.aliases],
  };
}

function buildCatalystHaystack(spec: CatalystSpec): string {
  return [
    spec.name,
    spec.modifierLabel,
    spec.id.replace(/_/g, " "),
    "breach catalyst",
    ...spec.tags.map((t) => t.replace(/_/g, " ")),
    ...spec.aliases.map((a) => a.replace(/_/g, " ")),
  ]
    .join(" ")
    .toLowerCase();
}

const ENTITIES_PROVENANCE =
  "Bundled PoE2 1.0 static data pack (data/entities-1.0.json.gz).";
const RUNES_PROVENANCE =
  "Bundled PoE2 1.0 runes pack (data/runes-1.0.json).";
const CATALYSTS_PROVENANCE =
  "Bundled PoE2 1.0 Breach Catalyst catalog (src/crafting/odds.ts).";
const MOD_POOLS_PROVENANCE =
  "Bundled PoE2 1.0 mod-pool pack (data/mod-pools-1.0.json.gz). Mod weights are community estimates; verify exact spawn rates against in-game crafting outcomes.";

function buildEntityMissHint(
  pack: EntitiesPack10,
  runesPack: RunesPack10,
  requestedKind: EntityKindQuery,
  tokens: string[],
  ilvl: number | undefined,
): string {
  const hints: string[] = [];

  if (requestedKind !== "all") {
    const otherKinds: Array<{ kind: Exclude<EntityKind, "mod">; samples: string[] }> = [];
    if (requestedKind !== "base") {
      const bases = pack.bases
        .filter((b) => matchesAll(`${b.n} ${b.c}`.toLowerCase(), tokens) && (ilvl === undefined || b.l <= ilvl))
        .map((b) => b.n);
      if (bases.length > 0) otherKinds.push({ kind: "base", samples: bases.slice(0, 3) });
    }
    if (requestedKind !== "unique") {
      const uniques = pack.uniques
        .filter(
          (u) =>
            matchesAll(`${u.n} ${u.b ?? ""} ${u.c ?? ""} ${u.m.join(" ")}`.toLowerCase(), tokens) &&
            (ilvl === undefined || u.l === undefined || u.l <= ilvl),
        )
        .map((u) => u.n);
      if (uniques.length > 0) otherKinds.push({ kind: "unique", samples: uniques.slice(0, 3) });
    }
    if (requestedKind !== "gem") {
      const gems = pack.gems
        .filter((g) => matchesAll(`${g.n} ${g.t} ${g.g.join(" ")}`.toLowerCase(), tokens))
        .map((g) => g.n);
      if (gems.length > 0) otherKinds.push({ kind: "gem", samples: gems.slice(0, 3) });
    }
    if (requestedKind !== "rune") {
      const runes = Object.entries(runesPack.runes)
        .filter(([name, slotMap]) => {
          if (!matchesAll(buildRuneHaystack(name, slotMap), tokens)) return false;
          if (ilvl === undefined) return true;
          return Object.values(slotMap).some((entry) => (entry.levelReq ?? 0) <= ilvl);
        })
        .map(([name]) => name);
      if (runes.length > 0) otherKinds.push({ kind: "rune", samples: runes.slice(0, 3) });
    }
    if (requestedKind !== "catalyst") {
      const catalysts = REAL_CATALYST_SPECS.filter((spec) =>
        matchesAll(buildCatalystHaystack(spec), tokens),
      ).map((spec) => spec.name);
      if (catalysts.length > 0) otherKinds.push({ kind: "catalyst", samples: catalysts.slice(0, 3) });
    }
    for (const alt of otherKinds) {
      hints.push(`Did you mean kind "${alt.kind}" (e.g. ${alt.samples.join(", ")})?`);
    }
  }

  const essences = ESSENCE_CATALOG_1_0.filter((es) =>
    matchesAll(`${es.name} ${es.family} ${es.tier} essence`.toLowerCase(), tokens),
  ).map((es) => es.name);
  if (essences.length > 0) {
    hints.push(
      `Essences are indexed in poe2_search_knowledge / poe2_explain_mechanic (e.g. ${essences.slice(0, 3).join(", ")}).`,
    );
  }

  const handMechanics = [...POE2_MECHANICS_1_0, ...POE2_GUARDRAIL_MECHANICS_1_0];
  const mechMatches = handMechanics
    .filter((entry) =>
      matchesAll(
        `${entry.topic} ${entry.keywords.join(" ")} ${(entry.aliases ?? []).join(" ")}`.toLowerCase(),
        tokens,
      ),
    )
    .map((entry) => entry.topic);
  if (mechMatches.length > 0) {
    hints.push(
      `Try poe2_explain_mechanic or poe2_search_knowledge (matched: ${mechMatches.slice(0, 2).join("; ")}).`,
    );
  }

  return hints.length > 0 ? ` ${hints.join(" ")}` : "";
}

/**
 * Deterministically looks up a bundled PoE2 1.0 static entity: item base,
 * unique, skill gem, rune/soul core/idol, Breach Catalyst, or mod tier. Query
 * matches are case-insensitive token AND matches against the entity name and
 * its main classifying text. Returns exact packed fields and throws
 * `KnowledgeQueryError` instead of guessing when nothing matches.
 */
export function lookupEntity(input: EntityLookupInput): EntityLookupOutput {
  const { ilvl, side, influence, limit } = input;
  const effectiveQuery = typeof input.query === "string" ? input.query.trim() : "";
  const scopedBaseType = typeof input.base_type === "string" ? input.base_type.trim() || undefined : undefined;
  const kind = normalizeEntityKind(input.kind);
  if (!kind) {
    throw new KnowledgeQueryError(
      `poe2_entity: unknown kind "${String(input.kind)}". Must be one of base, unique, gem, mod, rune, catalyst, or all (aliases like bases, uniques, gems, mods, runes, augment, idol, soul_core, talisman, catalyst, item, skill, support, affix, modifier, stat are also accepted).`,
    );
  }
  const tokens = tokenize(effectiveQuery);
  const maxResults = clampLimit(limit);

  if (kind === "mod" || (kind === "all" && tokens.length === 0 && scopedBaseType)) {
    if (!scopedBaseType) {
      const result = searchAllModPools({
        side: side === "all" ? undefined : side,
        ilvl,
        influence,
        query: effectiveQuery,
        limit: maxResults,
      });
      if (result.mods.length === 0) {
        throw new KnowledgeQueryError(
          effectiveQuery
            ? `poe2_entity: no mod matched query "${effectiveQuery}".`
            : "poe2_entity: no mod matched the given filters.",
        );
      }
      return {
        kind: "mod",
        query: effectiveQuery,
        count: result.mods.length,
        total: result.total_matching,
        results: result.mods.map(mapMod),
        note:
          tokens.length === 0
            ? `Cross-pool mod browse across ${result.matched_pool_count} bundled item class pool(s). Pass base_type (e.g. "Rings", "Body Armours (DEX)", "Warmonger Bow") to narrow to a single pool, and query to filter by mod text.`
            : `Cross-pool mod search across ${result.matched_pool_count} bundled item class pool(s). Pass base_type (e.g. "Rings", "Body Armours (DEX)", "Warmonger Bow") to narrow to a single pool with exact pool-scoped weights.`,
        provenance: MOD_POOLS_PROVENANCE,
      };
    }
    const result = inspectModPool({
      base_type: scopedBaseType,
      side: side === "all" ? undefined : side,
      ilvl,
      influence,
      query: effectiveQuery,
      limit: maxResults,
    });
    const out: EntityLookupOutput = {
      kind: "mod",
      query: effectiveQuery,
      count: result.mods.length,
      total: result.total_matching,
      results: result.mods.map(mapMod),
      provenance: MOD_POOLS_PROVENANCE,
    };
    if (tokens.length === 0) {
      out.note = `Showing top mod tiers for "${result.resolved_class}" (query omitted). Pass query to filter by mod text, id, or group.`;
    }
    return out;
  }

  const pack = loadEntitiesPack10();
  const runesPack = loadRunesPack10();

  if (kind === "all" && tokens.length === 0) {
    const counts = {
      base: pack.bases.length,
      unique: pack.uniques.length,
      gem: pack.gems.length,
      rune: Object.keys(runesPack.runes).length,
      catalyst: REAL_CATALYST_SPECS.length,
      mod_pools: listBundledModPoolClasses().length,
    };
    return {
      kind: "all",
      query: "",
      count: 0,
      total: counts.base + counts.unique + counts.gem + counts.rune + counts.catalyst,
      results: [],
      available_kinds: ["base", "unique", "gem", "mod", "rune", "catalyst", "all"],
      counts,
      note:
        'No query provided. Pass query to search by name or text (e.g. { query: "Adherent Bow" }), pass kind to browse a category (e.g. { kind: "catalyst" }), or pass base_type to browse a mod pool (e.g. { kind: "mod", base_type: "Rings" }).',
      provenance: [ENTITIES_PROVENANCE, RUNES_PROVENANCE, CATALYSTS_PROVENANCE, MOD_POOLS_PROVENANCE].join(" "),
    };
  }

  let matches: EntityLookup[] = [];
  let includedEntities = false;
  let includedRunes = false;
  let includedCatalysts = false;
  let includedMods = false;

  if (kind === "base" || kind === "all") {
    for (const b of pack.bases) {
      const haystack = `${b.n} ${b.c}`.toLowerCase();
      if (!matchesAll(haystack, tokens)) continue;
      if (ilvl !== undefined && b.l > ilvl) continue;
      includedEntities = true;
      matches.push(mapBase(b));
    }
  }
  if (kind === "unique" || kind === "all") {
    for (const u of pack.uniques) {
      const haystack = `${u.n} ${u.b ?? ""} ${u.c ?? ""} ${u.m.join(" ")}`
        .toLowerCase();
      if (!matchesAll(haystack, tokens)) continue;
      if (ilvl !== undefined && u.l !== undefined && u.l > ilvl) continue;
      includedEntities = true;
      matches.push(mapUnique(u));
    }
  }
  if (kind === "gem" || kind === "all") {
    for (const g of pack.gems) {
      const haystack = `${g.n} ${g.t} ${g.g.join(" ")}`.toLowerCase();
      if (!matchesAll(haystack, tokens)) continue;
      includedEntities = true;
      matches.push(mapGem(g));
    }
  }
  if (kind === "rune" || kind === "all") {
    for (const [name, slotMap] of Object.entries(runesPack.runes)) {
      const haystack = buildRuneHaystack(name, slotMap);
      if (!matchesAll(haystack, tokens)) continue;
      if (ilvl !== undefined) {
        const minReq = Math.min(...Object.values(slotMap).map((entry) => entry.levelReq ?? 0));
        if (minReq > ilvl) continue;
      }
      includedRunes = true;
      matches.push(mapRune(name, slotMap));
    }
  }
  if (kind === "catalyst" || kind === "all") {
    for (const spec of REAL_CATALYST_SPECS) {
      const haystack = buildCatalystHaystack(spec);
      if (!matchesAll(haystack, tokens)) continue;
      includedCatalysts = true;
      matches.push(mapCatalyst(spec));
    }
  }
  if (kind === "all" && scopedBaseType) {
    try {
      const modResult = inspectModPool({
        base_type: scopedBaseType,
        side: side === "all" ? undefined : side,
        ilvl,
        influence,
        query: effectiveQuery,
        limit: maxResults,
      });
      if (modResult.mods.length > 0) {
        includedMods = true;
        matches.push(...modResult.mods.map(mapMod));
      }
    } catch {
      // Ignore mod-pool errors during cross-kind search so other entity matches still return.
    }
  }

  matches.sort((a, b) =>
    ("name" in a ? a.name : a.text).localeCompare("name" in b ? b.name : b.text),
  );
  const results = matches.slice(0, maxResults);
  if (results.length === 0) {
    if (tokens.length === 0) {
      throw new KnowledgeQueryError(
        `poe2_entity: no ${kind} matched the given filters.`,
      );
    }
    const hint = buildEntityMissHint(pack, runesPack, kind, tokens, ilvl);
    if (kind === "all") {
      throw new KnowledgeQueryError(
        scopedBaseType
          ? `poe2_entity: no base, unique, gem, rune, catalyst, or mod matched query "${effectiveQuery}".${hint}`
          : `poe2_entity: no base, unique, gem, rune, or catalyst matched query "${effectiveQuery}". (Pass base_type to also search mod tiers.)${hint}`,
      );
    }
    throw new KnowledgeQueryError(
      `poe2_entity: no ${kind} matched query "${effectiveQuery}".${hint}`,
    );
  }
  const provenanceParts: string[] = [];
  if (includedEntities) provenanceParts.push(ENTITIES_PROVENANCE);
  if (includedRunes) provenanceParts.push(RUNES_PROVENANCE);
  if (includedCatalysts) provenanceParts.push(CATALYSTS_PROVENANCE);
  if (includedMods) provenanceParts.push(MOD_POOLS_PROVENANCE);
  const out: EntityLookupOutput = {
    kind,
    query: effectiveQuery,
    count: results.length,
    total: matches.length,
    results,
    provenance: provenanceParts.join(" "),
  };
  if (tokens.length === 0) {
    out.note = `Showing ${results.length} of ${matches.length} ${kind} entries (query omitted). Pass query to filter by name or stats.`;
  }
  return out;
}
