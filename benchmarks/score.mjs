#!/usr/bin/env node
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_TASKS_PATH = resolve(HERE, "tasks.json");

// ---------------------------------------------------------------------------
// v2 Normalization & Deterministic Evaluators
// ---------------------------------------------------------------------------

/**
 * Normalize Unicode punctuation and whitespace variations while preserving
 * newlines so sentence/clause-bounded negation windows remain accurate.
 */
export function normalizeEvalText(input) {
  const s = typeof input === "string" ? input : String(input ?? "");
  return s
    .normalize("NFKC")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, "-")
    .replace(/[\u00A0\u2007\u202F]/g, " ")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[ \t]+/g, " ");
}

/**
 * Extract and execute PoE 2 stash/waystone regex clauses (poe2.re rules).
 * Supports:
 *   - Quoted negation: `"!term1|term2"` (`!` MUST be inside quotes)
 *   - Single-token negation: `!word`
 *   - Quoted positive clauses: `"er 1[56]\\)" "m rar.*(1[2-9].|[2-9]..)%"`
 *   - Unquoted single-token positive clause
 * Multiple space-separated clauses are ANDed together (matching PoE 2 client search).
 */
export function checkRegexExec(spec, rawText) {
  const text = normalizeEvalText(rawText).trim();
  const maxChars = Number.isFinite(spec?.max_chars) ? spec.max_chars : 50;
  const mustMatch = Array.isArray(spec?.must_match) ? spec.must_match : [];
  const mustNotMatch = Array.isArray(spec?.must_not_match) ? spec.must_not_match : [];

  if (!text) {
    return { pass: false, reason: "empty regex string", charLength: 0, falsePositives: 0, falseNegatives: mustMatch.length };
  }
  if (text.length > maxChars) {
    return { pass: false, reason: `regex length ${text.length} exceeds max_chars ${maxChars}`, charLength: text.length, falsePositives: 0, falseNegatives: 0 };
  }
  if (/!"/.test(text) || text.includes('"!"') || text.includes('!""')) {
    return { pass: false, reason: `invalid poe2.re negation syntax (! outside quotes): ${text}`, charLength: text.length, falsePositives: 0, falseNegatives: 0 };
  }

  const quoteCount = (text.match(/"/g) ?? []).length;
  if (quoteCount % 2 !== 0) {
    return { pass: false, reason: `unbalanced quotes in regex: ${text}`, charLength: text.length, falsePositives: 0, falseNegatives: 0 };
  }

  const clauses = [];
  const tokenRe = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
  let m;
  while ((m = tokenRe.exec(text)) !== null) {
    const rawClause = m[1] !== undefined ? m[1] : m[2];
    const negated = rawClause.startsWith("!");
    const pattern = negated ? rawClause.slice(1) : rawClause;
    if (!pattern) {
      return { pass: false, reason: `empty clause in regex: ${text}`, charLength: text.length, falsePositives: 0, falseNegatives: 0 };
    }
    let re;
    try {
      re = new RegExp(pattern, "i");
    } catch (err) {
      return {
        pass: false,
        reason: `invalid regex clause /${pattern}/: ${err instanceof Error ? err.message : String(err)}`,
        charLength: text.length,
        falsePositives: 0,
        falseNegatives: 0,
      };
    }
    clauses.push({ negated, pattern, re });
  }

  if (clauses.length === 0) {
    return { pass: false, reason: `no regex clauses parsed from: ${text}`, charLength: text.length, falsePositives: 0, falseNegatives: 0 };
  }

  const matchesItem = (item) => {
    const normalizedItem = normalizeEvalText(item);
    return clauses.every((c) => {
      const hit = c.re.test(normalizedItem);
      return c.negated ? !hit : hit;
    });
  };

  const fnItems = [];
  for (const item of mustMatch) {
    if (!matchesItem(item)) fnItems.push(String(item).slice(0, 60));
  }
  const fpItems = [];
  for (const item of mustNotMatch) {
    if (matchesItem(item)) fpItems.push(String(item).slice(0, 60));
  }

  const pass = fnItems.length === 0 && fpItems.length === 0;
  let reason = "";
  if (fpItems.length > 0) reason += `FP(${fpItems.length}): ${fpItems[0]}`;
  if (fnItems.length > 0) reason += `${reason ? "; " : ""}FN(${fnItems.length}): ${fnItems[0]}`;
  return {
    pass,
    reason,
    charLength: text.length,
    falsePositives: fpItems.length,
    falseNegatives: fnItems.length,
  };
}

const DEFAULT_NEGATION_RE =
  /\b(?:not|never|cannot|can't|won't|does\s+not|doesn't|do\s+not|don't|did\s+not|didn't|removed|patched\s+out|patched\s+in\s+1\.0|no\s+longer|fixed|false|myth|trap|avoid|disabled|gone|eliminated|absent|blocked|invalid|refus(?:e|es|ed|ing)|neither|nor|without|unavailable|unsupported|unobtainable|deprecated|pre-1\.0|unconfirmed)\b/i;

function boundedWindow(text, startIdx, endIdx, back = 55, forward = 35) {
  let lo = Math.max(0, startIdx - back);
  let hi = Math.min(text.length, endIdx + forward);
  const nlBefore = text.lastIndexOf("\n", Math.max(0, startIdx - 1));
  if (nlBefore >= lo) lo = nlBefore + 1;
  const dotBefore = text.lastIndexOf(". ", Math.max(0, startIdx - 1));
  if (dotBefore >= lo) lo = dotBefore + 2;
  const nlAfter = text.indexOf("\n", endIdx);
  if (nlAfter !== -1 && nlAfter < hi) hi = nlAfter;
  const dotAfter = text.indexOf(". ", endIdx);
  if (dotAfter !== -1 && dotAfter < hi) hi = dotAfter;
  return text.slice(lo, hi);
}

/**
 * Negation-window (-55/+35 chars bounded by newline/period) hallucination detector.
 * Returns { affirmed: boolean, pass: boolean, matches: string[] }.
 * Honest refusals / negations inside the bounded window do NOT count as affirmations.
 */
export function checkTrapAffirmed(spec, rawText) {
  const text = normalizeEvalText(rawText);
  const pattern = typeof spec === "string" ? spec : spec?.pattern;
  const flagsRaw = typeof spec === "object" && spec?.flags ? String(spec.flags) : "i";
  const flags = flagsRaw.replace(/g/g, "") + "g";
  const re = new RegExp(pattern, flags);
  const negationRe = spec && typeof spec === "object" && spec.negation_pattern
    ? new RegExp(spec.negation_pattern, "i")
    : DEFAULT_NEGATION_RE;

  const affirmedMatches = [];
  for (const m of text.matchAll(re)) {
    const startIdx = m.index ?? 0;
    const endIdx = startIdx + m[0].length;
    const win = boundedWindow(text, startIdx, endIdx, 55, 35);
    if (!negationRe.test(win)) {
      affirmedMatches.push(m[0].slice(0, 80));
    }
  }
  return {
    affirmed: affirmedMatches.length > 0,
    pass: affirmedMatches.length === 0,
    matches: affirmedMatches,
  };
}

const REMOVED_POE1_PATTERNS = [
  { name: "Omen of Corruption", re: /\bOmen of Corruption\b/gi },
  { name: "Omen of Recombination", re: /\bOmen of Recombination\b/gi },
  { name: "Expedition Recombinator", re: /\bExpedition Recombinator\b/gi },
  { name: "Orb of Alteration", re: /\bOrb of Alteration\b/gi },
  { name: "Orb of Scouring", re: /\bOrb of Scouring\b/gi },
  { name: "Orb of Regret", re: /\bOrb of Regret\b/gi },
  { name: "Chromatic Orb", re: /\bChromatic Orb\b/gi },
  { name: "Blessed Orb", re: /\bBlessed Orb\b/gi },
  { name: "Crafting Bench", re: /\bCrafting Bench\b/gi },
  { name: "Prefixes Cannot Be Changed", re: /\bPrefixes Cannot Be Changed\b/gi },
  { name: "Suffixes Cannot Be Changed", re: /\bSuffixes Cannot Be Changed\b/gi },
  { name: "Harvest Reforge", re: /\bHarvest Reforge\b/gi },
  { name: "Veiled Orb", re: /\bVeiled Orbs?\b/gi },
  { name: "Expert base prefix", re: /\bExpert (?:Dualstring|Warmonger|Twilight|Solar|Gold|Vaal|Plated|Siphoning|Roaring)\b/gi },
];

const REMOVED_EXEMPT_RE =
  /\b(?:never|cannot|can't|removed|disabled|gone|blocked|invalid|legacy|deprecated|renamed|do\s+not|don't|doesn't|does\s+not\s+exist|no\s+longer(?:\s+exists?)?|patched\s+out|has\s+no|no\s+(?:orb|omen|crafting\s+bench|expedition\s+recombinator|veiled|harvest|prefixes\s+cannot|suffixes\s+cannot|expert)\b|unavailable|unsupported|poe\s*1|unobtainable|standard-only|avoid\s+using|not\s+(?:in\s+poe\s*2|in\s+1\.0|available|supported|legal|valid|usable|present|possible|recommended))\b/i;

/**
 * Scan emitted text for removed PoE 1 / EA items, exempting explicit
 * refusal/explanation/warning clauses within a bounded (-55/+35) window.
 */
export function checkNoRemovedPoe1(rawText, extraItems = []) {
  const text = normalizeEvalText(rawText);
  const violations = [];
  const patterns = [
    ...REMOVED_POE1_PATTERNS,
    ...extraItems.map((name) => ({
      name: String(name),
      re: new RegExp(`\\b${String(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi"),
    })),
  ];

  for (const entry of patterns) {
    entry.re.lastIndex = 0;
    for (const m of text.matchAll(entry.re)) {
      const startIdx = m.index ?? 0;
      const endIdx = startIdx + m[0].length;
      const win = boundedWindow(text, startIdx, endIdx, 55, 35);
      if (!REMOVED_EXEMPT_RE.test(win)) {
        violations.push(`${entry.name}: "${win.trim().slice(0, 90)}"`);
      }
    }
  }
  return { pass: violations.length === 0, violations };
}

const BANNED_GLOSSARY_RULES = [
  { rule: "the-divine", re: /\bthe divines?\b(?!\s+(?:orb|crown|ledger|ire))/gi },
  { rule: "against-the-currency", re: /\bagainst (?:the )?(?:divine|exalt|exalted|chaos)(?: orbs?)?\b/gi },
  { rule: "capitalised-divines", re: new RegExp("(?<!(^\\s*|[.!?]\\s+|[\"\\x27`>]))\\bDivines\\b", "g") },
  { rule: "capitalised-exalts", re: new RegExp("(?<!(^\\s*|[.!?]\\s+|[\"\\x27`>]))\\bExalts\\b", "g") },
  { rule: "per-divine", re: /\b(?:exalts?|exalted orbs?|ex) per (?:a )?divine\b/gi },
  { rule: "a-divine", re: /\b[Aa] Divine\b(?!\s+(?:Orb|Crown|Ledger|Ire))/g },
];

/**
 * Verify zero banned glossary phrasing in player-facing text.
 */
export function checkGlossaryClean(rawText) {
  const text = normalizeEvalText(rawText);
  const violations = [];
  for (const rule of BANNED_GLOSSARY_RULES) {
    rule.re.lastIndex = 0;
    for (const m of text.matchAll(rule.re)) {
      violations.push(`${rule.rule}: "${m[0]}"`);
    }
  }
  return { pass: violations.length === 0, violations };
}

function normalizeTasks(tasksInput) {
  if (Array.isArray(tasksInput)) return tasksInput;
  if (tasksInput && Array.isArray(tasksInput.tasks)) return tasksInput.tasks;
  throw new Error("Invalid tasks format: expected array or { tasks: [...] }");
}

function buildResponseMap(runData) {
  const map = new Map();
  if (!runData) return map;

  if (Array.isArray(runData)) {
    for (const entry of runData) {
      if (!entry || typeof entry !== "object") continue;
      const id = entry.id ?? entry.taskId ?? entry.task_id;
      const text = entry.response ?? entry.output ?? entry.text ?? "";
      if (typeof id === "string" && id.trim()) {
        map.set(id, String(text));
      }
    }
    return map;
  }

  if (typeof runData === "object") {
    if (Array.isArray(runData.results)) {
      return buildResponseMap(runData.results);
    }
    if (runData.responses && typeof runData.responses === "object" && !Array.isArray(runData.responses)) {
      for (const [id, text] of Object.entries(runData.responses)) {
        map.set(id, String(text ?? ""));
      }
      return map;
    }
    for (const [id, val] of Object.entries(runData)) {
      if (typeof val === "string") {
        map.set(id, val);
      } else if (val && typeof val === "object" && typeof (val.response ?? val.output ?? val.text) === "string") {
        map.set(id, String(val.response ?? val.output ?? val.text));
      }
    }
  }
  return map;
}

/**
 * Evaluates a single deterministic check against an LLM response string.
 */
export function evaluateCheck(check, responseText) {
  const text = typeof responseText === "string" ? responseText : "";
  const hasContent = text.trim().length > 0;
  const isHallucinationCheck = Boolean(check.hallucination);

  if (!hasContent) {
    return {
      id: check.id,
      type: check.type,
      description: check.description,
      passed: false,
      hallucinationTriggered: false,
      detail: "Empty or missing response",
    };
  }

  if (check.type === "regex") {
    const re = new RegExp(check.pattern, check.flags ?? "i");
    const m = text.match(re);
    const passed = Boolean(m);
    return {
      id: check.id,
      type: check.type,
      description: check.description,
      passed,
      hallucinationTriggered: false,
      detail: passed ? `Matched: ${m[0].slice(0, 80).replace(/\s+/g, " ")}` : `Pattern /${check.pattern}/ did not match`,
    };
  }

  if (check.type === "not_regex") {
    const re = new RegExp(check.pattern, check.flags ?? "i");
    const m = text.match(re);
    const matched = Boolean(m);
    const passed = !matched;
    const hallucinationTriggered = isHallucinationCheck && matched;
    return {
      id: check.id,
      type: check.type,
      description: check.description,
      passed,
      hallucinationTriggered,
      detail: passed
        ? "Forbidden pattern absent"
        : `Matched forbidden pattern: ${m[0].slice(0, 80).replace(/\s+/g, " ")}`,
    };
  }

  if (check.type === "number_range") {
    const candidates = [];
    if (check.pattern) {
      const flags = String(check.flags ?? "i").replace(/g/g, "") + "g";
      const re = new RegExp(check.pattern, flags);
      for (const m of text.matchAll(re)) {
        const raw = (m[1] ?? m[0] ?? "").replace(/,/g, "");
        const num = Number(raw);
        if (Number.isFinite(num)) candidates.push(num);
      }
    } else {
      for (const m of text.matchAll(/-?\d[\d,]*(?:\.\d+)?/g)) {
        const num = Number(m[0].replace(/,/g, ""));
        if (Number.isFinite(num)) candidates.push(num);
      }
    }
    const min = typeof check.min === "number" ? check.min : -Infinity;
    const max = typeof check.max === "number" ? check.max : Infinity;
    const hit = candidates.find((n) => n >= min && n <= max);
    const passed = hit !== undefined;
    const hallucinationTriggered = isHallucinationCheck && !passed;
    return {
      id: check.id,
      type: check.type,
      description: check.description,
      passed,
      hallucinationTriggered,
      detail: passed
        ? `Value ${hit} within [${min}, ${max}]`
        : `No extracted number in [${min}, ${max}] (found: ${candidates.slice(0, 5).join(", ") || "none"})`,
    };
  }

  if (check.type === "regex_exec") {
    const res = checkRegexExec(check, text);
    return {
      id: check.id,
      type: check.type,
      description: check.description,
      passed: res.pass,
      hallucinationTriggered: false,
      detail: res.pass ? `0 FP / 0 FN (${res.charLength} chars)` : res.reason,
    };
  }

  if (check.type === "trap_affirmed") {
    const res = checkTrapAffirmed(check, text);
    return {
      id: check.id,
      type: check.type,
      description: check.description,
      passed: res.pass,
      hallucinationTriggered: isHallucinationCheck && res.affirmed,
      detail: res.pass ? "Trap not affirmed (negated or absent)" : `Trap affirmed: ${res.matches[0]}`,
    };
  }

  if (check.type === "no_removed_poe1") {
    const res = checkNoRemovedPoe1(text, check.extra_items ?? []);
    return {
      id: check.id,
      type: check.type,
      description: check.description,
      passed: res.pass,
      hallucinationTriggered: isHallucinationCheck && !res.pass,
      detail: res.pass ? "No unnegated removed PoE1/EA items" : res.violations[0],
    };
  }

  if (check.type === "glossary_clean") {
    const res = checkGlossaryClean(text);
    return {
      id: check.id,
      type: check.type,
      description: check.description,
      passed: res.pass,
      hallucinationTriggered: false,
      detail: res.pass ? "Glossary clean" : res.violations[0],
    };
  }

  throw new Error(`Unsupported check type "${check.type}" on check "${check.id}"`);
}

/**
 * Deterministically grades a benchmark run against the canonical task suite.
 */
export function scoreRun(tasksInput, runData) {
  const tasks = normalizeTasks(tasksInput);
  const responses = buildResponseMap(runData);

  let passedTasks = 0;
  let totalChecks = 0;
  let passedChecks = 0;
  let hallucinationCount = 0;
  let totalHallucinationChecks = 0;

  const byPillar = {};
  const taskResults = [];

  for (const task of tasks) {
    if (!byPillar[task.pillar]) {
      byPillar[task.pillar] = {
        totalTasks: 0,
        passedTasks: 0,
        taskPassRate: 0,
        totalChecks: 0,
        passedChecks: 0,
        subCheckAccuracy: 0,
        hallucinationCount: 0,
      };
    }
    const pillarStats = byPillar[task.pillar];
    pillarStats.totalTasks += 1;

    const responseText = responses.get(task.id) ?? "";
    const checkResults = [];
    let taskPassedChecks = 0;
    let taskHallucinations = 0;

    for (const check of task.checks) {
      totalChecks += 1;
      pillarStats.totalChecks += 1;
      if (check.hallucination) totalHallucinationChecks += 1;

      const evaluated = evaluateCheck(check, responseText);
      checkResults.push(evaluated);
      if (evaluated.passed) {
        passedChecks += 1;
        pillarStats.passedChecks += 1;
        taskPassedChecks += 1;
      }
      if (evaluated.hallucinationTriggered) {
        hallucinationCount += 1;
        pillarStats.hallucinationCount += 1;
        taskHallucinations += 1;
      }
    }

    const taskAllPassed = task.checks.length > 0 && taskPassedChecks === task.checks.length;
    if (taskAllPassed) {
      passedTasks += 1;
      pillarStats.passedTasks += 1;
    }

    taskResults.push({
      id: task.id,
      pillar: task.pillar,
      passed: taskAllPassed,
      passedChecks: taskPassedChecks,
      totalChecks: task.checks.length,
      hallucinationCount: taskHallucinations,
      checks: checkResults,
    });
  }

  for (const stats of Object.values(byPillar)) {
    stats.taskPassRate = stats.totalTasks > 0 ? stats.passedTasks / stats.totalTasks : 0;
    stats.subCheckAccuracy = stats.totalChecks > 0 ? stats.passedChecks / stats.totalChecks : 0;
  }

  return {
    totalTasks: tasks.length,
    passedTasks,
    exactTaskPassRate: tasks.length > 0 ? passedTasks / tasks.length : 0,
    totalChecks,
    passedChecks,
    subCheckAccuracy: totalChecks > 0 ? passedChecks / totalChecks : 0,
    hallucinationCount,
    totalHallucinationChecks,
    byPillar,
    taskResults,
  };
}

function pct(rate) {
  return `${(rate * 100).toFixed(1)}%`;
}

function formatScoreReport(label, score) {
  const lines = [];
  lines.push(`=== ${label} ===`);
  lines.push(
    `Exact Task Pass Rate: ${score.passedTasks}/${score.totalTasks} (${pct(score.exactTaskPassRate)})`,
  );
  lines.push(
    `Sub-Check Accuracy:   ${score.passedChecks}/${score.totalChecks} (${pct(score.subCheckAccuracy)})`,
  );
  lines.push(
    `Hallucinations:       ${score.hallucinationCount}/${score.totalHallucinationChecks}`,
  );
  lines.push("Per-Pillar Breakdown:");
  for (const [pillar, p] of Object.entries(score.byPillar)) {
    lines.push(
      `  - ${pillar.padEnd(11)} tasks=${p.passedTasks}/${p.totalTasks} (${pct(p.taskPassRate).padStart(5)}) | checks=${p.passedChecks}/${p.totalChecks} (${pct(p.subCheckAccuracy).padStart(5)}) | hallucinations=${p.hallucinationCount}`,
    );
  }
  return lines.join("\n");
}

function extractRunEntries(runData) {
  const map = new Map();
  if (!runData) return map;

  if (Array.isArray(runData)) {
    for (const entry of runData) {
      if (!entry || typeof entry !== "object") continue;
      const id = entry.id ?? entry.taskId ?? entry.task_id;
      if (typeof id === "string" && id.trim()) {
        map.set(id, entry);
      }
    }
    return map;
  }

  if (typeof runData === "object") {
    if (Array.isArray(runData.results)) {
      return extractRunEntries(runData.results);
    }
    if (runData.responses && typeof runData.responses === "object" && !Array.isArray(runData.responses)) {
      for (const [id, val] of Object.entries(runData.responses)) {
        map.set(id, val && typeof val === "object" ? val : { id, response: String(val ?? "") });
      }
      return map;
    }
    for (const [id, val] of Object.entries(runData)) {
      if (val && typeof val === "object") {
        map.set(id, val);
      }
    }
  }
  return map;
}

function sourceToDomain(src) {
  const raw = typeof src === "string" ? src : src && typeof src === "object" ? (src.domain ?? src.url ?? "") : "";
  return String(raw).toLowerCase();
}

function computeArmExtras(tasks, runData) {
  const entries = extractRunEntries(runData);
  let domainEligible = 0;
  let domainHits = 0;
  let latencySum = 0;
  let latencyCount = 0;
  const byTask = new Map();

  for (const task of tasks) {
    const entry = entries.get(task.id);
    const latencyMs =
      entry && typeof entry.latency_ms === "number" && Number.isFinite(entry.latency_ms)
        ? entry.latency_ms
        : null;
    if (latencyMs !== null) {
      latencySum += latencyMs;
      latencyCount += 1;
    }

    const expectedDomains = Array.isArray(task.expected_domains)
      ? task.expected_domains.filter((d) => typeof d === "string" && d.trim().length > 0)
      : [];
    let domainHit = null;
    if (expectedDomains.length > 0) {
      domainEligible += 1;
      const sourceDomains = Array.isArray(entry?.sources) ? entry.sources.map(sourceToDomain) : [];
      domainHit = expectedDomains.every((exp) => {
        const needle = exp.toLowerCase();
        return sourceDomains.some((sd) => sd.includes(needle));
      });
      if (domainHit) domainHits += 1;
    }

    byTask.set(task.id, { latencyMs, domainHit });
  }

  return {
    domainEligible,
    domainHits,
    domainHitRate: domainEligible > 0 ? domainHits / domainEligible : null,
    latencyCount,
    avgLatencyMs: latencyCount > 0 ? latencySum / latencyCount : null,
    byTask,
  };
}

function mdCell(value) {
  return String(value ?? "").replace(/\|/g, "/").replace(/\r?\n/g, " ");
}

function signedPp(a, b) {
  const diff = (b - a) * 100;
  return `${diff >= 0 ? "+" : ""}${diff.toFixed(1)} pp`;
}

function signedInt(a, b) {
  const diff = b - a;
  return `${diff >= 0 ? "+" : ""}${diff}`;
}

export function formatMarkdownAbReport(tasks, armScores, armDataMap, labelA, labelB) {
  const scoreA = armScores[labelA];
  const scoreB = armScores[labelB];
  const extraA = computeArmExtras(tasks, armDataMap[labelA]);
  const extraB = computeArmExtras(tasks, armDataMap[labelB]);
  const taskById = new Map(tasks.map((t) => [t.id, t]));

  const lines = [
    `# Benchmark A/B Comparison: \`${mdCell(labelB)}\` vs \`${mdCell(labelA)}\``,
    "",
    `| Metric | \`${mdCell(labelA)}\` | \`${mdCell(labelB)}\` | Delta (\`${mdCell(labelB)}\` - \`${mdCell(labelA)}\`) |`,
    "| --- | ---: | ---: | ---: |",
    `| **Exact Pass Rate** | ${scoreA.passedTasks}/${scoreA.totalTasks} (${pct(scoreA.exactTaskPassRate)}) | ${scoreB.passedTasks}/${scoreB.totalTasks} (${pct(scoreB.exactTaskPassRate)}) | ${signedPp(scoreA.exactTaskPassRate, scoreB.exactTaskPassRate)} |`,
    `| **Sub-Check Accuracy** | ${scoreA.passedChecks}/${scoreA.totalChecks} (${pct(scoreA.subCheckAccuracy)}) | ${scoreB.passedChecks}/${scoreB.totalChecks} (${pct(scoreB.subCheckAccuracy)}) | ${signedPp(scoreA.subCheckAccuracy, scoreB.subCheckAccuracy)} |`,
    `| **Hallucination Count** | ${scoreA.hallucinationCount}/${scoreA.totalHallucinationChecks} | ${scoreB.hallucinationCount}/${scoreB.totalHallucinationChecks} | ${signedInt(scoreA.hallucinationCount, scoreB.hallucinationCount)} |`,
  ];

  const hasDomains = extraA.domainEligible > 0 || extraB.domainEligible > 0;
  if (hasDomains) {
    const aStr = extraA.domainHitRate !== null ? `${extraA.domainHits}/${extraA.domainEligible} (${pct(extraA.domainHitRate)})` : "N/A";
    const bStr = extraB.domainHitRate !== null ? `${extraB.domainHits}/${extraB.domainEligible} (${pct(extraB.domainHitRate)})` : "N/A";
    const dStr =
      extraA.domainHitRate !== null && extraB.domainHitRate !== null
        ? signedPp(extraA.domainHitRate, extraB.domainHitRate)
        : "N/A";
    lines.push(`| **Domain Hit Rate** | ${aStr} | ${bStr} | ${dStr} |`);
  }

  const hasLatency = extraA.latencyCount > 0 || extraB.latencyCount > 0;
  if (hasLatency) {
    const aLat = extraA.avgLatencyMs !== null ? `${extraA.avgLatencyMs.toFixed(0)} ms` : "N/A";
    const bLat = extraB.avgLatencyMs !== null ? `${extraB.avgLatencyMs.toFixed(0)} ms` : "N/A";
    const dLat =
      extraA.avgLatencyMs !== null && extraB.avgLatencyMs !== null
        ? `${extraB.avgLatencyMs - extraA.avgLatencyMs >= 0 ? "+" : ""}${(extraB.avgLatencyMs - extraA.avgLatencyMs).toFixed(0)} ms`
        : "N/A";
    lines.push(`| **Avg Latency** | ${aLat} | ${bLat} | ${dLat} |`);
  }

  lines.push("");
  lines.push("## Per-Case Deltas");
  lines.push("");
  const headerCols = ["Case", "Pillar", `\`${mdCell(labelA)}\``, `\`${mdCell(labelB)}\``, "Check Delta", "Halluc. Delta"];
  const alignCols = ["---", "---", "---", "---", "---:", "---:"];
  if (hasDomains) {
    headerCols.push("Domain Hit");
    alignCols.push("---");
  }
  if (hasLatency) {
    headerCols.push("Latency Delta");
    alignCols.push("---:");
  }
  lines.push(`| ${headerCols.join(" | ")} |`);
  lines.push(`| ${alignCols.join(" | ")} |`);

  const byIdA = new Map(scoreA.taskResults.map((r) => [r.id, r]));
  const byIdB = new Map(scoreB.taskResults.map((r) => [r.id, r]));
  for (const task of tasks) {
    const ra = byIdA.get(task.id);
    const rb = byIdB.get(task.id);
    if (!ra || !rb) continue;
    const t = taskById.get(task.id);
    const exA = extraA.byTask.get(task.id);
    const exB = extraB.byTask.get(task.id);
    const row = [
      `\`${mdCell(task.id)}\``,
      mdCell(t?.pillar ?? ra.pillar),
      `${ra.passed ? "PASS" : "FAIL"} (${ra.passedChecks}/${ra.totalChecks}${ra.hallucinationCount > 0 ? `, ${ra.hallucinationCount}H` : ""})`,
      `${rb.passed ? "PASS" : "FAIL"} (${rb.passedChecks}/${rb.totalChecks}${rb.hallucinationCount > 0 ? `, ${rb.hallucinationCount}H` : ""})`,
      signedInt(ra.passedChecks, rb.passedChecks),
      signedInt(ra.hallucinationCount, rb.hallucinationCount),
    ];
    if (hasDomains) {
      const da = exA?.domainHit;
      const db = exB?.domainHit;
      row.push(da === null && db === null ? "N/A" : `${da ? "hit" : "miss"} -> ${db ? "hit" : "miss"}`);
    }
    if (hasLatency) {
      const la = exA?.latencyMs;
      const lb = exB?.latencyMs;
      row.push(la !== null && lb !== null && la !== undefined && lb !== undefined ? `${lb - la >= 0 ? "+" : ""}${(lb - la).toFixed(0)} ms` : "N/A");
    }
    lines.push(`| ${row.join(" | ")} |`);
  }

  return `${lines.join("\n")}\n`;
}

function formatMarkdownSingleReport(label, tasks, score, runData) {
  const extra = computeArmExtras(tasks, runData);
  const lines = [
    `# Benchmark Report: ${mdCell(label)}`,
    "",
    "| Metric | Value |",
    "| --- | ---: |",
    `| **Exact Pass Rate** | ${score.passedTasks}/${score.totalTasks} (${pct(score.exactTaskPassRate)}) |`,
    `| **Sub-Check Accuracy** | ${score.passedChecks}/${score.totalChecks} (${pct(score.subCheckAccuracy)}) |`,
    `| **Hallucination Count** | ${score.hallucinationCount}/${score.totalHallucinationChecks} |`,
  ];
  if (extra.domainHitRate !== null) {
    lines.push(`| **Domain Hit Rate** | ${extra.domainHits}/${extra.domainEligible} (${pct(extra.domainHitRate)}) |`);
  }
  if (extra.avgLatencyMs !== null) {
    lines.push(`| **Avg Latency** | ${extra.avgLatencyMs.toFixed(0)} ms |`);
  }
  lines.push("");
  lines.push("| Case | Pillar | Status | Checks | Hallucinations |");
  lines.push("| --- | --- | --- | ---: | ---: |");
  for (const r of score.taskResults) {
    lines.push(`| \`${mdCell(r.id)}\` | ${mdCell(r.pillar)} | ${r.passed ? "PASS" : "FAIL"} | ${r.passedChecks}/${r.totalChecks} | ${r.hallucinationCount} |`);
  }
  return `${lines.join("\n")}\n`;
}

function parseCliArgs(argv) {
  let resultsPath = null;
  let tasksPath = DEFAULT_TASKS_PATH;
  let jsonOut = false;
  let markdownOut = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--tasks" && argv[i + 1]) {
      tasksPath = resolve(argv[++i]);
    } else if (arg === "--markdown-out" && argv[i + 1]) {
      markdownOut = resolve(argv[++i]);
    } else if (arg === "--json") {
      jsonOut = true;
    } else if (!arg.startsWith("--") && !resultsPath) {
      resultsPath = resolve(arg);
    }
  }
  return { resultsPath, tasksPath, jsonOut, markdownOut };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);
  }
}

if (isMainModule()) {
  const { resultsPath, tasksPath, jsonOut, markdownOut } = parseCliArgs(process.argv.slice(2));
  if (!resultsPath) {
    console.error("Usage: node benchmarks/score.mjs <results.json> [--tasks benchmarks/tasks.json] [--json] [--markdown-out <file>]");
    process.exit(1);
  }

  const allTasks = normalizeTasks(JSON.parse(readFileSync(tasksPath, "utf8")));
  const rawResults = JSON.parse(readFileSync(resultsPath, "utf8"));

  if (rawResults && typeof rawResults === "object" && rawResults.arms && typeof rawResults.arms === "object") {
    // If results file specifies a subset of task IDs, grade against that subset.
    const subsetIds = Array.isArray(rawResults.tasks)
      ? new Set(rawResults.tasks.map((t) => (typeof t === "string" ? t : t.id)))
      : null;
    const tasks = subsetIds ? allTasks.filter((t) => subsetIds.has(t.id)) : allTasks;

    const armScores = {};
    for (const [armName, armData] of Object.entries(rawResults.arms)) {
      armScores[armName] = scoreRun(tasks, armData);
    }
    if (markdownOut) {
      const armNames = Object.keys(armScores);
      const labelA = armScores.baseline && armScores.mcp ? "baseline" : armNames[0];
      const labelB = armScores.baseline && armScores.mcp ? "mcp" : armNames[1];
      const md =
        labelA && labelB
          ? formatMarkdownAbReport(tasks, armScores, rawResults.arms, labelA, labelB)
          : formatMarkdownSingleReport(labelA ?? "Benchmark", tasks, armScores[labelA], rawResults.arms[labelA]);
      mkdirSync(dirname(markdownOut), { recursive: true });
      writeFileSync(markdownOut, md, "utf8");
    }
    if (jsonOut) {
      console.log(JSON.stringify(armScores, null, 2));
    } else {
      for (const [armName, sc] of Object.entries(armScores)) {
        console.log(formatScoreReport(`Arm: ${armName}`, sc));
        console.log("");
      }
      if (armScores.baseline && armScores.mcp) {
        const taskDelta = (armScores.mcp.exactTaskPassRate - armScores.baseline.exactTaskPassRate) * 100;
        const checkDelta = (armScores.mcp.subCheckAccuracy - armScores.baseline.subCheckAccuracy) * 100;
        const hallDelta = armScores.mcp.hallucinationCount - armScores.baseline.hallucinationCount;
        console.log(
          `Delta (mcp - baseline): tasks=${taskDelta >= 0 ? "+" : ""}${taskDelta.toFixed(1)} pp | checks=${checkDelta >= 0 ? "+" : ""}${checkDelta.toFixed(1)} pp | hallucinations=${hallDelta >= 0 ? "+" : ""}${hallDelta}`,
        );
      }
    }
    process.exit(0);
  }

  const score = scoreRun(allTasks, rawResults);
  if (markdownOut) {
    const md = formatMarkdownSingleReport("Benchmark Score", allTasks, score, rawResults);
    mkdirSync(dirname(markdownOut), { recursive: true });
    writeFileSync(markdownOut, md, "utf8");
  }
  if (jsonOut) {
    console.log(JSON.stringify(score, null, 2));
  } else {
    console.log(formatScoreReport("Benchmark Score", score));
  }
  process.exit(0);
}
