import { POE2_MECHANICS_1_0 } from "../data/mechanics-1.0.js";
import type { MechanicEntry } from "../types.js";
import { GENERATED_CATEGORIES, getGeneratedEntries } from "./generated.js";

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
  catalyzing: "catalysing",
  homogenizing: "homogenising",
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

function tokenize(raw: string, opts: { splitHyphens?: boolean } = {}): string[] {
  const norm = normalizeRaw(raw);
  const pattern = opts.splitHyphens
    ? /[a-z0-9]+(?:[.%+][a-z0-9]+)*|[+-]\d+%?|\d+%/g
    : /[a-z0-9]+(?:[.%+-][a-z0-9]+)*|[+-]\d+%?|\d+%/g;
  const matches = norm.match(pattern) ?? [];
  return matches.filter((t) => t.length >= 2);
}

function stemToken(token: string): string {
  const aliased = TOKEN_ALIASES[token];
  if (aliased) return aliased;
  if (token.length <= 3) return token;
  if (token.endsWith("ies") && token.length >= 5) {
    return `${token.slice(0, -3)}y`;
  }
  if (token.endsWith("ing") && token.length >= 6) {
    return token.slice(0, -3);
  }
  if (token.endsWith("ed") && token.length >= 5) {
    return token.slice(0, -2);
  }
  if (/(?:ss|sh|ch|x)es$/.test(token) && token.length >= 5) {
    return token.slice(0, -2);
  }
  if (
    token.endsWith("s") &&
    token.length >= 4 &&
    !/(?:ss|us|is|os|as)$/.test(token)
  ) {
    return token.slice(0, -1);
  }
  return token;
}

function toTokenAndStemSets(tokens: string[]): { exact: Set<string>; stems: Set<string> } {
  const exact = new Set<string>();
  const stems = new Set<string>();
  for (const t of tokens) {
    exact.add(t);
    stems.add(stemToken(t));
  }
  return { exact, stems };
}

interface IndexedEntry {
  entry: MechanicEntry;
  idExact: Set<string>;
  idStems: Set<string>;
  topicExact: Set<string>;
  topicStems: Set<string>;
  keywordSingleExact: Set<string>;
  keywordSingleStems: Set<string>;
  keywordPartExact: Set<string>;
  keywordPartStems: Set<string>;
  multiWordKeywords: Array<{ phrase: string; contentStems: string[] }>;
  categoryExact: Set<string>;
  categoryStems: Set<string>;
  summaryExact: Set<string>;
  summaryStems: Set<string>;
  bodyExact: Set<string>;
  bodyStems: Set<string>;
  allStems: Set<string>;
}

function indexEntry(entry: MechanicEntry): IndexedEntry {
  const idTokens = [
    ...tokenize(entry.id, { splitHyphens: true }),
    ...tokenize(entry.id, { splitHyphens: false }),
  ];
  const idSets = toTokenAndStemSets(idTokens);
  const topicSets = toTokenAndStemSets(tokenize(entry.topic));
  const categorySets = toTokenAndStemSets(tokenize(entry.category));
  const summarySets = toTokenAndStemSets(tokenize(entry.summary));
  const bodySets = toTokenAndStemSets(tokenize([...entry.rules, ...entry.poe1Traps].join(" ")));

  const keywordSingleExact = new Set<string>();
  const keywordSingleStems = new Set<string>();
  const keywordPartExact = new Set<string>();
  const keywordPartStems = new Set<string>();
  const multiWordKeywords: Array<{ phrase: string; contentStems: string[] }> = [];

  for (const kw of [...entry.keywords, ...(entry.aliases ?? [])]) {
    const kwTokens = tokenize(kw);
    if (kwTokens.length === 1) {
      const only = kwTokens[0]!;
      keywordSingleExact.add(only);
      keywordSingleStems.add(stemToken(only));
    } else if (kwTokens.length > 1) {
      const phrase = normalizePhrase(kw);
      const contentStems = kwTokens
        .filter((t) => !STOPWORDS.has(t))
        .map((t) => stemToken(t));
      if (phrase) {
        multiWordKeywords.push({ phrase, contentStems });
      }
      for (const part of kwTokens) {
        if (STOPWORDS.has(part)) continue;
        keywordPartExact.add(part);
        keywordPartStems.add(stemToken(part));
      }
    }
  }

  const allStems = new Set<string>([
    ...idSets.stems,
    ...topicSets.stems,
    ...keywordSingleStems,
    ...keywordPartStems,
    ...categorySets.stems,
    ...summarySets.stems,
    ...bodySets.stems,
  ]);

  return {
    entry,
    idExact: idSets.exact,
    idStems: idSets.stems,
    topicExact: topicSets.exact,
    topicStems: topicSets.stems,
    keywordSingleExact,
    keywordSingleStems,
    keywordPartExact,
    keywordPartStems,
    multiWordKeywords,
    categoryExact: categorySets.exact,
    categoryStems: categorySets.stems,
    summaryExact: summarySets.exact,
    summaryStems: summarySets.stems,
    bodyExact: bodySets.exact,
    bodyStems: bodySets.stems,
    allStems,
  };
}

const INDEXED_ENTRIES: IndexedEntry[] = POE2_MECHANICS_1_0.map(indexEntry);

// Entities generated from the bundled data pack (uniques, bases, gems, key items, boss areas, monsters).
// Built lazily on the first search; hand-written entries always rank first and generated entries only
// answer when no hand-written entry is confident, or when the query names the entity exactly.
interface GeneratedIndex {
  /** Full scoring index; built on first use because it is the expensive part. */
  readonly pool: IndexedEntry[];
  byId: Map<string, MechanicEntry>;
  stems: Set<string>;
  /** Normalised topic phrases for exact-name hits, longest first. */
  names: Array<{ phrase: string; entry: MechanicEntry }>;
}
let GENERATED: GeneratedIndex | undefined;

function generated(): GeneratedIndex {
  if (GENERATED) return GENERATED;
  const entries = getGeneratedEntries();
  let pool: IndexedEntry[] | undefined;
  const stems = new Set<string>();
  for (const e of entries) for (const t of tokenize(e.topic)) stems.add(stemToken(t));
  const names = entries
    .map((entry) => ({ phrase: normalizePhrase(entry.topic.split(":")[0]!), entry }))
    .filter((n) => n.phrase.length >= 5 && n.entry.category !== "boss-area")
    .sort((a, b) => b.phrase.length - a.phrase.length || a.entry.id.localeCompare(b.entry.id));
  GENERATED = {
    get pool() {
      return (pool ??= entries.map(indexEntry));
    },
    byId: new Map(entries.map((e) => [e.id, e])),
    stems,
    names,
  };
  return GENERATED;
}

/** Generated entities whose exact name appears in the query (deduplicated, longest names first). */
function nameHits(clause: string): MechanicEntry[] {
  const padded = ` ${normalizePhrase(clause)} `;
  const hits: MechanicEntry[] = [];
  const seen = new Set<string>();
  for (const n of generated().names) {
    if (padded.includes(` ${n.phrase} `) && !seen.has(n.entry.topic)) {
      seen.add(n.entry.topic);
      hits.push(n.entry);
      if (hits.length >= 3) break;
    }
  }
  return hits;
}

function isGeneratedCategory(category?: string): boolean {
  return Boolean(category) && (GENERATED_CATEGORIES as readonly string[]).includes(category!.toLowerCase());
}

const DOC_COUNT = INDEXED_ENTRIES.length;
const STEM_DF = new Map<string, number>();
for (const idx of INDEXED_ENTRIES) {
  for (const s of idx.allStems) {
    STEM_DF.set(s, (STEM_DF.get(s) ?? 0) + 1);
  }
}

const OOV_IDF = Math.log((DOC_COUNT + 1) / 0.5);

function stemIdf(stem: string): number {
  const df = STEM_DF.get(stem);
  if (!df) return OOV_IDF;
  return Math.max(0.25, Math.log((DOC_COUNT + 1) / (df + 0.5)));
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
}

const MIN_EXPLAIN_SCORE = 5.0;
const MIN_EXPLAIN_COVERAGE = 0.28;
const MIN_EXPLAIN_BODY_ONLY_SCORE = 6.5;

const MIN_SEARCH_SCORE = 3.5;
const MIN_SEARCH_COVERAGE = 0.22;
const MIN_SEARCH_BODY_ONLY_SCORE = 5.0;

// Bounded Levenshtein: returns max+1 when the distance exceeds max.
function boundedEditDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

let VOCAB: string[] | undefined;

// Typo tolerance: unknown alphabetic tokens of >= 6 chars (same first letter) snap to the closest known stem
// (distance <= 1, or <= 2 from 8 chars). Ties resolve by distance, then alphabetically.
function correctTypo(token: string): string {
  if (token.length < 6 || !/^[a-z]+$/.test(token) || STEM_DF.has(stemToken(token)) || GENERATED?.stems.has(stemToken(token))) {
    return token;
  }
  VOCAB ??= [...STEM_DF.keys()].filter((w) => /^[a-z]{4,}$/.test(w)).sort();
  const max = token.length >= 8 ? 2 : 1;
  let best = token;
  let bestDist = max + 1;
  for (const w of VOCAB) {
    if (w[0] !== token[0]) continue;
    const d = boundedEditDistance(token, w, Math.min(max, bestDist));
    if (d < bestDist) {
      best = w;
      bestDist = d;
    }
  }
  return best;
}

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

function scoreIndexedEntry(idx: IndexedEntry, clause: string, queryTokens: string[]): ScoredMatch {
  if (queryTokens.length === 0) {
    return {
      entry: idx.entry,
      rawScore: 0,
      finalScore: 0,
      idfCoverage: 0,
      strongMatchedQueryIdf: 0,
      matchedTokenCount: 0,
      queryTokenCount: 0,
      hasStrongMatch: false,
      hasPhraseMatch: false,
    };
  }

  const queryPhrase = normalizePhrase(clause);
  const paddedQueryPhrase = ` ${queryPhrase} `;

  let rawScore = 0;
  let totalQueryIdf = 0;
  let matchedQueryIdf = 0;
  let strongMatchedQueryIdf = 0;
  let matchedTokenCount = 0;
  let hasStrongMatch = false;
  let hasPhraseMatch = false;

  // Direct entry id match
  const spacedId = idx.entry.id.replace(/-/g, " ");
  if (
    paddedQueryPhrase.includes(` ${idx.entry.id} `) ||
    paddedQueryPhrase.includes(` ${spacedId} `)
  ) {
    rawScore += 15;
    hasStrongMatch = true;
    hasPhraseMatch = true;
  }

  // Exact multi-word keyword phrase matches (e.g. "omen of whittling", "kalandra touch", "block cap")
  for (const kw of idx.multiWordKeywords) {
    if (paddedQueryPhrase.includes(` ${kw.phrase} `)) {
      const phraseIdfSum = kw.contentStems.reduce((acc, s) => acc + stemIdf(s), 0);
      rawScore += 4.5 * Math.max(1, phraseIdfSum);
      hasStrongMatch = true;
      hasPhraseMatch = true;
    }
  }

  // Per-token field-weighted + IDF scoring
  for (const t of queryTokens) {
    const s = stemToken(t);
    const w = stemIdf(s);
    totalQueryIdf += w;

    let tokenScore = 0;
    let tokenStrong = false;

    if (idx.idExact.has(t)) {
      tokenScore += 4.5 * w;
      tokenStrong = true;
    } else if (idx.idStems.has(s)) {
      tokenScore += 3.6 * w;
      tokenStrong = true;
    }

    if (idx.topicExact.has(t)) {
      tokenScore += 4.0 * w;
      tokenStrong = true;
    } else if (idx.topicStems.has(s)) {
      tokenScore += 3.2 * w;
      tokenStrong = true;
    }

    if (idx.keywordSingleExact.has(t)) {
      tokenScore += 4.5 * w;
      tokenStrong = true;
    } else if (idx.keywordSingleStems.has(s)) {
      tokenScore += 3.4 * w;
      tokenStrong = true;
    } else if (idx.keywordPartExact.has(t)) {
      tokenScore += 2.8 * w;
      tokenStrong = true;
    }

    if (idx.categoryExact.has(t) || idx.categoryStems.has(s)) {
      tokenScore += 1.2 * w;
    }

    if (idx.summaryExact.has(t)) {
      tokenScore += 0.9 * w;
    } else if (idx.summaryStems.has(s)) {
      tokenScore += 0.7 * w;
    }

    if (idx.bodyExact.has(t)) {
      tokenScore += 0.4 * w;
    } else if (idx.bodyStems.has(s)) {
      tokenScore += 0.3 * w;
    }

    if (tokenScore > 0) {
      rawScore += tokenScore;
      matchedTokenCount += 1;
      matchedQueryIdf += w;
      if (tokenStrong) {
        hasStrongMatch = true;
        strongMatchedQueryIdf += w;
      }
    }
  }

  const idfCoverage = totalQueryIdf > 0 ? matchedQueryIdf / totalQueryIdf : 0;
  const finalScore = Number((rawScore * (0.4 + 0.6 * idfCoverage)).toFixed(2));

  return {
    entry: idx.entry,
    rawScore,
    finalScore,
    idfCoverage,
    strongMatchedQueryIdf,
    matchedTokenCount,
    queryTokenCount: queryTokens.length,
    hasStrongMatch,
    hasPhraseMatch,
  };
}

function compareScoredMatches(a: ScoredMatch, b: ScoredMatch): number {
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
  if (!m.hasStrongMatch && (m.matchedTokenCount < 2 || m.finalScore < MIN_EXPLAIN_BODY_ONLY_SCORE)) {
    return false;
  }
  return true;
}

function isConfidentSearchMatch(m: ScoredMatch): boolean {
  if (m.finalScore < MIN_SEARCH_SCORE) return false;
  if (!m.hasPhraseMatch && m.idfCoverage < MIN_SEARCH_COVERAGE) return false;
  if (!m.hasStrongMatch && (m.matchedTokenCount < 2 || m.finalScore < MIN_SEARCH_BODY_ONLY_SCORE)) {
    return false;
  }
  return true;
}

function rankPoolForClause(pool: IndexedEntry[], clause: string): ScoredMatch[] {
  const queryTokens = extractQueryTokens(clause);
  if (queryTokens.length === 0) return [];
  return pool
    .map((idx) => scoreIndexedEntry(idx, clause, queryTokens))
    .filter((m) => m.finalScore > 0)
    .sort(compareScoredMatches);
}

// Hand-written entries first; generated entities answer when no hand entry is confident or the query names one exactly.
function rankClause(clause: string, confident: (m: ScoredMatch) => boolean): ScoredMatch[] {
  const hand = rankPoolForClause(INDEXED_ENTRIES, clause);
  const handOk = hand[0] !== undefined && confident(hand[0]);
  if (handOk && hand[0]!.hasPhraseMatch) return hand;
  const hits = nameHits(clause);
  if (hits.length > 0) {
    const tokens = extractQueryTokens(clause).length;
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
    }));
    return [...synthetic, ...hand];
  }
  if (handOk) return hand;
  const gen = rankPoolForClause(generated().pool, clause);
  // Generated entities are many and short-named, so a lone shared word must not count as a confident match.
  const g = gen[0];
  return g !== undefined && confident(g) && (g.hasPhraseMatch || g.idfCoverage >= 0.6) ? gen : hand;
}

function splitCompoundClauses(query: string): string[] {
  const parts = query
    .split(/[;\n]+|\s+\|\s+/)
    .map((p) => p.trim())
    .filter((p) => extractQueryTokens(p).length > 0);
  return parts;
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

    for (const clause of clauses) {
      const ranked = rankClause(clause, isConfidentExplainMatch);
      const top = ranked[0];
      if (top && isConfidentExplainMatch(top)) {
        subqueries.push({
          query: clause,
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
          query: clause,
          matched_id: null,
          topic: null,
          score: top?.finalScore ?? 0,
        });
        unmatchedClauses.push(clause);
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

const ENTRY_BY_ID = new Map(POE2_MECHANICS_1_0.map((e) => [e.id, e]));
const entryById = (id: string): MechanicEntry | undefined => ENTRY_BY_ID.get(id) ?? generated().byId.get(id);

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

export function searchKnowledge(
  query: string,
  opts: { category?: string; limit?: number } = {},
): {
  patch: string;
  query: string;
  results: MechanicEntry[];
  result_meta?: KnowledgeResultMeta[];
  confidence?: "high" | "low";
  note?: string;
  coverage_gap?: string;
} {
  const limit = opts.limit ?? 5;
  const isGenCat = isGeneratedCategory(opts.category);
  const pool = opts.category
    ? (isGenCat ? generated().pool : INDEXED_ENTRIES).filter(
        (idx) => idx.entry.category.toLowerCase() === opts.category!.toLowerCase(),
      )
    : INDEXED_ENTRIES;
  const poolIds = new Set(pool.map((p) => p.entry.id));
  const allowed = (id: string): boolean => poolIds.has(id) || (!opts.category && generated().byId.has(id));
  const rank = (clause: string, confident: (m: ScoredMatch) => boolean): ScoredMatch[] =>
    opts.category ? rankPoolForClause(pool, clause) : rankClause(clause, confident);

  if (!query.trim()) {
    return {
      patch: "1.0.0",
      query,
      results: pool.slice(0, limit).map((idx) => idx.entry),
    };
  }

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

