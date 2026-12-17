import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type SupportedLocale = "en" | "zh-CN" | "zh-TW" | "ko" | "ja" | "ru";
export type NonEnglishLocale = Exclude<SupportedLocale, "en">;
export type I18nEntityKind =
  | "currency"
  | "omen"
  | "class"
  | "ascendancy"
  | "gem"
  | "mechanic";

export const SUPPORTED_LOCALES: readonly SupportedLocale[] = [
  "en",
  "zh-CN",
  "zh-TW",
  "ko",
  "ja",
  "ru",
] as const;

export const NON_ENGLISH_LOCALES: readonly NonEnglishLocale[] = [
  "zh-CN",
  "zh-TW",
  "ko",
  "ja",
  "ru",
] as const;

export const I18N_ENTITY_KINDS: readonly I18nEntityKind[] = [
  "currency",
  "omen",
  "class",
  "ascendancy",
  "gem",
  "mechanic",
] as const;

export type I18nAliasEntry = Partial<Record<NonEnglishLocale, string>>;

export interface I18nAliasTable10 {
  version: string;
  locales?: SupportedLocale[];
  currency: Record<string, I18nAliasEntry>;
  omen: Record<string, I18nAliasEntry>;
  class: Record<string, I18nAliasEntry>;
  ascendancy: Record<string, I18nAliasEntry>;
  gem: Record<string, I18nAliasEntry>;
  mechanic: Record<string, I18nAliasEntry>;
}

export interface ResolvedEntityName {
  canonical: string;
  kind: I18nEntityKind;
  matchedLocale: SupportedLocale;
  original: string;
}

export interface QueryTranslationReplacement {
  from: string;
  to: string;
  locale: SupportedLocale;
}

export interface TranslatedQueryResult {
  translated: string;
  replacements: QueryTranslationReplacement[];
}

export interface I18nStats {
  locales: SupportedLocale[];
  entryCount: number;
  aliasCount: number;
}

interface CandidateBinding {
  canonical: string;
  kind: I18nEntityKind;
  locale: SupportedLocale;
}

interface AliasReplacementRule {
  alias: string;
  aliasLower: string;
  canonical: string;
  kind: I18nEntityKind;
  locale: NonEnglishLocale;
  checkStartBoundary: boolean;
  checkEndBoundary: boolean;
}

interface I18nIndex {
  entryCount: number;
  aliasCount: number;
  canonicalByLower: Map<string, { canonical: string; kind: I18nEntityKind; aliases: I18nAliasEntry }>;
  lookupByLower: Map<string, CandidateBinding[]>;
  replacementRules: AliasReplacementRule[];
}

const ASCII_OR_CYRILLIC_LETTER_RE = /^[\p{Script=Latin}\p{Script=Cyrillic}]$/u;
const UNICODE_LETTER_RE = /^\p{L}$/u;
const ASCII_ALNUM_RE = /^[A-Za-z0-9]$/;

let cachedIndex: I18nIndex | null = null;
let resolvedDefaultPath: string | null = null;

/** Clears the cached i18n alias index (used by tests or after data updates). */
export function clearI18nCache(): void {
  cachedIndex = null;
  resolvedDefaultPath = null;
}

/** Normalizes locale tags and common shorthands into a `SupportedLocale`. */
export function normalizeLocale(input?: string): SupportedLocale {
  if (!input) return "en";
  const norm = input.trim().toLowerCase().replace(/_/g, "-");
  if (!norm) return "en";

  if (
    norm === "zh-tw" ||
    norm === "tw" ||
    norm === "zh-hk" ||
    norm === "hk" ||
    norm === "zh-mo" ||
    norm === "zh-hant" ||
    norm === "cht" ||
    norm.startsWith("zh-hant-") ||
    norm.startsWith("zh-tw-") ||
    norm.startsWith("zh-hk-")
  ) {
    return "zh-TW";
  }

  if (
    norm === "zh" ||
    norm === "cn" ||
    norm === "zh-cn" ||
    norm === "zh-sg" ||
    norm === "zh-hans" ||
    norm === "chs" ||
    norm.startsWith("zh-hans-") ||
    norm.startsWith("zh-cn-") ||
    norm.startsWith("zh")
  ) {
    return "zh-CN";
  }

  if (norm === "ko" || norm === "kr" || norm === "ko-kr" || norm.startsWith("ko-")) {
    return "ko";
  }

  if (norm === "ja" || norm === "jp" || norm === "ja-jp" || norm.startsWith("ja-")) {
    return "ja";
  }

  if (norm === "ru" || norm === "ru-ru" || norm.startsWith("ru-")) {
    return "ru";
  }

  return "en";
}

function resolveAliasTablePath(dataPath?: string): string {
  const explicit = dataPath?.trim();
  const envPath = process.env.EXILE_MCP_I18N_PATH?.trim();
  if (!explicit && !envPath && resolvedDefaultPath) {
    return resolvedDefaultPath;
  }

  const candidates = [
    explicit,
    envPath,
    fileURLToPath(new URL("../../data/i18n-aliases-1.0.json", import.meta.url)),
    resolve(process.cwd(), "data/i18n-aliases-1.0.json"),
  ].filter((p): p is string => Boolean(p));

  const found = candidates.find((p) => existsSync(p));
  if (!found) {
    throw new Error(`Bundled i18n alias table not found. Checked: ${candidates.join(", ")}.`);
  }
  if (!explicit && !envPath) {
    resolvedDefaultPath = found;
  }
  return found;
}

/** Loads the bundled `data/i18n-aliases-1.0.json` table. */
export function loadI18nAliasTable(dataPath?: string): I18nAliasTable10 {
  const path = resolveAliasTablePath(dataPath);
  return JSON.parse(readFileSync(path, "utf8")) as I18nAliasTable10;
}

function buildI18nIndex(table: I18nAliasTable10): I18nIndex {
  const canonicalByLower = new Map<
    string,
    { canonical: string; kind: I18nEntityKind; aliases: I18nAliasEntry }
  >();
  const lookupByLower = new Map<string, CandidateBinding[]>();
  const replacementRules: AliasReplacementRule[] = [];
  let entryCount = 0;
  let aliasCount = 0;

  const pushBinding = (key: string, binding: CandidateBinding): void => {
    const existing = lookupByLower.get(key);
    if (existing) {
      existing.push(binding);
    } else {
      lookupByLower.set(key, [binding]);
    }
  };

  for (const kind of I18N_ENTITY_KINDS) {
    const group = table[kind];
    if (!group || typeof group !== "object") continue;

    for (const [canonical, aliases] of Object.entries(group)) {
      entryCount += 1;
      const canonicalLower = canonical.toLowerCase();
      canonicalByLower.set(canonicalLower, { canonical, kind, aliases });
      pushBinding(canonicalLower, { canonical, kind, locale: "en" });

      for (const locale of NON_ENGLISH_LOCALES) {
        const label = aliases?.[locale];
        if (!label) continue;
        aliasCount += 1;
        const labelLower = label.toLowerCase();
        pushBinding(labelLower, { canonical, kind, locale });

        const firstChar = label.slice(0, 1);
        const lastChar = label.slice(-1);
        replacementRules.push({
          alias: label,
          aliasLower: labelLower,
          canonical,
          kind,
          locale,
          checkStartBoundary: ASCII_OR_CYRILLIC_LETTER_RE.test(firstChar),
          checkEndBoundary: ASCII_OR_CYRILLIC_LETTER_RE.test(lastChar),
        });
      }
    }
  }

  // Match longest aliases first so compound names (e.g. Greater Exalted Orb) win over shorter stems.
  replacementRules.sort((a, b) => {
    if (b.aliasLower.length !== a.aliasLower.length) {
      return b.aliasLower.length - a.aliasLower.length;
    }
    return NON_ENGLISH_LOCALES.indexOf(a.locale) - NON_ENGLISH_LOCALES.indexOf(b.locale);
  });

  return {
    entryCount,
    aliasCount,
    canonicalByLower,
    lookupByLower,
    replacementRules,
  };
}

function getI18nIndex(): I18nIndex {
  if (!cachedIndex) {
    cachedIndex = buildI18nIndex(loadI18nAliasTable());
  }
  return cachedIndex;
}

function pickCandidate(
  candidates: readonly CandidateBinding[],
  localeHint?: SupportedLocale,
): CandidateBinding {
  if (localeHint) {
    const hinted = candidates.find((c) => c.locale === localeHint);
    if (hinted) return hinted;
  }
  return candidates[0];
}

/**
 * Resolves a localized or English PoE2 entity name to its canonical English name.
 * Uses `localeHint` to disambiguate when CJK labels are shared across locales.
 */
export function resolveEnglishEntityName(
  query: string,
  localeHint?: SupportedLocale,
): ResolvedEntityName | null {
  const trimmed = query.trim();
  if (!trimmed) return null;

  const index = getI18nIndex();
  const candidates = index.lookupByLower.get(trimmed.toLowerCase());
  if (!candidates || candidates.length === 0) return null;

  const chosen = pickCandidate(candidates, localeHint);
  return {
    canonical: chosen.canonical,
    kind: chosen.kind,
    matchedLocale: chosen.locale,
    original: query,
  };
}

/** Localizes a canonical English entity name into `locale`, falling back to English. */
export function localizeEntityName(canonicalEn: string, locale: SupportedLocale): string {
  const trimmed = canonicalEn.trim();
  if (!trimmed) return canonicalEn;

  const index = getI18nIndex();
  const entry = index.canonicalByLower.get(trimmed.toLowerCase());
  if (!entry) return canonicalEn;
  if (locale === "en") return entry.canonical;
  return entry.aliases[locale] ?? entry.canonical;
}

function hasValidBoundary(
  source: string,
  start: number,
  end: number,
  checkStart: boolean,
  checkEnd: boolean,
): boolean {
  if (checkStart && start > 0 && UNICODE_LETTER_RE.test(source[start - 1])) {
    return false;
  }
  if (checkEnd && end < source.length && UNICODE_LETTER_RE.test(source[end])) {
    return false;
  }
  return true;
}

/**
 * Replaces known localized PoE2 entity phrases inside a mixed-language query with
 * canonical English names while preserving numbers and operators.
 */
export function translateQueryToEnglish(
  query: string,
  localeHint?: SupportedLocale,
): TranslatedQueryResult {
  if (!query) {
    return { translated: query, replacements: [] };
  }

  const index = getI18nIndex();
  const lowerQuery = query.toLowerCase();
  const replacements: QueryTranslationReplacement[] = [];
  let translated = "";
  let cursor = 0;

  while (cursor < query.length) {
    let bestMatches: AliasReplacementRule[] = [];
    let bestLength = 0;

    for (const rule of index.replacementRules) {
      const len = rule.aliasLower.length;
      if (len < bestLength) break;
      if (cursor + len > lowerQuery.length) continue;
      if (!lowerQuery.startsWith(rule.aliasLower, cursor)) continue;
      if (
        !hasValidBoundary(
          query,
          cursor,
          cursor + len,
          rule.checkStartBoundary,
          rule.checkEndBoundary,
        )
      ) {
        continue;
      }

      if (len > bestLength) {
        bestLength = len;
        bestMatches = [rule];
      } else {
        bestMatches.push(rule);
      }
    }

    if (bestMatches.length > 0) {
      const chosen =
        (localeHint ? bestMatches.find((m) => m.locale === localeHint) : undefined) ??
        bestMatches[0];
      const matchedSlice = query.slice(cursor, cursor + bestLength);
      const prevChar = translated.slice(-1);
      const nextChar = query.slice(cursor + bestLength, cursor + bestLength + 1);

      if (prevChar && ASCII_ALNUM_RE.test(prevChar)) {
        translated += " ";
      }
      translated += chosen.canonical;
      if (nextChar && ASCII_ALNUM_RE.test(nextChar)) {
        translated += " ";
      }

      replacements.push({
        from: matchedSlice,
        to: chosen.canonical,
        locale: chosen.locale,
      });
      cursor += bestLength;
    } else {
      translated += query[cursor];
      cursor += 1;
    }
  }

  return { translated, replacements };
}

/** Returns summary counts for supported locales, canonical entries, and localized aliases. */
export function getI18nStats(): I18nStats {
  const index = getI18nIndex();
  return {
    locales: [...SUPPORTED_LOCALES],
    entryCount: index.entryCount,
    aliasCount: index.aliasCount,
  };
}
