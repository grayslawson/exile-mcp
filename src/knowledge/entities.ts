import { loadEntitiesPack10, type EntitiesPack10 } from "../data/entities.js";
import { ESSENCE_CATALOG_1_0 } from "../data/essences-1.0.js";
import { translateQueryToEnglish } from "../data/i18n.js";
import { POE2_MECHANICS_1_0 } from "../data/mechanics-1.0.js";
import {
  inspectModPool,
  type InspectedModTier,
} from "../data/modPoolInspector.js";
import { POE2_GUARDRAIL_MECHANICS_1_0 } from "./guardrails.js";
import { KnowledgeQueryError } from "./search.js";
import { validateSupportGemTier } from "./supportTiers.js";

export type EntityKind = "base" | "unique" | "gem" | "mod";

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
  | "ulaman";

export interface EntityLookupInput {
  kind?: EntityKindQuery;
  query: string;
  ilvl?: number;
  side?: "prefix" | "suffix" | "all";
  influence?: EntityInfluenceFilter;
  limit?: number;
  /** Item base or class scoping a mod-pool lookup. Required when `kind` is "mod". */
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
  text: string;
}

export type EntityLookup = BaseLookup | UniqueLookup | GemLookup | ModLookup;

export interface EntityLookupOutput {
  kind: EntityKindQuery;
  query: string;
  count: number;
  total: number;
  results: EntityLookup[];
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

function tokenize(query: string): string[] {
  const effective = LOCALIZED_SCRIPT_RE.test(query)
    ? translateQueryToEnglish(query).translated
    : query;
  return effective.toLowerCase().split(/\s+/).filter(Boolean);
}

function matchesAll(haystack: string, tokens: string[]): boolean {
  return tokens.every((token) => haystack.includes(token));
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

function mapMod(m: InspectedModTier): ModLookup {
  return {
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
}

const ENTITIES_PROVENANCE =
  "Bundled PoE2 1.0 static data pack (data/entities-1.0.json.gz).";
const MOD_POOLS_PROVENANCE =
  "Bundled PoE2 1.0 mod-pool pack (data/mod-pools-1.0.json.gz). Mod weights are community estimates; verify exact spawn rates against in-game crafting outcomes.";

function buildEntityMissHint(
  pack: EntitiesPack10,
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
 * unique, skill gem, or mod tier. Query matches are case-insensitive token AND
 * matches against the entity name and its main classifying text. Returns exact
 * packed fields and throws `KnowledgeQueryError` instead of guessing when
 * nothing matches.
 */
export function lookupEntity(input: EntityLookupInput): EntityLookupOutput {
  const { query, ilvl, side, influence, limit, base_type } = input;
  const kind = normalizeEntityKind(input.kind);
  if (!kind) {
    throw new KnowledgeQueryError(
      `poe2_entity: unknown kind "${String(input.kind)}". Must be one of base, unique, gem, mod, or all (aliases like bases, uniques, gems, mods, item, skill, support, affix, modifier, stat are also accepted).`,
    );
  }
  const tokens = tokenize(query);
  if (tokens.length === 0) {
    throw new KnowledgeQueryError("poe2_entity: query must not be empty.");
  }
  const maxResults = clampLimit(limit);

  if (kind === "mod") {
    if (!base_type) {
      throw new KnowledgeQueryError(
        "poe2_entity: kind 'mod' requires a base_type (item base or class) to scope the mod-pool lookup.",
      );
    }
    const result = inspectModPool({
      base_type,
      side: side === "all" ? undefined : side,
      ilvl,
      influence,
      query,
      limit: maxResults,
    });
    return {
      kind: "mod",
      query,
      count: result.mods.length,
      total: result.total_matching,
      results: result.mods.map(mapMod),
      provenance: MOD_POOLS_PROVENANCE,
    };
  }

  const pack = loadEntitiesPack10();
  let matches: EntityLookup[] = [];
  let includedMods = false;

  if (kind === "base" || kind === "all") {
    for (const b of pack.bases) {
      const haystack = `${b.n} ${b.c}`.toLowerCase();
      if (!matchesAll(haystack, tokens)) continue;
      if (ilvl !== undefined && b.l > ilvl) continue;
      matches.push(mapBase(b));
    }
  }
  if (kind === "unique" || kind === "all") {
    for (const u of pack.uniques) {
      const haystack = `${u.n} ${u.b ?? ""} ${u.c ?? ""} ${u.m.join(" ")}`
        .toLowerCase();
      if (!matchesAll(haystack, tokens)) continue;
      if (ilvl !== undefined && u.l !== undefined && u.l > ilvl) continue;
      matches.push(mapUnique(u));
    }
  }
  if (kind === "gem" || kind === "all") {
    for (const g of pack.gems) {
      const haystack = `${g.n} ${g.t} ${g.g.join(" ")}`.toLowerCase();
      if (!matchesAll(haystack, tokens)) continue;
      matches.push(mapGem(g));
    }
  }
  if (kind === "all" && base_type) {
    try {
      const modResult = inspectModPool({
        base_type,
        side: side === "all" ? undefined : side,
        ilvl,
        influence,
        query,
        limit: maxResults,
      });
      if (modResult.mods.length > 0) {
        includedMods = true;
        matches.push(...modResult.mods.map(mapMod));
      }
    } catch {
      // Ignore mod-pool errors during cross-kind search so base/unique/gem matches still return.
    }
  }

  matches.sort((a, b) =>
    ("name" in a ? a.name : a.text).localeCompare("name" in b ? b.name : b.text),
  );
  const results = matches.slice(0, maxResults);
  if (results.length === 0) {
    const hint = buildEntityMissHint(pack, kind, tokens, ilvl);
    if (kind === "all") {
      throw new KnowledgeQueryError(
        base_type
          ? `poe2_entity: no base, unique, gem, or mod matched query "${query}".${hint}`
          : `poe2_entity: no base, unique, or gem matched query "${query}". (Pass base_type to also search mod tiers.)${hint}`,
      );
    }
    throw new KnowledgeQueryError(
      `poe2_entity: no ${kind} matched query "${query}".${hint}`,
    );
  }
  return {
    kind,
    query,
    count: results.length,
    total: matches.length,
    results,
    provenance: includedMods
      ? `${ENTITIES_PROVENANCE} ${MOD_POOLS_PROVENANCE}`
      : ENTITIES_PROVENANCE,
  };
}
