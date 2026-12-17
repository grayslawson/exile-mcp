#!/usr/bin/env node
/**
 * Validates and merges multilingual entity aliases in `data/i18n-aliases-1.0.json`.
 *
 * Usage:
 *   node scripts/extract-i18n.mjs --check
 *   node scripts/extract-i18n.mjs --merge <file.json> [--group <kind>] [--locale <loc>] [--overwrite] [--out <file>]
 *   node scripts/extract-i18n.mjs --fetch-trade2 [--locale <loc>] [--overwrite]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_TABLE_PATH = resolve(ROOT, "data/i18n-aliases-1.0.json");

export const SUPPORTED_LOCALES = ["en", "zh-CN", "zh-TW", "ko", "ja", "ru"];
export const NON_ENGLISH_LOCALES = ["zh-CN", "zh-TW", "ko", "ja", "ru"];
export const I18N_GROUPS = ["currency", "omen", "class", "ascendancy", "gem", "mechanic"];

const NON_ENGLISH_SET = new Set(NON_ENGLISH_LOCALES);
const GROUP_SET = new Set(I18N_GROUPS);

function compareCodepoints(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

/** Validates UTF-8 encoding (no BOM or replacement characters) and parses JSON. */
export function readUtf8JsonStrict(filePath) {
  const buf = readFileSync(filePath);
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    throw new Error(`${filePath}: unexpected UTF-8 BOM.`);
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const text = decoder.decode(buf);
  if (text.includes("\uFFFD")) {
    throw new Error(`${filePath}: contains U+FFFD replacement character (invalid UTF-8 sequence).`);
  }
  return JSON.parse(text);
}

/** Validates `i18n-aliases-1.0.json` schema and computes coverage stats. */
export function validateI18nTable(data, filePath = DEFAULT_TABLE_PATH) {
  const errors = [];
  if (!isPlainObject(data)) {
    throw new Error(`${filePath}: root JSON value must be an object.`);
  }
  if (data.version !== "1.0") {
    errors.push(`version must be "1.0" (got ${JSON.stringify(data.version)})`);
  }
  if (!Array.isArray(data.locales) || SUPPORTED_LOCALES.some((l) => !data.locales.includes(l))) {
    errors.push(`locales must include ${SUPPORTED_LOCALES.join(", ")}`);
  }

  const perGroup = {};
  const perLocale = Object.fromEntries(NON_ENGLISH_LOCALES.map((l) => [l, 0]));
  let entryCount = 0;
  let aliasCount = 0;

  for (const group of I18N_GROUPS) {
    const entries = data[group];
    if (!isPlainObject(entries)) {
      errors.push(`missing or invalid group "${group}"`);
      continue;
    }
    let groupEntries = 0;
    for (const [canonical, aliases] of Object.entries(entries)) {
      if (!canonical || canonical.trim() !== canonical) {
        errors.push(`${group}: invalid canonical key ${JSON.stringify(canonical)}`);
      }
      if (!isPlainObject(aliases)) {
        errors.push(`${group}.${canonical}: value must be an object`);
        continue;
      }
      groupEntries += 1;
      entryCount += 1;
      for (const [loc, label] of Object.entries(aliases)) {
        if (!NON_ENGLISH_SET.has(loc)) {
          errors.push(`${group}.${canonical}: unsupported locale "${loc}"`);
          continue;
        }
        if (typeof label !== "string" || !label.trim() || label.trim() !== label) {
          errors.push(`${group}.${canonical}.${loc}: alias must be a non-empty trimmed string`);
          continue;
        }
        perLocale[loc] += 1;
        aliasCount += 1;
      }
    }
    perGroup[group] = groupEntries;
  }

  if (errors.length > 0) {
    throw new Error(`${filePath} validation failed:\n  - ${errors.join("\n  - ")}`);
  }

  return { entryCount, aliasCount, perGroup, perLocale };
}

/** Returns a deterministically sorted copy of the i18n alias table. */
export function sortI18nTable(table) {
  const out = {
    version: "1.0",
    locales: [...SUPPORTED_LOCALES],
  };

  for (const group of I18N_GROUPS) {
    const srcGroup = isPlainObject(table[group]) ? table[group] : {};
    const sortedGroup = {};
    const canonicalKeys = Object.keys(srcGroup).sort(compareCodepoints);
    for (const canonical of canonicalKeys) {
      const cleanCanonical = canonical.trim();
      if (!cleanCanonical) continue;
      const srcAliases = srcGroup[canonical];
      if (!isPlainObject(srcAliases)) continue;
      const sortedAliases = {};
      for (const loc of NON_ENGLISH_LOCALES) {
        const val = srcAliases[loc];
        if (typeof val === "string" && val.trim()) {
          sortedAliases[loc] = val.trim();
        }
      }
      sortedGroup[cleanCanonical] = sortedAliases;
    }
    out[group] = sortedGroup;
  }

  return out;
}

function findCanonicalGroup(table, canonicalName) {
  const lower = canonicalName.toLowerCase();
  for (const group of I18N_GROUPS) {
    for (const existing of Object.keys(table[group] ?? {})) {
      if (existing.toLowerCase() === lower) {
        return { group, canonical: existing };
      }
    }
  }
  return null;
}

function applyLocaleEntry(table, group, canonical, aliases, overwrite, stats) {
  if (!GROUP_SET.has(group)) {
    throw new Error(`Unknown i18n group "${group}". Expected one of: ${I18N_GROUPS.join(", ")}.`);
  }
  const cleanCanonical = canonical.trim();
  if (!cleanCanonical) return;
  if (!table[group][cleanCanonical]) {
    table[group][cleanCanonical] = {};
    stats.addedEntries += 1;
  }
  for (const loc of NON_ENGLISH_LOCALES) {
    const next = aliases[loc];
    if (typeof next !== "string" || !next.trim()) continue;
    const cleanVal = next.trim();
    const prev = table[group][cleanCanonical][loc];
    if (!prev) {
      table[group][cleanCanonical][loc] = cleanVal;
      stats.addedAliases += 1;
    } else if (overwrite && prev !== cleanVal) {
      table[group][cleanCanonical][loc] = cleanVal;
      stats.updatedAliases += 1;
    }
  }
}

/**
 * Merges external localized JSON into `table`.
 * Supports:
 *   1. Grouped format: `{ currency: { "Divine Orb": { "zh-CN": "神圣石" } }, ... }`
 *   2. Flat map with locale objects: `{ "Divine Orb": { "zh-CN": "神圣石" } }` (with optional `--group`)
 *   3. Flat localized dictionary: `{ "Divine Orb": "神圣石" }` or Trade2 `{ result: [{ entries: [{ id, text }] }] }` (with `--locale`)
 */
export function mergeExternalPayload(table, payload, options = {}) {
  const { group: defaultGroup, locale: singleLocale, overwrite = false } = options;
  if (singleLocale && !NON_ENGLISH_SET.has(singleLocale)) {
    throw new Error(`Invalid --locale "${singleLocale}". Expected one of: ${NON_ENGLISH_LOCALES.join(", ")}.`);
  }

  const stats = { addedEntries: 0, addedAliases: 0, updatedAliases: 0 };

  if (isPlainObject(payload) && I18N_GROUPS.some((g) => isPlainObject(payload[g]))) {
    for (const group of I18N_GROUPS) {
      const groupObj = payload[group];
      if (!isPlainObject(groupObj)) continue;
      for (const [canonical, val] of Object.entries(groupObj)) {
        if (isPlainObject(val)) {
          applyLocaleEntry(table, group, canonical, val, overwrite, stats);
        } else if (typeof val === "string" && singleLocale) {
          applyLocaleEntry(table, group, canonical, { [singleLocale]: val }, overwrite, stats);
        }
      }
    }
    return stats;
  }

  // Trade2 static / items array envelope: { result: [ { id, entries: [ { text, ... } ] } ] }
  if (isPlainObject(payload) && Array.isArray(payload.result) && singleLocale) {
    for (const bucket of payload.result) {
      if (!isPlainObject(bucket) || !Array.isArray(bucket.entries)) continue;
      for (const item of bucket.entries) {
        const text = typeof item?.text === "string" ? item.text.trim() : "";
        const en = typeof item?.en === "string" ? item.en.trim() : typeof item?.name === "string" ? item.name.trim() : "";
        if (!text || !en) continue;
        const found = findCanonicalGroup(table, en);
        const targetGroup = found?.group ?? defaultGroup;
        if (!targetGroup) continue;
        applyLocaleEntry(table, targetGroup, found?.canonical ?? en, { [singleLocale]: text }, overwrite, stats);
      }
    }
    return stats;
  }

  if (isPlainObject(payload)) {
    for (const [canonical, val] of Object.entries(payload)) {
      if (canonical === "version" || canonical === "locales") continue;
      const found = findCanonicalGroup(table, canonical);
      const targetGroup = found?.group ?? defaultGroup;
      if (!targetGroup) continue;
      const targetCanonical = found?.canonical ?? canonical;
      if (isPlainObject(val)) {
        applyLocaleEntry(table, targetGroup, targetCanonical, val, overwrite, stats);
      } else if (typeof val === "string" && singleLocale) {
        applyLocaleEntry(table, targetGroup, targetCanonical, { [singleLocale]: val }, overwrite, stats);
      }
    }
    return stats;
  }

  throw new Error("Unsupported merge JSON shape.");
}

const TRADE2_STATIC_HOSTS = {
  "zh-TW": "https://pathofexile.tw/api/trade2/data/static",
  ko: "https://poe.game.daum.net/api/trade2/data/static",
  ja: "https://jp.pathofexile.com/api/trade2/data/static",
  ru: "https://ru.pathofexile.com/api/trade2/data/static",
};

async function fetchTrade2Static(table, locale, overwrite) {
  const enRes = await fetch("https://www.pathofexile.com/api/trade2/data/static", {
    headers: { "user-agent": "exile-mcp-i18n-extractor/1.0" },
  });
  if (!enRes.ok) {
    throw new Error(`Failed to fetch English Trade2 static data: HTTP ${enRes.status}`);
  }
  const enJson = await enRes.json();
  const idToEnglish = new Map();
  for (const cat of enJson.result ?? []) {
    for (const entry of cat.entries ?? []) {
      if (entry?.id && entry?.text) idToEnglish.set(entry.id, entry.text);
    }
  }

  const targetLocales = locale ? [locale] : Object.keys(TRADE2_STATIC_HOSTS);
  const totalStats = { addedEntries: 0, addedAliases: 0, updatedAliases: 0 };

  for (const loc of targetLocales) {
    const url = TRADE2_STATIC_HOSTS[loc];
    if (!url) continue;
    const res = await fetch(url, { headers: { "user-agent": "exile-mcp-i18n-extractor/1.0" } });
    if (!res.ok) {
      throw new Error(`Failed to fetch ${loc} Trade2 static data from ${url}: HTTP ${res.status}`);
    }
    const locJson = await res.json();
    const mapped = {};
    for (const cat of locJson.result ?? []) {
      for (const entry of cat.entries ?? []) {
        const enName = idToEnglish.get(entry?.id);
        if (enName && typeof entry?.text === "string" && entry.text.trim()) {
          mapped[enName] = entry.text.trim();
        }
      }
    }
    const stepStats = mergeExternalPayload(table, mapped, { locale: loc, overwrite });
    totalStats.addedEntries += stepStats.addedEntries;
    totalStats.addedAliases += stepStats.addedAliases;
    totalStats.updatedAliases += stepStats.updatedAliases;
  }

  return totalStats;
}

function parseCliArgs(argv) {
  const opts = {
    check: false,
    merge: null,
    fetchTrade2: false,
    group: undefined,
    locale: undefined,
    overwrite: false,
    out: DEFAULT_TABLE_PATH,
    inFile: DEFAULT_TABLE_PATH,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") opts.check = true;
    else if (arg === "--overwrite") opts.overwrite = true;
    else if (arg === "--fetch-trade2") opts.fetchTrade2 = true;
    else if (arg === "--merge" && argv[i + 1]) opts.merge = resolve(process.cwd(), argv[++i]);
    else if (arg === "--group" && argv[i + 1]) opts.group = argv[++i];
    else if (arg === "--locale" && argv[i + 1]) opts.locale = argv[++i];
    else if (arg === "--out" && argv[i + 1]) opts.out = resolve(process.cwd(), argv[++i]);
    else if (arg === "--in" && argv[i + 1]) opts.inFile = resolve(process.cwd(), argv[++i]);
    else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage:\n" +
          "  node scripts/extract-i18n.mjs --check\n" +
          "  node scripts/extract-i18n.mjs --merge <file.json> [--group <kind>] [--locale <loc>] [--overwrite] [--out <file>]\n" +
          "  node scripts/extract-i18n.mjs --fetch-trade2 [--locale <loc>] [--overwrite] [--out <file>]",
      );
      process.exit(0);
    }
  }
  return opts;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!existsSync(opts.inFile)) {
    throw new Error(`Alias table not found at ${opts.inFile}`);
  }

  let table = readUtf8JsonStrict(opts.inFile);
  const initialStats = validateI18nTable(table, opts.inFile);

  if (opts.check && !opts.merge && !opts.fetchTrade2) {
    console.log(
      `i18n-aliases-1.0.json OK: ${initialStats.entryCount} canonical entries, ${initialStats.aliasCount} localized aliases across ${NON_ENGLISH_LOCALES.length} non-English locales.`,
    );
    console.log(`  groups: ${JSON.stringify(initialStats.perGroup)}`);
    console.log(`  locales: ${JSON.stringify(initialStats.perLocale)}`);
    return;
  }

  let mergeStats = { addedEntries: 0, addedAliases: 0, updatedAliases: 0 };
  if (opts.merge) {
    if (!existsSync(opts.merge)) {
      throw new Error(`Merge input file not found: ${opts.merge}`);
    }
    const external = readUtf8JsonStrict(opts.merge);
    mergeStats = mergeExternalPayload(table, external, {
      group: opts.group,
      locale: opts.locale,
      overwrite: opts.overwrite,
    });
  }

  if (opts.fetchTrade2) {
    const fetchStats = await fetchTrade2Static(table, opts.locale, opts.overwrite);
    mergeStats.addedEntries += fetchStats.addedEntries;
    mergeStats.addedAliases += fetchStats.addedAliases;
    mergeStats.updatedAliases += fetchStats.updatedAliases;
  }

  const sorted = sortI18nTable(table);
  const finalStats = validateI18nTable(sorted, opts.out);
  writeFileSync(opts.out, `${JSON.stringify(sorted, null, 2)}\n`, "utf8");
  console.log(
    `Updated ${opts.out}: +${mergeStats.addedEntries} entries, +${mergeStats.addedAliases} aliases, ~${mergeStats.updatedAliases} updated (${finalStats.entryCount} entries, ${finalStats.aliasCount} aliases total).`,
  );
}

const isEntrypoint =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
