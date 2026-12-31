import MiniSearch, { type Query, type SearchResult } from "minisearch";
import SearchableMap from "minisearch/SearchableMap";
import { loadEntitiesPack10 } from "../data/entities.js";
import { translateQueryToEnglish } from "../data/i18n.js";
import { POE2_MECHANICS_1_0 } from "../data/mechanics-1.0.js";
import { loadBundledModPools } from "../data/pools.js";
import { lruGet, lruSet } from "../net/httpLimits.js";
import type { MechanicEntry } from "../types.js";
import { GENERATED_CATEGORIES, getGeneratedEntries } from "./generated.js";
import { POE2_GUARDRAIL_MECHANICS_1_0 } from "./guardrails.js";

const OUTDATED_ORIGIN_TOWER_RULE_RE =
  /non-quest Origin Core reportedly completes the whole Precursor Fortress/i;

function applyKnowledgeOverrides(entries: readonly MechanicEntry[]): MechanicEntry[] {
  return entries.map((entry) => {
    if (entry.id !== "arbiter-of-divinity-origin-tower") return entry;
    const rules = entry.rules.map((rule) =>
      OUTDATED_ORIGIN_TOWER_RULE_RE.test(rule)
        ? "Patch 1.0.0 / 1.0.1: Defeating the Arbiter of Divinity with a non-quest / repeat Origin Core does NOT automatically complete the entire Precursor Fortress — automatic fortress completion was removed in 1.0.0."
        : rule,
    );
    const trap =
      "Do NOT claim that a non-quest / repeat Origin Core Arbiter kill automatically completes the entire Precursor Fortress — automatic fortress completion was removed in PoE2 1.0.0.";
    const poe1Traps = entry.poe1Traps.includes(trap) ? entry.poe1Traps : [...entry.poe1Traps, trap];
    return {
      ...entry,
      rules,
      poe1Traps,
    };
  });
}

const ALL_HAND_MECHANICS: readonly MechanicEntry[] = applyKnowledgeOverrides([
  ...POE2_MECHANICS_1_0,
  ...POE2_GUARDRAIL_MECHANICS_1_0,
]);

const STOPWORDS = new Set([
  "a",
  "about",
  "all",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "by",
  "can",
  "do",
  "does",
  "explain",
  "for",
  "from",
  "get",
  "has",
  "have",
  "help",
  "how",
  "if",
  "in",
  "info",
  "into",
  "is",
  "it",
  "its",
  "just",
  "may",
  "me",
  "my",
  "not",
  "of",
  "on",
  "or",
  "per",
  "please",
  "so",
  "tell",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "to",
  "use",
  "using",
  "vs",
  "was",
  "what",
  "when",
  "where",
  "which",
  "who",
  "why",
  "will",
  "with",
  "without",
  "work",
  "works",
  "would",
  "you",
  "your",
]);

const TOKEN_ALIASES: Record<string, string> = {
  crystallization: "crystallisation",
  catalyzing: "catalys",
  homogenizing: "homogenis",
  armor: "armour",
  armors: "armour",
  armours: "armour",
  scepter: "sceptre",
  scepters: "sceptre",
  sceptres: "sceptre",
  defense: "defence",
  defenses: "defence",
  defences: "defence",
  offhand: "off-hand",
  kalandras: "kalandra",
  annulment: "annul",
  annuls: "annul",
  annulled: "annul",
  bleeding: "bleed",
  bleeds: "bleed",
  reflects: "reflect",
  reflected: "reflect",
  reflection: "reflect",
  reflecting: "reflect",
  fracturing: "fracture",
  fractured: "fracture",
  fractures: "fracture",
  desecrating: "desecrate",
  desecrated: "desecrate",
  desecration: "desecrate",
  sanctified: "sanctification",
  sanctify: "sanctification",
  recombine: "recombinator",
  recombinators: "recombinator",
  recombining: "recombinator",
  exalts: "exalt",
  exalted: "exalt",
  exalting: "exalt",
  divines: "divine",
  divs: "div",
  mods: "mod",
  modifier: "mod",
  modifiers: "mod",
};

function normalizeRaw(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/'s\b/g, "")
    .replace(/'/g, "");
}

function normalizePhrase(raw: string): string {
  return normalizeRaw(raw)
    .replace(/[^a-z0-9%+-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const TOKENIZE_SPLIT_HYPHENS_RE = /[a-z0-9]+(?:[.%+][a-z0-9]+)*|[+-]\d+%?|\d+%/g;
const TOKENIZE_KEEP_HYPHENS_RE = /[a-z0-9]+(?:[.%+-][a-z0-9]+)*|[+-]\d+%?|\d+%/g;
const STEM_ES_RE = /(?:ss|sh|ch|x)es$/;
const STEM_S_RE = /(?:ss|us|is|os|as)$/;
const STEM_CACHE = new Map<string, string>();
const MAX_STEM_CACHE = 16384;

function tokenize(raw: string, opts: { splitHyphens?: boolean } = {}): string[] {
  const norm = normalizeRaw(raw);
  const pattern = opts.splitHyphens ? TOKENIZE_SPLIT_HYPHENS_RE : TOKENIZE_KEEP_HYPHENS_RE;
  const matches = norm.match(pattern) ?? [];
  return matches.filter((t) => t.length >= 2);
}

function stemToken(token: string): string {
  const cached = lruGet(STEM_CACHE, token);
  if (cached !== undefined) return cached;

  let res = TOKEN_ALIASES[token];
  if (!res) {
    if (token.length <= 3) {
      res = token;
    } else if (token.endsWith("ies") && token.length >= 5) {
      res = `${token.slice(0, -3)}y`;
    } else if (token.endsWith("ing") && token.length >= 6) {
      res = token.slice(0, -3);
    } else if (token.endsWith("ed") && token.length >= 5) {
      res = token.slice(0, -2);
    } else if (STEM_ES_RE.test(token) && token.length >= 5) {
      res = token.slice(0, -2);
    } else if (token.endsWith("s") && token.length >= 4 && !STEM_S_RE.test(token)) {
      res = token.slice(0, -1);
    } else {
      res = token;
    }
  }

  lruSet(STEM_CACHE, token, res, MAX_STEM_CACHE);
  return res;
}

const EXACT_FIELDS = [
  "idExact",
  "topicExact",
  "kwSingleExact",
  "kwPartExact",
  "catExact",
  "sumExact",
  "bodyExact",
] as const;

const STEM_FIELDS = [
  "idStem",
  "topicStem",
  "kwSingleStem",
  "catStem",
  "sumStem",
  "bodyStem",
] as const;

const ALL_SEARCH_FIELDS = [...EXACT_FIELDS, ...STEM_FIELDS] as const;

const STRONG_FIELD_SET = new Set<string>([
  "idExact",
  "idStem",
  "topicExact",
  "topicStem",
  "kwSingleExact",
  "kwSingleStem",
  "kwPartExact",
]);

const FIELD_BOOSTS: Record<string, number> = {
  idExact: 4.5,
  idStem: 3.6,
  topicExact: 4.0,
  topicStem: 3.2,
  kwSingleExact: 4.5,
  kwSingleStem: 3.4,
  kwPartExact: 2.8,
  catExact: 1.2,
  catStem: 1.2,
  sumExact: 0.9,
  sumStem: 0.7,
  bodyExact: 0.4,
  bodyStem: 0.3,
};

// Normalizes MiniSearch's additive BM25 field score into the same scale as phraseBonus and the
// calibrated MIN_EXPLAIN_SCORE / MIN_SEARCH_SCORE / synthetic exact-name (100) thresholds.
const MINISEARCH_BM25_SCALE = 0.25;

interface SearchDoc {
  id: string;
  category: string;
  idExact: string;
  idStem: string;
  topicExact: string;
  topicStem: string;
  kwSingleExact: string;
  kwSingleStem: string;
  kwPartExact: string;
  catExact: string;
  catStem: string;
  sumExact: string;
  sumStem: string;
  bodyExact: string;
  bodyStem: string;
}

function createMiniSearch(): MiniSearch<SearchDoc> {
  return new MiniSearch<SearchDoc>({
    idField: "id",
    fields: [...ALL_SEARCH_FIELDS],
    storeFields: ["category"],
    tokenize: (text) => (text ? text.split(" ") : []),
    processTerm: (term) => term || null,
    searchOptions: {
      combineWith: "OR",
      boost: FIELD_BOOSTS,
      bm25: { k: 1.2, b: 0.5, d: 0 },
    },
  });
}

function uniqueJoin(tokens: Iterable<string>): string {
  return [...new Set(tokens)].join(" ");
}

interface MultiWordKeywordIndex {
  phrase: string;
  paddedPhrase: string;
  contentStems: string[];
  phraseBonus: number;
}

interface IndexedEntry {
  entry: MechanicEntry;
  paddedId: string;
  paddedSpacedId: string;
  multiWordKeywords: MultiWordKeywordIndex[];
}

function indexEntry(entry: MechanicEntry): { idx: IndexedEntry; doc: SearchDoc; stems: Set<string> } {
  const idTokens = [
    ...tokenize(entry.id, { splitHyphens: true }),
    ...tokenize(entry.id, { splitHyphens: false }),
  ];
  const topicTokens = tokenize(entry.topic);
  const catTokens = tokenize(entry.category);
  const sumTokens = tokenize(entry.summary);
  const bodyTokens = tokenize([...entry.rules, ...entry.poe1Traps].join(" "));

  const kwSingleTokens: string[] = [];
  const kwPartTokens: string[] = [];
  const multiWordKeywords: MultiWordKeywordIndex[] = [];

  for (const kw of [...entry.keywords, ...(entry.aliases ?? [])]) {
    const kwTokens = tokenize(kw);
    if (kwTokens.length === 1) {
      kwSingleTokens.push(kwTokens[0]!);
    } else if (kwTokens.length > 1) {
      const phrase = normalizePhrase(kw);
      const contentStems = kwTokens
        .filter((t) => !STOPWORDS.has(t))
        .map((t) => stemToken(t));
      if (phrase) {
        multiWordKeywords.push({
          phrase,
          paddedPhrase: ` ${phrase} `,
          contentStems,
          phraseBonus: 0,
        });
      }
      for (const part of kwTokens) {
        if (!STOPWORDS.has(part)) kwPartTokens.push(part);
      }
    }
  }

  const idStems = idTokens.map(stemToken);
  const topicStems = topicTokens.map(stemToken);
  const kwSingleStems = kwSingleTokens.map(stemToken);
  const kwPartStems = kwPartTokens.map(stemToken);
  const catStems = catTokens.map(stemToken);
  const sumStems = sumTokens.map(stemToken);
  const bodyStems = bodyTokens.map(stemToken);

  const stems = new Set<string>([
    ...idStems,
    ...topicStems,
    ...kwSingleStems,
    ...kwPartStems,
    ...catStems,
    ...sumStems,
    ...bodyStems,
  ]);

  const doc: SearchDoc = {
    id: entry.id,
    category: entry.category.toLowerCase(),
    idExact: uniqueJoin(idTokens),
    idStem: uniqueJoin(idStems),
    topicExact: uniqueJoin(topicTokens),
    topicStem: uniqueJoin(topicStems),
    kwSingleExact: uniqueJoin(kwSingleTokens),
    kwSingleStem: uniqueJoin(kwSingleStems),
    kwPartExact: uniqueJoin(kwPartTokens),
    catExact: uniqueJoin(catTokens),
    catStem: uniqueJoin(catStems),
    sumExact: uniqueJoin(sumTokens),
    sumStem: uniqueJoin(sumStems),
    bodyExact: uniqueJoin(bodyTokens),
    bodyStem: uniqueJoin(bodyStems),
  };

  return {
    idx: {
      entry,
      paddedId: ` ${entry.id} `,
      paddedSpacedId: ` ${entry.id.replace(/-/g, " ")} `,
      multiWordKeywords,
    },
    doc,
    stems,
  };
}

interface HandIndex {
  readonly mini: MiniSearch<SearchDoc>;
  readonly indexedById: Map<string, IndexedEntry>;
  readonly byId: Map<string, MechanicEntry>;
  readonly docCount: number;
  readonly stemDf: Map<string, number>;
  readonly vocab: SearchableMap<true>;
  readonly oovIdf: number;
}

// Hand-written entries: built lazily on first search/explain so module import stays cheap.
let HAND: HandIndex | undefined;

function populateMultiWordBonuses(entries: Iterable<IndexedEntry>): void {
  for (const idx of entries) {
    for (const kw of idx.multiWordKeywords) {
      let sum = 0;
      for (const s of kw.contentStems) sum += stemIdf(s);
      kw.phraseBonus = 6.0 * Math.max(1, sum);
    }
  }
}

function hand(): HandIndex {
  if (HAND) return HAND;
  const mini = createMiniSearch();
  const docs: SearchDoc[] = [];
  const indexedById = new Map<string, IndexedEntry>();
  const stemDf = new Map<string, number>();
  const vocab = new SearchableMap<true>();
  for (const entry of ALL_HAND_MECHANICS) {
    const { idx, doc, stems } = indexEntry(entry);
    indexedById.set(entry.id, idx);
    docs.push(doc);
    for (const s of stems) {
      stemDf.set(s, (stemDf.get(s) ?? 0) + 1);
      if (/^[a-z]{4,}$/.test(s)) vocab.set(s, true);
    }
  }
  mini.addAll(docs);
  const docCount = ALL_HAND_MECHANICS.length;
  HAND = {
    mini,
    indexedById,
    byId: new Map(ALL_HAND_MECHANICS.map((e) => [e.id, e])),
    docCount,
    stemDf,
    vocab,
    oovIdf: Math.log((docCount + 1) / 0.5),
  };
  populateMultiWordBonuses(indexedById.values());
  return HAND;
}

// Entities generated from the bundled data pack (uniques, bases, gems, key items, boss areas, monsters).
// Built lazily on the first search; hand-written entries always rank first and generated entries only
// answer when no hand-written entry is confident, or when the query names the entity exactly.
interface GeneratedIndex {
  /** MiniSearch BM25 inverted index; built on first use because it is the expensive part. */
  readonly mini: MiniSearch<SearchDoc>;
  readonly indexedById: Map<string, IndexedEntry>;
  byId: Map<string, MechanicEntry>;
  stems: Set<string>;
  /** Normalised topic phrases for exact-name hits, longest first. */
  names: Array<{ phrase: string; paddedPhrase: string; entry: MechanicEntry }>;
}
let GENERATED: GeneratedIndex | undefined;

const MAX_RESULT_CACHE = 512;
const EXPLAIN_CACHE = new Map<string, ExplainMechanicResult>();
const SEARCH_CACHE = new Map<string, SearchKnowledgeResult>();

/** Input validation failure for knowledge queries (empty/whitespace query, etc.). */
export class KnowledgeQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KnowledgeQueryError";
  }
}

/** Diagnostics: reports whether the lazy hand-written and generated indexes are built. */
export function knowledgeIndexBuildStatus(): { handBuilt: boolean; generatedBuilt: boolean } {
  return { handBuilt: HAND !== undefined, generatedBuilt: GENERATED !== undefined };
}

function generated(): GeneratedIndex {
  if (GENERATED) return GENERATED;
  const entries = getGeneratedEntries();
  let mini: MiniSearch<SearchDoc> | undefined;
  let indexedById: Map<string, IndexedEntry> | undefined;
  const stems = new Set<string>();
  for (const e of entries) for (const t of tokenize(e.topic)) stems.add(stemToken(t));
  const names = entries
    .map((entry) => {
      const phrase = normalizePhrase(entry.topic.split(":")[0]!);
      return { phrase, paddedPhrase: ` ${phrase} `, entry };
    })
    .filter((n) => n.phrase.length >= 5 && n.entry.category !== "boss-area")
    .sort((a, b) => b.phrase.length - a.phrase.length || a.entry.id.localeCompare(b.entry.id));
  const ensureMini = () => {
    if (!mini) {
      mini = createMiniSearch();
      indexedById = new Map<string, IndexedEntry>();
      const docs: SearchDoc[] = [];
      for (const entry of entries) {
        const { idx, doc } = indexEntry(entry);
        indexedById.set(entry.id, idx);
        docs.push(doc);
      }
      populateMultiWordBonuses(indexedById.values());
      mini.addAll(docs);
    }
    return mini;
  };
  GENERATED = {
    get mini() {
      return ensureMini();
    },
    get indexedById() {
      ensureMini();
      return indexedById!;
    },
    byId: new Map(entries.map((e) => [e.id, e])),
    stems,
    names,
  };
  CLAUSE_CACHE.clear();
  EXPLAIN_CACHE.clear();
  SEARCH_CACHE.clear();
  return GENERATED;
}

/** Generated entities whose exact name appears in the query (deduplicated, longest names first). */
function nameHits(paddedQueryPhrase: string): MechanicEntry[] {
  const hits: MechanicEntry[] = [];
  const seen = new Set<string>();
  for (const n of generated().names) {
    if (paddedQueryPhrase.includes(n.paddedPhrase) && !seen.has(n.entry.topic)) {
      seen.add(n.entry.topic);
      hits.push(n.entry);
      if (hits.length >= 3) break;
    }
  }
  return hits;
}

const GENERATED_CATEGORY_SET = new Set((GENERATED_CATEGORIES as readonly string[]).map((c) => c.toLowerCase()));

function isGeneratedCategory(category?: string): boolean {
  return Boolean(category) && GENERATED_CATEGORY_SET.has(category!.toLowerCase());
}

function stemIdf(stem: string): number {
  const h = hand();
  const df = h.stemDf.get(stem);
  if (!df) return h.oovIdf;
  return Math.max(0.25, Math.log((h.docCount + 1) / (df + 0.5)));
}

interface ScoredMatch {
  entry: MechanicEntry;
  rawScore: number;
  finalScore: number;
  idfCoverage: number;
  strongMatchedQueryIdf: number;
  matchedTokenCount: number;
  queryTokenCount: number;
  hasStrongMatch: boolean;
  hasPhraseMatch: boolean;
  hasUnmatchedOovEntity: boolean;
}

const MIN_EXPLAIN_SCORE = 5.0;
const MIN_EXPLAIN_COVERAGE = 0.28;
const MIN_EXPLAIN_BODY_ONLY_SCORE = 6.5;

const MIN_SEARCH_SCORE = 3.5;
const MIN_SEARCH_COVERAGE = 0.22;
const MIN_SEARCH_BODY_ONLY_SCORE = 5.0;

// Typo tolerance via MiniSearch's radix-tree SearchableMap.fuzzyGet(): unknown alphabetic tokens
// of >= 6 chars (same first letter) snap to the closest known stem (distance <= 1, or <= 2 from 8 chars).
// Ties resolve by distance, then alphabetically.
function correctTypo(token: string): string {
  const h = hand();
  if (
    token.length < 6 ||
    !/^[a-z]+$/.test(token) ||
    h.stemDf.has(stemToken(token)) ||
    GENERATED?.stems.has(stemToken(token))
  ) {
    return token;
  }
  const max = token.length >= 8 ? 2 : 1;
  let best = token;
  let bestDist = max + 1;
  for (const [candidate, [, dist]] of h.vocab.fuzzyGet(token, max)) {
    if (candidate[0] !== token[0]) continue;
    if (dist < bestDist || (dist === bestDist && candidate < best)) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

interface PreparedQueryToken {
  token: string;
  stem: string;
  idf: number;
}

interface PreparedClause {
  clause: string;
  paddedQueryPhrase: string;
  tokens: PreparedQueryToken[];
  totalQueryIdf: number;
}

const CLAUSE_CACHE = new Map<string, PreparedClause>();
const MAX_CLAUSE_CACHE = 512;

function extractQueryTokens(clause: string): string[] {
  const raw = tokenize(clause)
    .filter((t) => !STOPWORDS.has(t))
    .map(correctTypo);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of raw) {
    const key = stemToken(t);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

const LOCALIZED_SCRIPT_RE =
  /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Cyrillic}]/u;

function translateLocalizedQuery(raw: string): string {
  return LOCALIZED_SCRIPT_RE.test(raw) ? translateQueryToEnglish(raw).translated : raw;
}

function prepareClause(clause: string): PreparedClause {
  const cached = lruGet(CLAUSE_CACHE, clause);
  if (cached) return cached;

  const translated = translateLocalizedQuery(clause);
  const queryTokens = extractQueryTokens(translated);
  const paddedQueryPhrase = ` ${normalizePhrase(translated)} `;
  const tokens: PreparedQueryToken[] = [];
  let totalQueryIdf = 0;

  for (const token of queryTokens) {
    const stem = stemToken(token);
    const idf = stemIdf(stem);
    totalQueryIdf += idf;
    tokens.push({ token, stem, idf });
  }

  const prepared: PreparedClause = {
    clause,
    paddedQueryPhrase,
    tokens,
    totalQueryIdf,
  };
  lruSet(CLAUSE_CACHE, clause, prepared, MAX_CLAUSE_CACHE);
  return prepared;
}

function buildMiniQuery(prepared: PreparedClause): Query {
  return {
    combineWith: "OR",
    queries: prepared.tokens.flatMap(({ token, stem }): Query[] =>
      stem === token
        ? [{ queries: [token], fields: [...ALL_SEARCH_FIELDS] }]
        : [
            { queries: [token], fields: [...EXACT_FIELDS] },
            { queries: [stem], fields: [...STEM_FIELDS] },
          ],
    ),
  };
}

function scoreMiniResult(
  idx: IndexedEntry,
  hit: SearchResult,
  prepared: PreparedClause,
): ScoredMatch | null {
  const { paddedQueryPhrase, tokens, totalQueryIdf } = prepared;
  if (tokens.length === 0) return null;

  let phraseBonus = 0;
  let matchedQueryIdf = 0;
  let strongMatchedQueryIdf = 0;
  let matchedTokenCount = 0;
  let hasStrongMatch = false;
  let hasPhraseMatch = false;
  let hasUnmatchedOovEntity = false;
  const knownStems = hand().stemDf;

  // Direct entry id match
  if (
    paddedQueryPhrase.includes(idx.paddedId) ||
    paddedQueryPhrase.includes(idx.paddedSpacedId)
  ) {
    phraseBonus += 15;
    hasStrongMatch = true;
    hasPhraseMatch = true;
  }

  // Exact multi-word keyword phrase matches (e.g. "omen of whittling", "kalandra touch", "block cap")
  for (const kw of idx.multiWordKeywords) {
    if (paddedQueryPhrase.includes(kw.paddedPhrase)) {
      phraseBonus += kw.phraseBonus;
      hasStrongMatch = true;
      hasPhraseMatch = true;
    }
  }

  for (const { token: t, stem: s, idf: w } of tokens) {
    const exactFields = hit.match[t];
    const stemFields = s === t ? undefined : hit.match[s];
    const hasExact = exactFields !== undefined && exactFields.length > 0;
    const hasStem = stemFields !== undefined && stemFields.length > 0;

    if (hasExact || hasStem) {
      matchedTokenCount += 1;
      matchedQueryIdf += w;
      const tokenStrong =
        (hasExact && exactFields.some((f) => STRONG_FIELD_SET.has(f))) ||
        (hasStem && stemFields.some((f) => STRONG_FIELD_SET.has(f)));
      if (tokenStrong) {
        hasStrongMatch = true;
        strongMatchedQueryIdf += w;
      }
    } else if (t.length >= 4 && /^[a-z]+$/.test(t) && !knownStems.has(s)) {
      hasUnmatchedOovEntity = true;
    }
  }

  const rawScore = hit.score * MINISEARCH_BM25_SCALE + phraseBonus;
  if (rawScore <= 0) return null;

  const idfCoverage = totalQueryIdf > 0 ? matchedQueryIdf / totalQueryIdf : 0;
  const finalScore = Number((rawScore * (0.4 + 0.6 * idfCoverage)).toFixed(2));
  if (finalScore <= 0) return null;

  return {
    entry: idx.entry,
    rawScore,
    finalScore,
    idfCoverage,
    strongMatchedQueryIdf,
    matchedTokenCount,
    queryTokenCount: tokens.length,
    hasStrongMatch,
    hasPhraseMatch,
    hasUnmatchedOovEntity,
  };
}

function compareScoredMatches(a: ScoredMatch, b: ScoredMatch): number {
  const aFullPhrase = a.hasPhraseMatch && a.idfCoverage >= 0.99;
  const bFullPhrase = b.hasPhraseMatch && b.idfCoverage >= 0.99;
  if (aFullPhrase !== bFullPhrase) return bFullPhrase ? 1 : -1;
  if (b.finalScore !== a.finalScore) return b.finalScore - a.finalScore;
  if (b.strongMatchedQueryIdf !== a.strongMatchedQueryIdf) {
    return b.strongMatchedQueryIdf - a.strongMatchedQueryIdf;
  }
  if (b.idfCoverage !== a.idfCoverage) return b.idfCoverage - a.idfCoverage;
  return b.rawScore - a.rawScore;
}

function isConfidentExplainMatch(m: ScoredMatch): boolean {
  if (m.finalScore < MIN_EXPLAIN_SCORE) return false;
  if (!m.hasPhraseMatch && m.idfCoverage < MIN_EXPLAIN_COVERAGE) return false;
  // One incidental generic token must not answer a multi-token query for an unknown named entity.
  if (!m.hasPhraseMatch && m.matchedTokenCount < 2 && m.queryTokenCount >= 3) return false;
  // An unmatched out-of-vocabulary entity word (absent from both corpus and entry) with no phrase
  // match and under half the query IDF covered means we are guessing off generic/partial overlap.
  if (!m.hasPhraseMatch && m.hasUnmatchedOovEntity && m.idfCoverage < 0.5) return false;
  if (!m.hasStrongMatch && (m.matchedTokenCount < 2 || m.finalScore < MIN_EXPLAIN_BODY_ONLY_SCORE)) {
    return false;
  }
  return true;
}

function isConfidentSearchMatch(m: ScoredMatch): boolean {
  if (m.finalScore < MIN_SEARCH_SCORE) return false;
  if (!m.hasPhraseMatch && m.idfCoverage < MIN_SEARCH_COVERAGE) return false;
  // One incidental token must not answer a longer multi-token query. Without this, a lone
  // shared keyword (e.g. "harvest" in "harvest horticrafting seed enchantment") can clear the
  // bar purely because adding unrelated corpus entries shifts IDF coverage.
  if (!m.hasPhraseMatch && m.matchedTokenCount < 2 && m.queryTokenCount >= 3) return false;
  if (!m.hasPhraseMatch && m.hasUnmatchedOovEntity && m.idfCoverage < 0.5) return false;
  if (!m.hasStrongMatch && (m.matchedTokenCount < 2 || m.finalScore < MIN_SEARCH_BODY_ONLY_SCORE)) {
    return false;
  }
  return true;
}

function rankMiniIndex(
  mini: MiniSearch<SearchDoc>,
  indexedById: Map<string, IndexedEntry>,
  prepared: PreparedClause,
  catLower?: string,
): ScoredMatch[] {
  if (prepared.tokens.length === 0) return [];
  const hits = mini.search(
    buildMiniQuery(prepared),
    catLower ? { filter: (r) => r.category === catLower } : undefined,
  );
  const results: ScoredMatch[] = [];
  for (const hit of hits) {
    const idx = indexedById.get(String(hit.id));
    if (!idx) continue;
    const m = scoreMiniResult(idx, hit, prepared);
    if (m) results.push(m);
  }
  return results.sort(compareScoredMatches);
}

// Hand-written entries first; generated entities answer when no hand entry explicitly owns the query
// or when the query names a dedicated generated Essence entry exactly (e.g. "Essence of the Breach").
function rankClause(prepared: PreparedClause, confident: (m: ScoredMatch) => boolean): ScoredMatch[] {
  const h = hand();
  const handMatches = rankMiniIndex(h.mini, h.indexedById, prepared);
  const handTop = handMatches[0];
  const handOk = handTop !== undefined && confident(handTop);
  const hits = nameHits(prepared.paddedQueryPhrase);
  const queryPhrase = prepared.paddedQueryPhrase.trim();
  const exactEssenceHit = hits.some(
    (entry) => entry.category === "essence" && normalizePhrase(entry.topic) === queryPhrase,
  );
  const handOwnsQuery =
    handOk &&
    (handTop.hasPhraseMatch ||
      (prepared.tokens.length >= 2 && handTop.idfCoverage >= 0.99) ||
      (prepared.tokens.length === 1 &&
        [...handTop.entry.keywords, ...(handTop.entry.aliases ?? [])].some(
          (kw) => normalizePhrase(kw) === queryPhrase,
        )));
  if (handOwnsQuery && !exactEssenceHit) return handMatches;
  if (hits.length > 0) {
    const tokens = prepared.tokens.length;
    const synthetic = hits.map((entry, i): ScoredMatch => ({
      entry,
      rawScore: 100 - i,
      finalScore: 100 - i,
      idfCoverage: 1,
      strongMatchedQueryIdf: 100 - i,
      matchedTokenCount: tokens,
      queryTokenCount: tokens,
      hasStrongMatch: true,
      hasPhraseMatch: true,
      hasUnmatchedOovEntity: false,
    }));
    return [...synthetic, ...handMatches];
  }
  if (handOk) return handMatches;
  const gIdx = generated();
  const gen = rankMiniIndex(gIdx.mini, gIdx.indexedById, prepared);
  // Generated entities are many and short-named, so a lone shared word must not count as a confident match.
  const g = gen[0];
  return g !== undefined && confident(g) && (g.hasPhraseMatch || g.idfCoverage >= 0.6) ? gen : handMatches;
}

const CLAUSE_SPLIT_RE = /[;\n]+|\s+\|\s+/;

function splitCompoundClauses(query: string): PreparedClause[] {
  const out: PreparedClause[] = [];
  for (const rawPart of query.split(CLAUSE_SPLIT_RE)) {
    const trimmed = rawPart.trim();
    if (!trimmed) continue;
    const prepared = prepareClause(trimmed);
    if (prepared.tokens.length > 0) {
      out.push(prepared);
    }
  }
  return out;
}

export interface SubqueryMatchSummary {
  query: string;
  matched_id: string | null;
  topic: string | null;
  score: number;
}

export interface ExplainMechanicResult {
  patch: string;
  query: string;
  matched: MechanicEntry | null;
  matches: MechanicEntry[];
  related: Array<{ id: string; topic: string; summary: string }>;
  subqueries?: SubqueryMatchSummary[];
  /** Closest weak matches when nothing is confident; `matched` stays null. */
  low_confidence_candidates?: Array<{ id: string; topic: string; summary: string }>;
  note?: string;
  coverage_gap?: string;
}

export function explainMechanic(topic: string): ExplainMechanicResult {
  const cached = lruGet(EXPLAIN_CACHE, topic);
  if (cached) return cached;

  const result = computeExplainMechanic(topic);
  lruSet(EXPLAIN_CACHE, topic, result, MAX_RESULT_CACHE);
  return result;
}

function computeExplainMechanic(topic: string): ExplainMechanicResult {
  const clauses = splitCompoundClauses(topic);

  if (clauses.length === 0) {
    return {
      patch: "1.0.0",
      query: topic,
      matched: null,
      matches: [],
      related: [],
      note: "Empty or non-specific mechanics query. Provide a PoE2 1.0 mechanic, item, crafting lever, or ailment topic.",
      coverage_gap: `Uncovered topic: ${topic.trim() || "(empty query)"}`,
    };
  }

  // Compound / multi-question query separated by ';', newlines, or ' | '
  if (clauses.length > 1) {
    const subqueries: SubqueryMatchSummary[] = [];
    const primaryMatches: MechanicEntry[] = [];
    const primaryIds = new Set<string>();
    const secondaryPool = new Map<string, ScoredMatch>();
    const unmatchedClauses: string[] = [];

    for (const preparedClause of clauses) {
      const ranked = rankClause(preparedClause, isConfidentExplainMatch);
      const top = ranked[0];
      if (top && isConfidentExplainMatch(top)) {
        subqueries.push({
          query: preparedClause.clause,
          matched_id: top.entry.id,
          topic: top.entry.topic,
          score: top.finalScore,
        });
        if (!primaryIds.has(top.entry.id)) {
          primaryIds.add(top.entry.id);
          primaryMatches.push(top.entry);
        }
        for (const extra of ranked.slice(1, 3)) {
          if (!isConfidentSearchMatch(extra)) continue;
          const prev = secondaryPool.get(extra.entry.id);
          if (!prev || extra.finalScore > prev.finalScore) {
            secondaryPool.set(extra.entry.id, extra);
          }
        }
      } else {
        subqueries.push({
          query: preparedClause.clause,
          matched_id: null,
          topic: null,
          score: top?.finalScore ?? 0,
        });
        unmatchedClauses.push(preparedClause.clause);
      }
    }

    const matched = primaryMatches[0] ?? null;
    if (!matched) {
      return {
        patch: "1.0.0",
        query: topic,
        matched: null,
        matches: [],
        related: [],
        subqueries,
        note: `No confident match found in the PoE2 1.0 mechanics knowledge base for "${topic}". Verify against live PoE2 1.0 game data or patch notes instead of extrapolating from unrelated entries.`,
        coverage_gap: `Uncovered topics: ${unmatchedClauses.join("; ")}`,
      };
    }

    // Related includes the additional matched topics first, followed by top secondary matches
    const relatedEntries: MechanicEntry[] = [...primaryMatches.slice(1)];
    const relatedIds = new Set<string>([matched.id, ...relatedEntries.map((e) => e.id)]);
    const extras = [...secondaryPool.values()].sort(compareScoredMatches);
    for (const extra of extras) {
      if (relatedEntries.length >= Math.max(3, primaryMatches.length - 1)) break;
      if (relatedIds.has(extra.entry.id)) continue;
      relatedIds.add(extra.entry.id);
      relatedEntries.push(extra.entry);
    }

    const related = relatedEntries.map((e) => ({
      id: e.id,
      topic: e.topic,
      summary: e.summary,
    }));

    const result: ExplainMechanicResult = {
      patch: "1.0.0",
      query: topic,
      matched,
      matches: primaryMatches,
      related,
      subqueries,
    };

    if (unmatchedClauses.length > 0) {
      result.note = `Matched ${clauses.length - unmatchedClauses.length} of ${clauses.length} sub-queries. No verified PoE2 1.0 knowledge base entry covers: ${unmatchedClauses.map((c) => `"${c}"`).join(", ")}.`;
      result.coverage_gap = `Uncovered sub-queries: ${unmatchedClauses.join("; ")}`;
    }

    return result;
  }

  // Single-topic query
  const ranked = rankClause(clauses[0]!, isConfidentExplainMatch);
  const top = ranked[0];

  if (!top || !isConfidentExplainMatch(top)) {
    const weak = lowConfidenceCandidates(ranked).slice(0, 3);
    return {
      patch: "1.0.0",
      query: topic,
      matched: null,
      matches: [],
      related: [],
      ...(weak.length > 0
        ? { low_confidence_candidates: weak.map((m) => ({ id: m.entry.id, topic: m.entry.topic, summary: m.entry.summary })) }
        : {}),
      note: `No confident match found in the PoE2 1.0 mechanics knowledge base for "${topic}". Verify against live PoE2 1.0 game data or patch notes instead of extrapolating from unrelated entries.`,
      coverage_gap: `Uncovered topic: ${topic.trim()}`,
    };
  }

  const related = ranked
    .slice(1)
    .filter((m) => isConfidentSearchMatch(m))
    .slice(0, 3)
    .map((x) => ({ id: x.entry.id, topic: x.entry.topic, summary: x.entry.summary }));

  return {
    patch: "1.0.0",
    query: topic,
    matched: top.entry,
    matches: [top.entry],
    related,
  };
}

export type KnowledgeConfidence = "high" | "low" | "linked";

export interface KnowledgeResultMeta {
  id: string;
  confidence: KnowledgeConfidence;
  score: number;
  /** Why a linked entry is included (set when confidence is "linked"). */
  via?: string;
  /** Id of the result that links to this one. */
  linked_from?: string;
}

const entryById = (id: string): MechanicEntry | undefined => hand().byId.get(id) ?? generated().byId.get(id);

// Appends entries linked from the top results (while room remains under `limit`).
function withLinks(
  scored: ScoredMatch[],
  confidence: KnowledgeConfidence,
  limit: number,
  allowed: (id: string) => boolean,
): { results: MechanicEntry[]; result_meta: KnowledgeResultMeta[] } {
  const results: MechanicEntry[] = [];
  const result_meta: KnowledgeResultMeta[] = [];
  const seen = new Set<string>();
  for (const m of scored.slice(0, limit)) {
    if (seen.has(m.entry.id)) continue;
    seen.add(m.entry.id);
    results.push(m.entry);
    result_meta.push({ id: m.entry.id, confidence, score: m.finalScore });
  }
  for (const m of [...results.slice(0, 3)]) {
    for (const link of m.related ?? []) {
      if (results.length >= limit) return { results, result_meta };
      const target = entryById(link.id);
      if (!target || seen.has(link.id) || !allowed(link.id)) continue;
      seen.add(link.id);
      results.push(target);
      result_meta.push({ id: target.id, confidence: "linked", score: 0, via: link.via, linked_from: m.id });
    }
  }
  return { results, result_meta };
}

// Best weak candidates when nothing clears the confident thresholds.
function lowConfidenceCandidates(ranked: ScoredMatch[]): ScoredMatch[] {
  return ranked.filter((m) => m.matchedTokenCount * 2 >= m.queryTokenCount && (m.hasPhraseMatch || (m.hasStrongMatch && m.idfCoverage >= 0.15)));
}

export interface SearchKnowledgeResult {
  patch: string;
  query: string;
  results: MechanicEntry[];
  result_meta?: KnowledgeResultMeta[];
  confidence?: "high" | "low";
  note?: string;
  coverage_gap?: string;
}

export function searchKnowledge(
  query: string,
  opts: { category?: string; limit?: number } = {},
): SearchKnowledgeResult {
  const limit = opts.limit ?? 5;
  if (!query.trim()) {
    throw new KnowledgeQueryError(
      "poe2_search_knowledge requires a non-empty query (keyword, mechanic, item, or category).",
    );
  }
  const catLower = opts.category?.toLowerCase();
  const cacheKey = `${catLower ?? ""}\0${limit}\0${query}`;
  const cached = lruGet(SEARCH_CACHE, cacheKey);
  if (cached) return cached;

  const result = computeSearchKnowledge(query, limit, opts.category, catLower);
  lruSet(SEARCH_CACHE, cacheKey, result, MAX_RESULT_CACHE);
  return result;
}

function computeSearchKnowledge(
  query: string,
  limit: number,
  category?: string,
  catLower?: string,
): SearchKnowledgeResult {
  const isGenCat = isGeneratedCategory(category);
  const allowed = (id: string): boolean => {
    const entry = entryById(id);
    if (!entry) return false;
    return catLower ? entry.category.toLowerCase() === catLower : true;
  };
  const rank = (prepared: PreparedClause, confident: (m: ScoredMatch) => boolean): ScoredMatch[] => {
    if (!catLower) return rankClause(prepared, confident);
    if (isGenCat) {
      const gIdx = generated();
      return rankMiniIndex(gIdx.mini, gIdx.indexedById, prepared, catLower);
    }
    const h = hand();
    return rankMiniIndex(h.mini, h.indexedById, prepared, catLower);
  };

  const clauses = splitCompoundClauses(query);
  if (clauses.length === 0) {
    return {
      patch: "1.0.0",
      query,
      results: [],
      note: `No searchable mechanics terms found in "${query}".`,
      coverage_gap: `Uncovered query: ${query.trim()}`,
    };
  }

  if (clauses.length > 1) {
    const picked: MechanicEntry[] = [];
    const seen = new Set<string>();
    const remaining = new Map<string, ScoredMatch>();

    for (const clause of clauses) {
      const ranked = rank(clause, isConfidentSearchMatch).filter(isConfidentSearchMatch);
      const top = ranked[0];
      if (top && !seen.has(top.entry.id)) {
        seen.add(top.entry.id);
        picked.push(top.entry);
      }
      for (const extra of ranked.slice(1)) {
        const prev = remaining.get(extra.entry.id);
        if (!prev || extra.finalScore > prev.finalScore) {
          remaining.set(extra.entry.id, extra);
        }
      }
    }

    for (const extra of [...remaining.values()].sort(compareScoredMatches)) {
      if (picked.length >= limit) break;
      if (seen.has(extra.entry.id)) continue;
      seen.add(extra.entry.id);
      picked.push(extra.entry);
    }

    const trimmed = picked.slice(0, limit);
    if (trimmed.length === 0) {
      return {
        patch: "1.0.0",
        query,
        results: [],
        note: `No confident matches found in the PoE2 1.0 knowledge base for "${query}".`,
        coverage_gap: `Uncovered query: ${query.trim()}`,
      };
    }
    const meta: KnowledgeResultMeta[] = trimmed.map((e) => ({
      id: e.id,
      confidence: "high",
      score: remaining.get(e.id)?.finalScore ?? 0,
    }));
    return { patch: "1.0.0", query, results: trimmed, result_meta: meta, confidence: "high" };
  }

  const all = rank(clauses[0]!, isConfidentSearchMatch);
  const confident = all.filter(isConfidentSearchMatch);
  if (confident.length > 0) {
    return { patch: "1.0.0", query, ...withLinks(confident, "high", limit, allowed), confidence: "high" };
  }

  const weak = lowConfidenceCandidates(all);
  if (weak.length > 0) {
    return {
      patch: "1.0.0",
      query,
      ...withLinks(weak, "low", Math.min(limit, 3), allowed),
      confidence: "low",
      note: `No confident match for "${query}"; returning the closest low-confidence candidates. Verify against live PoE2 1.0 data before relying on them.`,
    };
  }

  return {
    patch: "1.0.0",
    query,
    results: [],
    note: `No confident matches found in the PoE2 1.0 knowledge base for "${query}".`,
    coverage_gap: `Uncovered query: ${query.trim()}`,
  };
}

// ---------------------------------------------------------------------------
// Deterministic Cross-DB Scaling / Conversion Scanner (PoE 2 1.0)
// ---------------------------------------------------------------------------

export type MechanismScalingScope = "all" | "equipment" | "skills";
export type MechanismScalingSource = "unique" | "mod_pool" | "gem";
export type MechanismScalingKind = "scaling" | "conversion" | "cost_sacrifice";

export interface MechanismScalingHit {
  source: MechanismScalingSource;
  name: string;
  item_class?: string;
  mod_side?: "prefix" | "suffix";
  ilvl?: number;
  group?: string;
  gem_type?: string;
  tags?: string[];
  matched_term: string;
  kinds: MechanismScalingKind[];
  text: string;
  target: "self" | "enemy";
  score: number;
}

export interface MechanismScalingResult {
  patch: "1.0.0";
  core_stat: string;
  expanded_terms: string[];
  scope: MechanismScalingScope;
  total_matches: number;
  matches: MechanismScalingHit[];
  counts: {
    unique: number;
    mod_pool: number;
    gem: number;
  };
}

const POE2_CORE_STAT_SYNONYMS: Record<string, readonly string[]> = {
  life: ["life", "maximum life"],
  "max life": ["maximum life", "life"],
  "maximum life": ["maximum life", "life"],
  es: ["energy shield", "maximum energy shield"],
  "energy shield": ["energy shield", "maximum energy shield"],
  mana: ["mana", "maximum mana"],
  "max mana": ["maximum mana", "mana"],
  "maximum mana": ["maximum mana", "mana"],
  spirit: ["spirit", "maximum spirit"],
  "max spirit": ["maximum spirit", "spirit"],
  "maximum spirit": ["maximum spirit", "spirit"],
  armour: ["armour"],
  armor: ["armour"],
  ev: ["evasion", "evasion rating"],
  evasion: ["evasion", "evasion rating"],
  deflect: ["deflection", "deflection rating"],
  deflection: ["deflection", "deflection rating"],
  str: ["strength"],
  strength: ["strength"],
  dex: ["dexterity"],
  dexterity: ["dexterity"],
  int: ["intelligence"],
  intelligence: ["intelligence"],
  attribute: ["attributes", "strength", "dexterity", "intelligence"],
  attributes: ["attributes", "strength", "dexterity", "intelligence"],
  crit: ["critical hit chance", "critical damage bonus"],
  "crit chance": ["critical hit chance"],
  "crit damage": ["critical damage bonus"],
  "critical hit chance": ["critical hit chance"],
  "critical damage bonus": ["critical damage bonus"],
  ward: ["sorcery ward", "ward"],
  "sorcery ward": ["sorcery ward", "ward"],
  charge: ["power charge", "frenzy charge", "endurance charge"],
  charges: ["power charge", "frenzy charge", "endurance charge"],
  "power charge": ["power charge", "power charges"],
  "frenzy charge": ["frenzy charge", "frenzy charges"],
  "endurance charge": ["endurance charge", "endurance charges"],
  rage: ["rage"],
  bleed: ["bleed", "bleeding"],
  bleeding: ["bleeding", "bleed"],
  ignite: ["ignite"],
  poison: ["poison"],
  shock: ["shock"],
  chill: ["chill"],
  freeze: ["freeze"],
  block: ["block", "block chance"],
  phys: ["physical"],
  physical: ["physical"],
  elem: ["elemental"],
  elemental: ["elemental"],
  fire: ["fire"],
  cold: ["cold"],
  lightning: ["lightning"],
  chaos: ["chaos"],
  spell: ["spell", "spells"],
  attack: ["attack", "attacks"],
  projectile: ["projectile", "projectiles"],
  minion: ["minion", "minions"],
  totem: ["totem", "totems"],
  flask: ["flask", "life flask", "mana flask"],
  charm: ["charm", "charms"],
};

const SCALING_NOISE_RE =
  /life leech|mana leech|regenerat(?:ed|ion) per second|regenerate |on kill|on hit|recouped as life/i;

const SCALING_PER_RE = /\bper\s+/i;
const SCALING_CONVERSION_RE = /\bas\s+extra\b|\bconverted\b|\bgain\s+/i;
const SCALING_COST_SACRIFICE_RE = /\bcosts?\b|\bsacrifice\b/i;

const ENEMY_DEBUFF_RE =
  /\b(?:map monsters?|monsters?\s+gain|enemies?\s+(?:have|take|suffer|gain|are|within)|inflicted\s+on\s+enemies|per\s+enemy\s+killed|when\s+hit\s+by\s+an\s+enemy)\b/i;

const SELF_SCALING_CUE_RE =
  /\b(?:as\s+extra|converted\s+to|equal\s+to|per\s+\d+|more\s+[\w\s]{0,20}damage|sacrifice\s+(?:\(?\d|your))\b/i;

const VERSION_HEADER_RE = /^Version:/i;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function expandCoreStatTerms(coreStat: string): string[] {
  const normalized = normalizeRaw(coreStat)
    .replace(/\barmor\b/g, "armour")
    .replace(/\bdefense\b/g, "defence")
    .replace(/\s+/g, " ")
    .trim();
  const terms: string[] = [];
  const seen = new Set<string>();
  const add = (term: string): void => {
    const clean = term.trim().toLowerCase();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    terms.push(clean);
  };

  const mapped = POE2_CORE_STAT_SYNONYMS[normalized];
  if (mapped) {
    for (const term of mapped) add(term);
  } else {
    add(normalized);
  }
  return terms;
}

function detectScalingKinds(text: string): MechanismScalingKind[] {
  const kinds: MechanismScalingKind[] = [];
  if (SCALING_PER_RE.test(text)) kinds.push("scaling");
  if (SCALING_CONVERSION_RE.test(text)) kinds.push("conversion");
  if (SCALING_COST_SACRIFICE_RE.test(text)) kinds.push("cost_sacrifice");
  return kinds;
}

function scoreScalingHit(
  source: MechanismScalingSource,
  text: string,
  kinds: readonly MechanismScalingKind[],
): { target: "self" | "enemy"; score: number } {
  let score = 0;
  for (const k of kinds) {
    if (k === "conversion") score += 35;
    else if (k === "scaling") score += 30;
    else score += 25;
  }
  if (kinds.length > 1) {
    score += (kinds.length - 1) * 15;
  }
  if (source === "unique") score += 5;

  const isEnemy = ENEMY_DEBUFF_RE.test(text);
  if (isEnemy) {
    score -= 40;
    return { target: "enemy", score };
  }
  if (SELF_SCALING_CUE_RE.test(text)) {
    score += 15;
  }
  return { target: "self", score };
}

const SOURCE_RANK: Record<MechanismScalingSource, number> = {
  unique: 0,
  mod_pool: 1,
  gem: 2,
};

/**
 * Deterministically scans bundled PoE 2 1.0 uniques, mod-pool tiers, and gems
 * for scaling (`per `), conversion/extra (`as extra`, `converted`, `gain `),
 * and cost/sacrifice (`cost`, `sacrifice`) interactions referencing `coreStat`.
 */
export function scanMechanismScaling(
  coreStat: string,
  opts: { scope?: MechanismScalingScope; limit?: number } = {},
): MechanismScalingResult {
  if (!coreStat.trim()) {
    throw new KnowledgeQueryError(
      "scanMechanismScaling requires a non-empty coreStat (e.g. 'life', 'energy shield', 'spirit', 'strength').",
    );
  }
  const scope: MechanismScalingScope = opts.scope ?? "all";
  const limit = opts.limit ?? 30;
  const expandedTerms = expandCoreStatTerms(coreStat);
  const termMatchers = expandedTerms.map((term) => ({
    term,
    re: new RegExp(`(?:^|[^a-z0-9])${escapeRegex(term)}(?:$|[^a-z0-9])`, "i"),
  }));

  const findMatchedTerm = (text: string): string | null => {
    for (const m of termMatchers) {
      if (m.re.test(text)) return m.term;
    }
    return null;
  };

  const hits: MechanismScalingHit[] = [];
  const counts = { unique: 0, mod_pool: 0, gem: 0 };

  if (scope === "all" || scope === "equipment") {
    // 1. Uniques
    const entities = loadEntitiesPack10();
    const seenUniqueLines = new Set<string>();
    for (const u of entities.uniques) {
      for (const rawLine of u.m) {
        const line = rawLine.trim();
        if (!line || VERSION_HEADER_RE.test(line)) continue;
        if (SCALING_NOISE_RE.test(line)) continue;
        const matchedTerm = findMatchedTerm(line);
        if (!matchedTerm) continue;
        const kinds = detectScalingKinds(line);
        if (kinds.length === 0) continue;
        const dedupeKey = `${u.n.toLowerCase()}|${line.toLowerCase()}`;
        if (seenUniqueLines.has(dedupeKey)) continue;
        seenUniqueLines.add(dedupeKey);
        const { target, score } = scoreScalingHit("unique", line, kinds);
        counts.unique += 1;
        hits.push({
          source: "unique",
          name: u.n,
          ...(u.c ? { item_class: u.c } : {}),
          matched_term: matchedTerm,
          kinds,
          text: line,
          target,
          score,
        });
      }
    }

    // 2. Mod-pool tiers (deduped by group / level / text)
    const modPools = loadBundledModPools();
    const seenTierKeys = new Set<string>();
    for (const [clsName, spec] of Object.entries(modPools.classes)) {
      for (const tier of spec.tiers ?? []) {
        const text = tier.text.trim();
        if (!text || SCALING_NOISE_RE.test(text)) continue;
        const matchedTerm = findMatchedTerm(text);
        if (!matchedTerm) continue;
        const kinds = detectScalingKinds(text);
        if (kinds.length === 0) continue;
        const dedupeKey = `${tier.group}|${tier.ilvl}|${text.toLowerCase()}`;
        if (seenTierKeys.has(dedupeKey)) continue;
        seenTierKeys.add(dedupeKey);
        const { target, score } = scoreScalingHit("mod_pool", text, kinds);
        counts.mod_pool += 1;
        hits.push({
          source: "mod_pool",
          name: tier.name || tier.id,
          item_class: clsName,
          mod_side: tier.side,
          ilvl: tier.ilvl,
          group: tier.group,
          matched_term: matchedTerm,
          kinds,
          text,
          target,
          score,
        });
      }
    }
  }

  if (scope === "all" || scope === "skills") {
    // 3. Gems
    const entities = loadEntitiesPack10();
    const seenGems = new Set<string>();
    for (const g of entities.gems) {
      const gemSearchText = [g.n, g.t === "spirit" ? "spirit" : "", ...g.g].filter(Boolean).join(" ");
      if (SCALING_NOISE_RE.test(gemSearchText)) continue;
      const matchedTerm = findMatchedTerm(gemSearchText);
      if (!matchedTerm) continue;
      const kinds = detectScalingKinds(gemSearchText);
      if (kinds.length === 0) continue;
      const dedupeKey = `${g.n.toLowerCase()}|${g.t}`;
      if (seenGems.has(dedupeKey)) continue;
      seenGems.add(dedupeKey);
      const displayText = `${g.n} [${g.t}]${g.g.length ? ` (${g.g.join(", ")})` : ""}`;
      const { target, score } = scoreScalingHit("gem", g.n, kinds);
      counts.gem += 1;
      hits.push({
        source: "gem",
        name: g.n,
        gem_type: g.t,
        tags: [...g.g],
        matched_term: matchedTerm,
        kinds,
        text: displayText,
        target,
        score,
      });
    }
  }

  hits.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (SOURCE_RANK[a.source] !== SOURCE_RANK[b.source]) {
      return SOURCE_RANK[a.source] - SOURCE_RANK[b.source];
    }
    const nameCmp = a.name.localeCompare(b.name);
    if (nameCmp !== 0) return nameCmp;
    return a.text.localeCompare(b.text);
  });

  return {
    patch: "1.0.0",
    core_stat: coreStat,
    expanded_terms: expandedTerms,
    scope,
    total_matches: hits.length,
    matches: hits.slice(0, Math.max(0, limit)),
    counts,
  };
}

