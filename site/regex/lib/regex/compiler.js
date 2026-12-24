import { POE2_RELIC_MODS, POE2_TABLET_MODS, } from "../data/poe2re-tables.js";
import { WAYSTONE_BUILD_PRESETS, WAYSTONE_HEADER_AND_PROPERTY_LINES, WAYSTONE_MODS, WAYSTONE_OPTIMIZATION_TABLE, WAYSTONE_PRESET_ALIASES, } from "../data/waystone-mods.js";
export const POE2_DEFAULT_COMPACT_LIMIT = 50;
export const POE2_CLIENT_MAX_CHARS = 250;
const MAX_REGEX_INPUT_TERMS = 100;
const MAX_REGEX_TERM_CHARS = 200;
const ARCHETYPE_TO_PRESET = {
    ...WAYSTONE_PRESET_ALIASES,
};
function normalizeKey(raw) {
    return raw.trim().toLowerCase().replace(/[-\s]+/g, "_");
}
function resolvePreset(raw) {
    return ARCHETYPE_TO_PRESET[normalizeKey(raw)];
}
function asList(v) {
    if (!v)
        return [];
    return (Array.isArray(v) ? v : [v])
        .slice(0, MAX_REGEX_INPUT_TERMS)
        .map((s) => String(s).trim().slice(0, MAX_REGEX_TERM_CHARS))
        .filter(Boolean);
}
function escapeRegExpLiteral(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
const expandedModLinesCache = new WeakMap();
function expandModLines(mod) {
    const cached = expandedModLinesCache.get(mod);
    if (cached)
        return cached;
    const rawLines = mod.rawText
        ? mod.rawText
            .replace(/\(\d+-\d+\)/g, "25")
            .split("|")
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    const textLines = mod.text
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
    const res = [...new Set([...textLines, ...rawLines])];
    expandedModLinesCache.set(mod, res);
    return res;
}
const EDGE_WS_OR_META_RE = /^\s|\s$|[\\^$*+?.()|[\]{}"!]/;
const DIGIT_RE = /\d/;
const NON_ALPHA_SPACE_RE = /[^a-z\s]/g;
const MULTI_SPACE_RE = /\s+/g;
/**
 * Lowercased helper for `findMinimalUniqueToken`: finds the shortest substring (length >= 3)
 * inside `targetLower` that NEVER matches any string in `forbiddenLower`.
 */
export function findMinimalUniqueTokenLower(targetLower, forbiddenLower, forbiddenBlob) {
    const maxLen = Math.min(24, targetLower.length);
    for (let len = 3; len <= maxLen; len++) {
        for (let i = 0; i <= targetLower.length - len; i++) {
            const sub = targetLower.slice(i, i + len);
            // Avoid leading/trailing whitespace or regex metacharacters
            if (EDGE_WS_OR_META_RE.test(sub))
                continue;
            // Avoid digits (rolls vary!)
            if (DIGIT_RE.test(sub))
                continue;
            if (forbiddenBlob !== undefined && !sub.includes("\u0000")) {
                if (!forbiddenBlob.includes(sub))
                    return sub;
            }
            else if (forbiddenLower.every((bad) => !bad.includes(sub))) {
                return sub;
            }
        }
    }
    // Fallback: sanitized alpha phrase
    return targetLower.replace(NON_ALPHA_SPACE_RE, "").replace(MULTI_SPACE_RE, " ").trim().slice(0, 24);
}
/**
 * Finds the shortest case-insensitive substring (length >= 3) inside `target` that matches
 * `target` and NEVER matches any string in `forbidden` (0 false positives).
 */
export function findMinimalUniqueToken(target, forbidden) {
    const fLower = forbidden.map((x) => x.toLowerCase());
    return findMinimalUniqueTokenLower(target.toLowerCase(), fLower, fLower.join("\u0000"));
}
/** Greedy set cover: picks minimal tokens covering all `targets` with 0 matches in `forbidden`. */
function minimalExcludeTokens(targets, forbidden) {
    if (!targets.length)
        return [];
    const forbiddenLower = forbidden.map((x) => x.toLowerCase());
    const forbiddenBlob = forbiddenLower.join("\u0000");
    // Precompute lowercased targets and minimal unique tokens once per unique target
    // to avoid O(T^2 * L^2 * F) recomputation across greedy set-cover iterations.
    const uniqueTargets = [...new Set(targets)];
    let remaining = uniqueTargets.map((target) => {
        const lower = target.toLowerCase();
        return {
            lower,
            token: findMinimalUniqueTokenLower(lower, forbiddenLower, forbiddenBlob),
        };
    });
    const chosen = [];
    while (remaining.length > 0) {
        let bestToken = "";
        let bestCoveredCount = 0;
        let bestScore = -1;
        const testedTokens = new Set();
        for (let i = 0; i < remaining.length; i++) {
            const token = remaining[i].token;
            if (testedTokens.has(token))
                continue;
            testedTokens.add(token);
            let coveredCount = 0;
            for (let j = 0; j < remaining.length; j++) {
                if (remaining[j].lower.includes(token)) {
                    coveredCount++;
                }
            }
            const score = coveredCount / Math.max(1, token.length);
            if (score > bestScore) {
                bestScore = score;
                bestToken = token;
                bestCoveredCount = coveredCount;
            }
        }
        if (!bestToken || bestCoveredCount === 0)
            break;
        chosen.push(bestToken);
        remaining = remaining.filter((entry) => !entry.lower.includes(bestToken));
    }
    return chosen;
}
/**
 * Exact port of `poe2.re`'s `generateNumberRegex` (`shared/core/regex/GenerateNumberRegex.ts`).
 * Generates a compact PoE2 search regex matching integers >= `minVal` (supports `round10`).
 */
export function generatePoe2NumberRegex(minVal, round10 = false) {
    const raw = String(minVal);
    const digits = raw.match(/\d/g);
    if (!digits)
        return "";
    const quant = round10
        ? Math.floor(Number(digits.join("")) / 10) * 10
        : Number(digits.join(""));
    if (Number.isNaN(quant) || quant === 0) {
        if (round10 && digits.length === 1)
            return ".";
        return "";
    }
    if (quant >= 100) {
        return threeDigitMin(quant);
    }
    if (quant > 9) {
        const str = quant.toString();
        const d0 = str[0];
        const d1 = str[1];
        if (d1 === "0")
            return `([${d0}-9].|\\d..)`;
        if (d0 === "9")
            return `(${d0}[${d1}-9]|\\d..)`;
        return `(${d0}[${d1}-9]|[${Number(d0) + 1}-9].|\\d..)`;
    }
    return `([${quant}-9]|\\d..?)`;
}
function threeDigitMin(n) {
    const str = n.toString();
    const d0 = str[0];
    const d1 = str[1];
    const d2 = str[2];
    const D0 = Number(d0);
    const D1 = Number(d1);
    if (d1 === "0" && d2 === "0") {
        return D0 === 9 ? `${d0}..` : `[${d0}-9]..`;
    }
    let head;
    if (d2 === "0") {
        head = d1 === "9" ? `${d0}9.` : `${d0}[${d1}-9].`;
    }
    else if (d1 === "0") {
        head = `${d0}(0[${d2}-9]|[1-9].)`;
    }
    else if (d1 === "9" && d2 === "9") {
        head = `${d0}99`;
    }
    else if (d1 === "9") {
        head = `${d0}9[${d2}-9]`;
    }
    else {
        head = `${d0}(${d1}[${d2}-9]|[${D1 + 1}-9].)`;
    }
    return D0 === 9 ? head : `(${head}|[${D0 + 1}-9]..)`;
}
function intRange(start, endExclusive) {
    if (endExclusive - start <= 0)
        return [];
    return [...Array(endExclusive - start).keys()].map((i) => i + start);
}
/** Exact port of `poe2.re`'s `generateTierRegex` (`WaystoneResult.ts`). */
function generateWaystoneTierRegex(minTier, maxTier) {
    const min = minTier ?? (maxTier ? 1 : 0);
    const max = maxTier ?? 0;
    if (max === 0 && min === 0)
        return null;
    if (max !== 0 && min > max)
        return null;
    if (min < 1 || (max !== 0 && max < 1))
        return null;
    const effectiveMax = max === 0 ? 16 : Math.min(16, max);
    if (min <= 1 && effectiveMax === 16)
        return null;
    const under10Nums = intRange(min, Math.min(10, effectiveMax + 1));
    const over10Nums = intRange(Math.max(10, min), effectiveMax + 1);
    const regexUnder10 = under10Nums.length <= 1
        ? `${under10Nums.join("")}`
        : under10Nums.length > 2
            ? `[${under10Nums[0]}-${under10Nums[under10Nums.length - 1]}]`
            : `[${under10Nums.join("")}]`;
    const regexOver10 = over10Nums.length <= 1
        ? `${over10Nums.join("")}`
        : `1[${over10Nums.map((e) => e.toString()[1]).join("")}]`;
    const under10 = regexUnder10 === "" ? "" : `r ${regexUnder10}\\)`;
    const over10 = regexOver10 === "" ? "" : `${regexOver10}\\)`;
    const result = [under10, over10].filter(Boolean).join("|");
    return result === "" ? null : `"er ${result}"`;
}
/** Exact port of `poe2.re`'s `generateReviveRegex` (`WaystoneResult.ts`). */
function generateWaystoneReviveRegex(minRevives, maxRevives) {
    if (minRevives === undefined && maxRevives === undefined)
        return null;
    const min = Math.max(0, minRevives ?? 0);
    const max = Math.min(6, maxRevives ?? 6);
    if (min > max)
        return null;
    if (min <= 0 && max === 6)
        return null;
    const numbers = intRange(min, max + 1);
    const regex = numbers.length <= 1
        ? `${numbers.join("")}`
        : numbers.length > 2
            ? `[${numbers[0]}-${numbers[numbers.length - 1]}]`
            : `[${numbers.join("")}]`;
    return regex === "" ? null : `"le: ${regex}"`;
}
/** Exact port of `poe2.re`'s `generateRarityRegex` (`GenerateRarityRegex.ts`). */
function generateRarityRegex(rarityInput) {
    const items = asList(rarityInput).map((s) => s.toLowerCase());
    if (!items.length)
        return null;
    const normal = items.some((r) => r === "normal" || r === "n" || r === "white");
    const magic = items.some((r) => r === "magic" || r === "m" || r === "blue");
    const rare = items.some((r) => r === "rare" || r === "r" || r === "yellow");
    if ((normal && magic && rare) || (!normal && !magic && !rare))
        return null;
    const result = [normal ? "n" : "", magic ? "m" : "", rare ? "r" : ""].filter(Boolean).join("|");
    if (!result)
        return null;
    return result.length === 1 ? `"y: ${result}"` : `"y: (${result})"`;
}
/** Exact port of `poe2.re`'s `createLevelRangeRegex` (`VendorResult.ts`). */
function generateVendorLevelRangeRegex(minRaw, maxRaw, prefix) {
    const min = Math.max(0, Math.floor(minRaw ?? 0));
    const max = Math.max(0, Math.floor(maxRaw ?? 0));
    if (min === 0 && max === 0)
        return null;
    if (max > 0 && min > max)
        return null;
    const effectiveMax = max === 0 ? 99 : Math.min(99, max);
    if (min === 0 && effectiveMax === 99)
        return `${prefix}(\\d{1,2})\\b`;
    if (min > 0 && min === effectiveMax)
        return `${prefix}(${min})\\b`;
    const rangePat = (s, e) => {
        if (s > e)
            return "";
        if (s === e)
            return String(s);
        if (s === 0 && e === 9)
            return "\\d";
        return `[${s}-${e}]`;
    };
    const singleDigits = min <= 9 ? rangePat(min, Math.min(9, effectiveMax)) : "";
    const tens = Math.floor(Math.min(Math.max(min, 10), effectiveMax) / 10);
    const maxTens = Math.floor(effectiveMax / 10);
    const patterns = [];
    if (singleDigits)
        patterns.push(singleDigits);
    if (tens <= maxTens) {
        if (tens === maxTens) {
            const minOnes = min > 9 ? min % 10 : 0;
            const maxOnes = effectiveMax % 10;
            patterns.push(`${tens}[${minOnes}-${maxOnes}]`);
        }
        else {
            if (min <= tens * 10 + 9 && min > tens * 10) {
                patterns.push(`${tens}[${min % 10}-9]`);
            }
            else if (min <= tens * 10) {
                patterns.push(`${tens}\\d`);
            }
            if (maxTens > tens + 1) {
                patterns.push(`[${tens + 1}-${maxTens - 1}]\\d`);
            }
            if (effectiveMax % 10 > 0) {
                patterns.push(`${maxTens}[0-${effectiveMax % 10}]`);
            }
            else {
                patterns.push(`${maxTens}0`);
            }
        }
    }
    return `${prefix}(${patterns.join("|")})\\b`;
}
const VENDOR_TOKEN_RULES = [
    { patterns: [/^quality$/i, /\bquality\b/i], token: "y: \\+" },
    { patterns: [/^sockets?$/i, /\bsockets?\b/i], token: "ts: S" },
    { patterns: [/\b30%?\s*move(?:ment)?\s*speed\b/i], token: "30% i.+mov" },
    { patterns: [/\b25%?\s*move(?:ment)?\s*speed\b/i], token: "25% i.+mov" },
    { patterns: [/\b20%?\s*move(?:ment)?\s*speed\b/i], token: "20% i.+mov" },
    { patterns: [/\b15%?\s*move(?:ment)?\s*speed\b/i], token: "15% i.+mov" },
    { patterns: [/\b10%?\s*move(?:ment)?\s*speed\b/i], token: "10% i.+mov" },
    { patterns: [/^move(?:ment)?\s*speed$/i, /\bmove(?:ment)?\s*speed\b/i], token: "\\d+% i.+mov" },
    { patterns: [/\bfire\s*res(?:istance)?\b/i], token: "re res" },
    { patterns: [/\bcold\s*res(?:istance)?\b/i], token: "ld res" },
    { patterns: [/\blightning\s*res(?:istance)?\b/i], token: "ng res" },
    { patterns: [/\bchaos\s*res(?:istance)?\b/i], token: "os res" },
    { patterns: [/\bphys(?:ical)?\s*damage\b/i], token: "ysical damage($| to)" },
    { patterns: [/\bspell\s*damage\b/i], token: "ell.*ge$" },
    { patterns: [/\belemental\s*damage\b/i], token: "\\d [cfl].+da" },
    { patterns: [/\bcold\s*damage\b/i], token: "\\d co.+da" },
    { patterns: [/\bfire\s*damage\b/i], token: "\\d f.+da" },
    { patterns: [/\blightning\s*damage\b/i], token: "\\d l.+da" },
    { patterns: [/\bchaos\s*damage\b/i], token: "\\d ch.+da" },
    { patterns: [/\bminion\s*skills?\b/i], token: "^\\+.*ion skills$" },
    { patterns: [/\bmelee\s*skills?\b/i], token: "^\\+.*ee skills$" },
    { patterns: [/\bprojectile\s*skills?\b/i], token: "^\\+.*ile skills$" },
    { patterns: [/\bfire\s*spell\s*skills?\b/i], token: "^\\+.*re sp.*ls$" },
    { patterns: [/\bcold\s*spell\s*skills?\b/i], token: "^\\+.*ld sp.*ls$" },
    { patterns: [/\blightning\s*spell\s*skills?\b/i], token: "^\\+.*ng sp.*ls$" },
    { patterns: [/\bchaos\s*spell\s*skills?\b/i], token: "^\\+.*os sp.*ls$" },
    { patterns: [/\bphysical\s*spell\s*skills?\b/i], token: "^\\+.*al sp.*ls$" },
    { patterns: [/\b(?:all\s*)?spell\s*skills?\b/i], token: "^\\+.*all sp.*ls$" },
    { patterns: [/\+\s*\d*\s*to\s*level/i, /\blevel\s*of\s*(?:all\s*)?skills\b/i, /\bskill\s*level\b/i], token: "^\\+.*ills$" },
    { patterns: [/^spirit$/i, /\bspirit\b/i], token: "o sp" },
    { patterns: [/^rarity$/i, /\bincreased\s*rarity\b/i, /\bitem\s*rarity\b/i], token: "d rari" },
    { patterns: [/\battack\s*speed\b/i], token: "ck spe" },
    { patterns: [/\bcast\s*speed\b/i], token: "st spe" },
    { patterns: [/\b(?:max(?:imum)?\s*)?life\b/i], token: "\\d.+m life" },
    { patterns: [/\b(?:max(?:imum)?\s*)?mana\b/i], token: "\\d.+mana" },
    { patterns: [/\bstrength\b/i], token: "o (all a|str)" },
    { patterns: [/\bdexterity\b/i], token: "o (all a|d)" },
    { patterns: [/\bintelligence\b/i], token: "o (all a|int)" },
    { patterns: [/^amulets?$/i], token: "s: am" },
    { patterns: [/^rings?$/i], token: "s: ri" },
    { patterns: [/^belts?$/i], token: "s: be" },
    { patterns: [/^daggers?$/i], token: "s: da" },
    { patterns: [/^wands?$/i], token: "s: wa" },
    { patterns: [/^one\s*hand\s*maces?$/i], token: "s: on" },
    { patterns: [/^sceptres?$/i], token: "s: sc" },
    { patterns: [/^bows?$/i], token: "s: bow" },
    { patterns: [/^staves$|^staff$/i], token: "s: st" },
    { patterns: [/^two\s*hand\s*maces?$/i], token: "s: tw" },
    { patterns: [/^quarterstaves$|^quarterstaff$/i], token: "s: qua" },
    { patterns: [/^spears?$/i], token: "s: spe" },
    { patterns: [/^crossbows?$/i], token: "s: cr" },
    { patterns: [/^talismans?$/i], token: "s: tali" },
    { patterns: [/^gloves?$/i], token: "s: gl" },
    { patterns: [/^boots?$/i], token: "s: boo" },
    { patterns: [/^body\s*armours?$/i], token: "s: bod" },
    { patterns: [/^helmets?$/i], token: "s: he" },
    { patterns: [/^quivers?$/i], token: "s: qui" },
    { patterns: [/^foci$|^focus$/i], token: "s: fo" },
    { patterns: [/^shields?$/i], token: "s: sh" },
    { patterns: [/^bucklers?$/i], token: "s: bu" },
];
const TABLET_TYPE_TOKENS = {
    irradiated: "rra",
    ritual: "tual",
    delirium: "liri",
    breach: "eac",
    abyss: "byss",
    temple: "empl",
    overseer: "eer",
    expedition: "xped",
};
function sanitizeUserTerm(term) {
    return term.replace(/["!|]/g, "").trim();
}
function resolveSimpleCatalogToken(term, catalog) {
    const clean = sanitizeUserTerm(term);
    const lc = clean.toLowerCase();
    if (!lc)
        return "";
    const exact = catalog.find((m) => m.text.toLowerCase() === lc);
    if (exact)
        return exact.token;
    const hit = catalog.find((m) => m.text.toLowerCase().includes(lc));
    return hit ? hit.token : clean;
}
function resolveVendorToken(term) {
    const clean = sanitizeUserTerm(term);
    if (!clean)
        return "";
    for (const rule of VENDOR_TOKEN_RULES) {
        if (rule.patterns.some((re) => re.test(clean))) {
            return rule.token;
        }
    }
    return clean;
}
function resolveWaystoneTermToMods(term, pool) {
    const lc = term.trim().toLowerCase();
    const snake = normalizeKey(term);
    if (!lc)
        return [];
    // 1. Exact id or affixName match
    const exact = pool.filter((m) => m.id.toLowerCase() === snake || (m.affixName && m.affixName.toLowerCase() === lc));
    if (exact.length)
        return exact;
    // 2. Exact alias match
    const exactAlias = pool.filter((m) => m.aliases?.some((a) => a.toLowerCase() === lc));
    if (exactAlias.length)
        return exactAlias;
    // 3. Partial alias match
    const partialAlias = pool.filter((m) => m.aliases?.some((a) => a.toLowerCase().includes(lc) || lc.includes(a.toLowerCase())));
    if (partialAlias.length)
        return partialAlias;
    // 4. Substring match in mod text / rawText
    return pool.filter((m) => m.text.toLowerCase().includes(lc) || (m.rawText?.toLowerCase().includes(lc) ?? false));
}
const OPTIMIZATION_CANDIDATES = [...WAYSTONE_OPTIMIZATION_TABLE]
    .sort((a, b) => {
    const gainA = a.count * 3 - a.regex.length;
    const gainB = b.count * 3 - b.regex.length;
    return gainB - gainA || a.regex.length - b.regex.length;
})
    .flatMap((entry) => {
    try {
        return [{ entry, re: new RegExp(entry.regex, "i") }];
    }
    catch {
        return [];
    }
});
/**
 * Applies `poe2.re`'s `optimizationTable` entries safely: only merges subsets of excluded
 * mods when the merged token produces 0 false positives against `forbiddenLines`.
 */
function compressWaystoneTokens(mods, forbiddenLines) {
    const idToMod = new Map();
    const directFallback = [];
    for (const m of mods) {
        if (m.poe2reId !== undefined && m.token) {
            idToMod.set(m.poe2reId, m);
        }
        else if (m.token) {
            directFallback.push(m.token);
        }
    }
    let remainingIds = new Set(idToMod.keys());
    const chosen = [];
    for (const { entry, re } of OPTIMIZATION_CANDIDATES) {
        if (!entry.ids.every((id) => remainingIds.has(id)))
            continue;
        if (forbiddenLines.some((line) => re.test(line)))
            continue;
        chosen.push(entry.regex);
        for (const id of entry.ids)
            remainingIds.delete(id);
    }
    for (const id of remainingIds) {
        const mod = idToMod.get(id);
        if (mod?.token)
            chosen.push(mod.token);
    }
    chosen.push(...directFallback);
    return [...new Set(chosen)];
}
function formatIncludeClause(tokenOrTerm) {
    if (/[\s|^$*+?.()[\]{}\\]/.test(tokenOrTerm)) {
        return `"${tokenOrTerm}"`;
    }
    return tokenOrTerm;
}
function formatNegatedGroup(tokens) {
    return `"!${tokens.join("|")}"`;
}
/**
 * Compiles a verified PoE2 stash, vendor, waystone, tablet, or relic search regex
 * matching `https://poe2.re` client rules:
 * - Multi-term / quoted negation is ALWAYS `"!term1|term2"` (`!` INSIDE quotes, NEVER `!"..."`).
 * - Single-word state negation uses `!corr` (per `WaystoneResult.ts`).
 * - Defaults `max_chars` to `50` (PoE2's universal safe search-bar limit; supports up to `250`).
 * - Guarantees 0 false positives against unselected mods and Waystone header/property lines.
 */
export function compilePoe2Regex(input = {}) {
    const domain = (input.domain || "waystone").toLowerCase();
    const poe2ReCompatible = input.poe2_re_compatible !== false;
    const round10 = Boolean(input.round10);
    const maxChars = Math.max(20, Math.min(POE2_CLIENT_MAX_CHARS, input.max_chars ?? POE2_DEFAULT_COMPACT_LIMIT));
    const pool = input.custom_pool ?? WAYSTONE_MODS;
    const usingDefaultPool = !input.custom_pool;
    const clauses = [];
    const omitted = [];
    const warnings = [];
    const excludeTerms = asList(input.exclude);
    const mustTerms = asList(input.must_match);
    const anyTerms = asList(input.any_match);
    const wantedMods = asList(input.wanted_mods);
    let falsePositives = 0;
    let falseNegatives = 0;
    const parts = [];
    const tryAdd = (formatted, clause) => {
        if (!formatted)
            return;
        const candidate = parts.length ? `${parts.join(" ")} ${formatted}` : formatted;
        if (candidate.length <= maxChars) {
            parts.push(formatted);
            clauses.push(clause);
        }
        else {
            omitted.push(clause.label);
        }
    };
    if (domain === "waystone") {
        // 1. Resolve excluded Waystone mods from build_preset + archetypes + avoid_hazards + exclude
        const excludedMods = new Map();
        const addModById = (id) => {
            const m = pool.find((x) => x.id === id);
            if (m)
                excludedMods.set(m.id, m);
        };
        if (input.build_preset) {
            const preset = resolvePreset(input.build_preset);
            if (preset) {
                for (const id of WAYSTONE_BUILD_PRESETS[preset]) {
                    addModById(id);
                }
            }
            else {
                warnings.push(`Unknown build_preset "${input.build_preset}"; falling back to requested archetypes/exclusions.`);
            }
        }
        const archetypes = asList(input.archetypes);
        if (input.avoid_hazards || archetypes.length > 0) {
            const targetList = archetypes.length ? archetypes : ["es_ci"];
            for (const rawArch of targetList) {
                const key = normalizeKey(rawArch);
                const preset = resolvePreset(rawArch);
                if (preset && usingDefaultPool) {
                    for (const id of WAYSTONE_BUILD_PRESETS[preset]) {
                        addModById(id);
                    }
                }
                for (const m of pool) {
                    if (m.archetypes.some((a) => a === key || a === preset)) {
                        excludedMods.set(m.id, m);
                    }
                }
            }
        }
        const unmatchedExcludeTerms = [];
        for (const term of excludeTerms) {
            const hits = resolveWaystoneTermToMods(term, pool);
            if (hits.length) {
                for (const h of hits)
                    excludedMods.set(h.id, h);
            }
            else {
                const clean = sanitizeUserTerm(term).toLowerCase();
                if (clean)
                    unmatchedExcludeTerms.push(clean);
            }
        }
        const targetList = [...excludedMods.values()];
        const benignMods = pool.filter((m) => !excludedMods.has(m.id));
        const forbiddenLines = [
            ...benignMods.flatMap(expandModLines),
            ...(usingDefaultPool ? WAYSTONE_HEADER_AND_PROPERTY_LINES : []),
        ];
        let keptTokens = [];
        if (targetList.length > 0 || unmatchedExcludeTerms.length > 0) {
            // Collect per-mod tokens: prefer verified poe2.re tokens when poe2ReCompatible & 0-FP
            const directTokens = [];
            const fallbackMods = [];
            for (const m of targetList) {
                if (poe2ReCompatible && m.token) {
                    let safe = false;
                    try {
                        const re = new RegExp(m.token, "i");
                        safe = forbiddenLines.every((line) => !re.test(line));
                    }
                    catch {
                        safe = false;
                    }
                    if (safe) {
                        directTokens.push(m.token);
                        continue;
                    }
                }
                fallbackMods.push(m);
            }
            if (fallbackMods.length > 0) {
                directTokens.push(...minimalExcludeTokens(fallbackMods.map((m) => m.text), forbiddenLines));
            }
            let candidateTokens = [
                ...new Set([...directTokens, ...unmatchedExcludeTerms]),
            ];
            const budget = maxChars - 3; // for `"!..."`
            const directJoinedLen = candidateTokens.join("|").length;
            // Apply safe poe2.re optimizationTable compression when requested or needed to fit maxChars
            if (poe2ReCompatible &&
                usingDefaultPool &&
                fallbackMods.length === 0 &&
                (input.optimize_tokens || directJoinedLen > budget)) {
                const compressed = compressWaystoneTokens(targetList, forbiddenLines);
                const compressedWithExtra = [...new Set([...compressed, ...unmatchedExcludeTerms])];
                if (compressedWithExtra.join("|").length <= directJoinedLen) {
                    candidateTokens = compressedWithExtra;
                }
            }
            let usedLen = 0;
            for (const tok of candidateTokens) {
                const addLen = keptTokens.length === 0 ? tok.length : tok.length + 1;
                if (usedLen + addLen <= budget) {
                    keptTokens.push(tok);
                    usedLen += addLen;
                }
                else {
                    omitted.push(`exclude:${tok}`);
                }
            }
            if (keptTokens.length > 0) {
                const pat = keptTokens.join("|");
                const formatted = formatNegatedGroup(keptTokens);
                // Escape user-provided unmatched terms when building the internal verification RegExp
                // to prevent SyntaxError crashes or ReDoS backtracking on untrusted input.
                const unmatchedSet = new Set(unmatchedExcludeTerms);
                const safePat = keptTokens.map((t) => (unmatchedSet.has(t) ? escapeRegExpLiteral(t) : t)).join("|");
                let re = null;
                try {
                    re = new RegExp(safePat, "i");
                }
                catch {
                    re = null;
                }
                const matchedExcludedTexts = re
                    ? targetList
                        .filter((m) => expandModLines(m).some((line) => re.test(line)))
                        .map((m) => m.text)
                    : [];
                parts.push(formatted);
                clauses.push({
                    kind: "exclude",
                    label: `Exclude (${matchedExcludedTexts.length || keptTokens.length} hazards)`,
                    pattern: pat,
                    formatted,
                    negated: true,
                    matched_mods: matchedExcludedTexts,
                });
                if (re) {
                    for (const line of forbiddenLines) {
                        if (re.test(line))
                            falsePositives++;
                    }
                    for (const m of targetList) {
                        if (!expandModLines(m).some((line) => re.test(line)))
                            falseNegatives++;
                    }
                }
            }
        }
        // 2. Waystone Rarity, Tier, Revives, State, Wanted Mods, Quantifiers (matching poe2.re WaystoneResult.ts)
        const rarityClause = generateRarityRegex(input.rarity);
        if (rarityClause) {
            tryAdd(rarityClause, {
                kind: "include",
                label: `Rarity (${asList(input.rarity).join("/")})`,
                pattern: rarityClause.slice(1, -1),
                formatted: rarityClause,
                negated: false,
                matched_mods: [],
            });
        }
        const tierClause = generateWaystoneTierRegex(input.min_tier, input.max_tier);
        if (tierClause) {
            tryAdd(tierClause, {
                kind: "numeric",
                label: `Tier ${input.min_tier ?? 1}-${input.max_tier ?? 16}`,
                pattern: tierClause.slice(1, -1),
                formatted: tierClause,
                negated: false,
                matched_mods: [],
            });
        }
        const revivesClause = generateWaystoneReviveRegex(input.min_revives, input.max_revives);
        if (revivesClause) {
            tryAdd(revivesClause, {
                kind: "numeric",
                label: `Revives ${input.min_revives ?? 0}-${input.max_revives ?? 6}`,
                pattern: revivesClause.slice(1, -1),
                formatted: revivesClause,
                negated: false,
                matched_mods: [],
            });
        }
        if (input.delirious) {
            tryAdd("delir", {
                kind: "include",
                label: "Delirious",
                pattern: "delir",
                formatted: "delir",
                negated: false,
                matched_mods: ["Players in Area are #% Delirious"],
            });
        }
        if (input.corrupted && !input.uncorrupted) {
            tryAdd("corr", {
                kind: "include",
                label: "Corrupted",
                pattern: "corr",
                formatted: "corr",
                negated: false,
                matched_mods: [],
            });
        }
        else if (!input.corrupted && input.uncorrupted) {
            tryAdd("!corr", {
                kind: "exclude",
                label: "Uncorrupted",
                pattern: "corr",
                formatted: "!corr",
                negated: true,
                matched_mods: [],
            });
        }
        // Wanted mods
        if (wantedMods.length > 0) {
            const resolvedWanted = wantedMods.map((w) => {
                const hits = resolveWaystoneTermToMods(w, pool);
                return hits[0]?.token ?? sanitizeUserTerm(w);
            }).filter(Boolean);
            if (resolvedWanted.length > 0) {
                if (input.wanted_mods_match === "all") {
                    for (const tok of resolvedWanted) {
                        const f = formatIncludeClause(tok);
                        tryAdd(f, {
                            kind: "include",
                            label: `Want: ${tok}`,
                            pattern: tok,
                            formatted: f,
                            negated: false,
                            matched_mods: [],
                        });
                    }
                }
                else {
                    const pat = resolvedWanted.join("|");
                    const f = resolvedWanted.length === 1 ? formatIncludeClause(pat) : `"${pat}"`;
                    tryAdd(f, {
                        kind: "include",
                        label: `Want any (${resolvedWanted.length})`,
                        pattern: pat,
                        formatted: f,
                        negated: false,
                        matched_mods: [],
                    });
                }
            }
        }
        // Quantifiers using exact poe2.re WaystoneResult.ts prefixes
        const quantifiers = [
            { val: input.min_item_rarity, prefix: "m rar.*", label: "Item Rarity" },
            { val: input.min_waystone_drop, prefix: "p c.*", label: "Waystone Drop" },
            { val: input.min_monster_effectiveness, prefix: "r ef.*", label: "Monster Effectiveness" },
            { val: input.min_monster_rarity, prefix: "r rar.*", label: "Monster Rarity" },
            { val: input.min_pack_size, prefix: "k s.*", label: "Pack Size" },
        ];
        for (const q of quantifiers) {
            if (q.val && q.val > 0) {
                const numRe = generatePoe2NumberRegex(q.val, round10);
                if (numRe) {
                    const pat = `${q.prefix}${numRe}%`;
                    const formatted = `"${pat}"`;
                    tryAdd(formatted, {
                        kind: "numeric",
                        label: `${q.label} >= ${q.val}%`,
                        pattern: pat,
                        formatted,
                        negated: false,
                        matched_mods: [],
                    });
                }
            }
        }
    }
    else if (domain === "vendor") {
        const rarityClause = generateRarityRegex(input.rarity);
        if (rarityClause) {
            tryAdd(rarityClause, { kind: "include", label: "Rarity", pattern: rarityClause.slice(1, -1), formatted: rarityClause, negated: false, matched_mods: [] });
        }
        if (input.quality) {
            tryAdd(`"y: \\+"`, { kind: "include", label: "Quality", pattern: "y: \\+", formatted: `"y: \\+"`, negated: false, matched_mods: [] });
        }
        if (input.sockets) {
            tryAdd(`"ts: S"`, { kind: "include", label: "Sockets", pattern: "ts: S", formatted: `"ts: S"`, negated: false, matched_mods: [] });
        }
        const ilvlPat = generateVendorLevelRangeRegex(input.min_ilvl, input.max_ilvl, "m level: ");
        if (ilvlPat) {
            tryAdd(`"${ilvlPat}"`, { kind: "numeric", label: "Item Level", pattern: ilvlPat, formatted: `"${ilvlPat}"`, negated: false, matched_mods: [] });
        }
        const clvlPat = generateVendorLevelRangeRegex(input.min_clvl, input.max_clvl, "s: level ");
        if (clvlPat) {
            tryAdd(`"${clvlPat}"`, { kind: "numeric", label: "Character Level", pattern: clvlPat, formatted: `"${clvlPat}"`, negated: false, matched_mods: [] });
        }
        if (excludeTerms.length > 0) {
            const tokens = excludeTerms.map(resolveVendorToken).filter(Boolean);
            if (tokens.length > 0) {
                const formatted = formatNegatedGroup(tokens);
                tryAdd(formatted, { kind: "exclude", label: `Exclude (${tokens.length})`, pattern: tokens.join("|"), formatted, negated: true, matched_mods: [] });
            }
        }
    }
    else if (domain === "tablet") {
        const rarityClause = generateRarityRegex(input.rarity);
        if (rarityClause) {
            tryAdd(rarityClause, { kind: "include", label: "Rarity", pattern: rarityClause.slice(1, -1), formatted: rarityClause, negated: false, matched_mods: [] });
        }
        const tabletTypes = asList(input.tablet_types)
            .map((t) => TABLET_TYPE_TOKENS[t.toLowerCase()])
            .filter((t) => Boolean(t));
        if (tabletTypes.length > 0) {
            const f = tabletTypes.length === 1 ? `"${tabletTypes[0]}"` : `"(${tabletTypes.join("|")})"`;
            tryAdd(f, { kind: "include", label: "Tablet Type", pattern: tabletTypes.join("|"), formatted: f, negated: false, matched_mods: [] });
        }
        if (input.min_uses !== undefined && input.min_uses >= 1 && input.min_uses <= 18) {
            const n = Math.floor(input.min_uses);
            const numRe = n < 10 ? `(${n === 9 ? "9" : `[${n}-9]`}|1[0-8])` : `(1[${n % 10}-8])`;
            const f = `"${numRe} us"`;
            tryAdd(f, { kind: "numeric", label: `Min Uses >= ${n}`, pattern: `${numRe} us`, formatted: f, negated: false, matched_mods: [] });
        }
        if (excludeTerms.length > 0) {
            const tokens = excludeTerms.map((t) => resolveSimpleCatalogToken(t, POE2_TABLET_MODS)).filter(Boolean);
            if (tokens.length > 0) {
                const formatted = formatNegatedGroup(tokens);
                tryAdd(formatted, { kind: "exclude", label: `Exclude (${tokens.length})`, pattern: tokens.join("|"), formatted, negated: true, matched_mods: [] });
            }
        }
    }
    else if (domain === "relic") {
        if (excludeTerms.length > 0) {
            const tokens = excludeTerms.map((t) => resolveSimpleCatalogToken(t, POE2_RELIC_MODS)).filter(Boolean);
            if (tokens.length > 0) {
                const formatted = formatNegatedGroup(tokens);
                tryAdd(formatted, { kind: "exclude", label: `Exclude (${tokens.length})`, pattern: tokens.join("|"), formatted, negated: true, matched_mods: [] });
            }
        }
    }
    else {
        // Stash / Item / Jewel generic PoE2 search
        const requestedRarity = asList(input.rarity);
        if (requestedRarity.length > 0) {
            warnings.push(`Unsupported clause for domain "${domain}": rarity (${requestedRarity.join(", ")}) is not emitted; only waystone, vendor and tablet searches filter by rarity.`);
        }
        const hasIlvl = input.min_ilvl !== undefined || input.max_ilvl !== undefined;
        if (hasIlvl) {
            warnings.push(`Unsupported clause for domain "${domain}": item level (${input.min_ilvl ?? "*"}-${input.max_ilvl ?? "*"}) is not emitted; only the vendor domain emits "m level:" clauses.`);
        }
        if (input.quality) {
            warnings.push(`Unsupported clause for domain "${domain}": quality is not emitted by the generic item search compiler.`);
        }
        if (input.sockets) {
            warnings.push(`Unsupported clause for domain "${domain}": sockets is not emitted by the generic item search compiler.`);
        }
        if (input.min_clvl !== undefined || input.max_clvl !== undefined) {
            warnings.push(`Unsupported clause for domain "${domain}": character level (${input.min_clvl ?? "*"}-${input.max_clvl ?? "*"}) is not emitted; only the vendor domain emits "s: level" clauses.`);
        }
        if (excludeTerms.length > 0) {
            const tokens = excludeTerms.map((t) => sanitizeUserTerm(t).toLowerCase()).filter(Boolean);
            if (tokens.length > 0) {
                const formatted = formatNegatedGroup(tokens);
                tryAdd(formatted, { kind: "exclude", label: `Exclude (${tokens.length})`, pattern: tokens.join("|"), formatted, negated: true, matched_mods: [] });
            }
        }
        if (mustTerms.length > 0 || anyTerms.length > 0 || excludeTerms.length > 0) {
            warnings.push('Item-name literals are passed through verbatim and are not covered by the 0-false-positive guarantee (e.g. "Gaze" also matches "The Everlasting Gaze").');
        }
    }
    // Generic must_match & any_match across all domains
    const resolveDomainTerm = (raw) => {
        if (domain === "waystone") {
            const hits = resolveWaystoneTermToMods(raw, pool);
            return hits[0]?.token ?? sanitizeUserTerm(raw);
        }
        if (domain === "vendor")
            return resolveVendorToken(raw);
        if (domain === "tablet")
            return resolveSimpleCatalogToken(raw, POE2_TABLET_MODS);
        if (domain === "relic")
            return resolveSimpleCatalogToken(raw, POE2_RELIC_MODS);
        return sanitizeUserTerm(raw);
    };
    for (const m of mustTerms) {
        const resolved = resolveDomainTerm(m);
        if (!resolved)
            continue;
        const f = formatIncludeClause(resolved);
        tryAdd(f, {
            kind: "include",
            label: `Must: ${sanitizeUserTerm(m)}`,
            pattern: resolved,
            formatted: f,
            negated: false,
            matched_mods: [],
        });
    }
    if (anyTerms.length > 0) {
        const resolved = anyTerms.map(resolveDomainTerm).filter(Boolean);
        if (resolved.length > 0) {
            const pat = resolved.join("|");
            const f = `"${pat}"`;
            tryAdd(f, {
                kind: "include",
                label: `Any: ${anyTerms.map(sanitizeUserTerm).join(" | ")}`,
                pattern: pat,
                formatted: f,
                negated: false,
                matched_mods: [],
            });
        }
    }
    if (omitted.length > 0) {
        warnings.push(`Omitted ${omitted.length} clause(s) to stay within ${maxChars}-char cap: ${omitted.join(", ")}.`);
    }
    const regex = parts.join(" ");
    return {
        patch: "1.0.0",
        domain,
        regex,
        char_length: regex.length,
        max_chars: maxChars,
        within_client_limit: regex.length <= maxChars && regex.length <= POE2_CLIENT_MAX_CHARS,
        clauses,
        false_positives: falsePositives,
        false_negatives: falseNegatives,
        omitted_clauses: omitted,
        warnings,
    };
}
