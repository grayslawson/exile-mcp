import { loadEntitiesPack10, type EntitiesPack10 } from "../data/entities.js";
import {
  inspectModPool,
  type InspectedModTier,
} from "../data/modPoolInspector.js";
import { KnowledgeQueryError } from "./search.js";
import { validateSupportGemTier } from "./supportTiers.js";

export type EntityKind = "base" | "unique" | "gem" | "mod";

export type EntityInfluenceFilter =
  | "all"
  | "base"
  | "desecrated"
  | "kurgal"
  | "amanamu"
  | "ulaman";

export interface EntityLookupInput {
  kind: EntityKind;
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
  kind: EntityKind;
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

function tokenize(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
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

/**
 * Deterministically looks up a bundled PoE2 1.0 static entity: item base,
 * unique, skill gem, or mod tier. Query matches are case-insensitive token AND
 * matches against the entity name and its main classifying text. Returns exact
 * packed fields and throws `KnowledgeQueryError` instead of guessing when
 * nothing matches.
 */
export function lookupEntity(input: EntityLookupInput): EntityLookupOutput {
  const { kind, query, ilvl, side, influence, limit, base_type } = input;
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

  if (kind === "base") {
    for (const b of pack.bases) {
      const haystack = `${b.n} ${b.c}`.toLowerCase();
      if (!matchesAll(haystack, tokens)) continue;
      if (ilvl !== undefined && b.l > ilvl) continue;
      matches.push(mapBase(b));
    }
  } else if (kind === "unique") {
    for (const u of pack.uniques) {
      const haystack = `${u.n} ${u.b ?? ""} ${u.c ?? ""} ${u.m.join(" ")}`
        .toLowerCase();
      if (!matchesAll(haystack, tokens)) continue;
      if (ilvl !== undefined && u.l !== undefined && u.l > ilvl) continue;
      matches.push(mapUnique(u));
    }
  } else if (kind === "gem") {
    for (const g of pack.gems) {
      const haystack = `${g.n} ${g.t} ${g.g.join(" ")}`.toLowerCase();
      if (!matchesAll(haystack, tokens)) continue;
      matches.push(mapGem(g));
    }
  } else {
    throw new KnowledgeQueryError(
      `poe2_entity: unknown kind "${kind}". Use base, unique, gem, or mod.`,
    );
  }

  matches.sort((a, b) =>
    ("name" in a ? a.name : a.text).localeCompare("name" in b ? b.name : b.text),
  );
  const results = matches.slice(0, maxResults);
  if (results.length === 0) {
    throw new KnowledgeQueryError(
      `poe2_entity: no ${kind} matched query "${query}".`,
    );
  }
  return {
    kind,
    query,
    count: results.length,
    total: matches.length,
    results,
    provenance: ENTITIES_PROVENANCE,
  };
}
