#!/usr/bin/env node
/**
 * Website Freshness & Patch Purity Audit (PoE2 1.0 / 1.0.1 Conquerors of Wraeclast)
 *
 * Scans every index.html under:
 *   website/public/{farming,crafting,builds,craft,spirit,filter,regex}
 *
 * Zero external dependencies (Node 24 built-ins only).
 * Usage:
 *   node scripts/audit-website-freshness.mjs
 *   node scripts/audit-website-freshness.mjs --verbose
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const ROOT = resolve(process.cwd());
const SCAN_DIRS = [
  "website/public/farming",
  "website/public/crafting",
  "website/public/builds",
  "website/public/craft",
  "website/public/spirit",
  "website/public/filter",
  "website/public/regex",
];

const VERBOSE = process.argv.includes("--verbose");

/**
 * Rules for pre-1.0 / Early Access mechanic leaks.
 * Skipped only when the match sits inside an explicit warning / anti-bait /
 * removed-mechanics context.
 */
const LEAK_RULES = [
  // EA currency / liquid naming
  { id: "ea-distilled", label: 'EA "Distilled " (1.0 uses "Liquid " / "Ancient Liquid ")', re: /\bDistilled\s+(?:Ire|Guilt|Greed|Paranoia|Envy|Disgust|Despair|Fear|Suffering|Isolation|Emotion)/g },
  { id: "ea-distilled-generic", label: 'EA "Distilled " prefix', re: /\bDistilled\s+[A-Z][a-z]+/g },
  // EA Expert base prefix
  { id: "ea-expert-base", label: 'EA "Expert " item base prefix (removed in 1.0)', re: /\bExpert\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?/g },
  // EA 132-point Atlas
  { id: "ea-132-atlas", label: "EA 132-point Atlas (1.0 is 75-pt Core Atlas)", re: /\b132[\s-]*(?:point|pt|passive)/gi },
  // Removed / legacy crafting & currency items
  { id: "removed-omen-corruption", label: "Removed Omen of Corruption", re: /\bOmen of Corruption\b/gi },
  { id: "removed-omen-recombination", label: "Removed Omen of Recombination", re: /\bOmen of Recombination\b/gi },
  { id: "removed-recombinator", label: "Removed Expedition Recombinator", re: /\bExpedition Recombinator\b/gi },
  { id: "removed-chaotic-omen", label: "Removed Omen of Chaotic Rarity/Quantity/Monsters/Effectiveness", re: /\bOmen of Chaotic (?:Rarity|Quantity|Monsters|Effectiveness)\b/gi },
  { id: "removed-orb-alteration", label: "Removed Orb of Alteration", re: /\bOrb of Alteration\b/gi },
  { id: "removed-orb-scouring", label: "Removed Orb of Scouring", re: /\bOrb of Scouring\b/gi },
  { id: "removed-crafting-bench", label: "Removed Crafting Bench", re: /\bCrafting Bench\b/gi },
  // Removed 1.0 support gems
  { id: "removed-support-cold-pen", label: "Removed support gem: Cold Penetration", re: /\bCold Penetration\b/g },
  { id: "removed-support-fire-pen", label: "Removed support gem: Fire Penetration", re: /\bFire Penetration\b/g },
  { id: "removed-support-light-pen", label: "Removed support gem: Lightning Penetration", re: /\bLightning Penetration\b/g },
  { id: "removed-support-glaciation", label: "Removed support gem: Glaciation", re: /\bGlaciation\b/g },
  { id: "removed-support-volatility", label: "Removed support gem: Volatility", re: /\bVolatility\b/g },
  { id: "removed-support-ballistics", label: "Removed support gem: Ballistics", re: /\bBallistics\b/g },
  { id: "removed-support-armour-break-i", label: "Removed support gem: Armour Break I", re: /\bArmour Break I\b(?!I)/g },
  { id: "removed-support-bleed-i", label: "Removed support gem: Bleed I", re: /\bBleed I\b(?!I)/g },
  { id: "removed-support-poison-i", label: "Removed support gem: Poison I", re: /\bPoison I\b(?!I)/g },
  { id: "removed-support-pinpoint-crit", label: "Removed support gem: Pinpoint Critical", re: /\bPinpoint Critical\b/g },
  { id: "removed-support-incision", label: "Removed support gem: Incision", re: /\bIncision\b/g },
  { id: "removed-support-rapid-attacks-iii", label: "Removed support gem: Rapid Attacks III", re: /\bRapid Attacks III\b/g },
  // Pre-1.0 nerfed/disabled mechanics
  { id: "pre10-tornado-returning", label: "Pre-1.0 Tornado Shot + Returning Projectiles combo", re: /Tornado Shot[^.\n]{0,80}Returning Projectiles|Returning Projectiles[^.\n]{0,80}Tornado Shot/gi },
  { id: "pre10-quiver-plus2", label: "Pre-1.0 Quiver +2 Projectile Skills (capped at +1 in 1.0)", re: /\+2\s+(?:to\s+)?(?:level of all\s+)?Projectile Skills/gi },
  { id: "pre10-75-block", label: "Pre-1.0 75% block cap (50% unified in 1.0)", re: /\b75%\s*(?:block(?:\s+chance)?(?:\s+cap)?|max(?:imum)?\s+block)/gi },
  { id: "pre10-32k-sorcery-ward", label: "Pre-1.0 32,000 Sorcery Ward (5,000 cap in 1.0)", re: /\b32,?000\s+Sorcery Ward|Sorcery Ward[^.\n]{0,40}32,?000/gi },
  // Old patch / league labels
  { id: "old-patch-version", label: "Old EA patch label (0.1–0.5)", re: /\b(?:patch\s+|v)?0\.[1-5](?:\.[0-9a-z]+)?\b/gi },
  { id: "old-league-dawn", label: "Old EA league label: Dawn of the Hunt", re: /\bDawn of the Hunt\b/gi },
  { id: "old-league-edict", label: "Old EA league label: The Third Edict", re: /\bThe Third Edict\b/gi },
  { id: "old-league-vaal", label: "Old EA league label: Fate of the Vaal", re: /\bFate of the Vaal\b/gi },
];

/**
 * Banned glossary phrasing (checked even inside warning blocks).
 */
const GLOSSARY_RULES = [
  { id: "glossary-the-divine", label: 'Banned phrasing: "the Divine"', re: /\bthe Divine\b/g },
  { id: "glossary-against-the-divine", label: 'Banned phrasing: "against the Divine"', re: /\bagainst the Divine\b/g },
  { id: "glossary-cap-divines", label: 'Banned phrasing: capitalized "Divines"', re: /\bDivines\b/g },
];

/**
 * Explicit warning / anti-bait / correction context matcher.
 * Applied to the enclosing line/sentence window around a leak match.
 */
const WARNING_CONTEXT_RE = new RegExp(
  [
    "\\bremoved\\b",
    "\\bdisabled\\b",
    "\\bdeprecated\\b",
    "\\breplaced\\b",
    "\\bno longer\\b",
    "\\bdo not\\b",
    "\\bdon['’]t\\b",
    "\\bavoid\\b",
    "\\banti-bait\\b",
    "\\banti-rec",
    "\\bbait\\b",
    "\\bnever\\b",
    "\\bbanned\\b",
    "\\blegacy\\b",
    "\\bearly access\\b",
    "\\bpre-1\\.0\\b",
    "\\bpre-launch\\b",
    "\\bused to\\b",
    "\\bformerly\\b",
    "\\bpreviously\\b",
    "\\binstead of\\b",
    "\\brenamed\\b",
    "\\bcapped\\b",
    "\\bnerfed\\b",
    "\\bdown from\\b",
    "\\bobsolete\\b",
    "\\bunobtainable\\b",
    "\\bdead\\b",
    "\\bgone\\b",
    "\\bwarning\\b",
    "\\btrap\\b",
    "\\bdoesn['’]t work\\b",
    "\\bdoes not work\\b",
    "\\bcannot\\b",
    "\\bcan['’]t\\b",
    "\\binvalid\\b",
    "\\bnot in 1\\.0\\b",
    "\\bdeleted\\b",
    "\\bwas renamed\\b",
    "\\bpatch 1\\.0\\b",
    "\\b1\\.0\\.0[a-z]?\\b",
    "\\bzero removed\\b",
    "\\bmyth\\b",
    "\\bstop building\\b",
    "\\bno\\s+(?:Orb of|Crafting Bench|Omen of|Expedition Recombinator|Distilled|0\\.[1-5])",
    "\\bNOT\\s+[A-Z]",
    "⚠",
  ].join("|"),
  "i",
);

/** Class names that explicitly mark a warning/anti-bait/do-not-use block. */
const WARNING_BLOCK_CLASS_RE = /(?:warn|warning|danger|alert|anti[-_]?bait|do[-_]?not|deprecated|removed|callout[-_]?warn|trap|myth)/i;

/** Inner heading/lead text that marks an unmarked callout block as a warning/removed list. */
const WARNING_BLOCK_CONTENT_RE = /^\s*(?:<(?:strong|b|h[1-6]|div|span)[^>]*>\s*)*(?:Removed\s*\/\s*Illegal|Removed\s+Supports|DO NOT SOCKET|NEVER Socket|Anti-Hallucination|Anti-Bait|Trap\s+\d)/i;

function findIndexHtmlFiles(dir) {
  const results = [];
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...findIndexHtmlFiles(full));
    } else if (entry === "index.html") {
      results.push(full);
    }
  }
  return results;
}

function decodeHtmlEntities(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function stripTagsToText(html) {
  return decodeHtmlEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  ).replace(/[ \t]+/g, " ");
}

/**
 * Returns character ranges in the original HTML that are inside a block marked
 * with an explicit warning/anti-bait class or data-freshness-allow attribute.
 */
function buildWarningHtmlMask(html) {
  const ranges = [];
  const openTagRe = /<(div|aside|section|blockquote|p|li|tr|article)\b([^>]*)>/gi;
  let m;
  while ((m = openTagRe.exec(html)) !== null) {
    const tag = m[1].toLowerCase();
    const attrs = m[2];
    const clsMatch = attrs.match(/\bclass\s*=\s*(["'])(.*?)\1/i);
    const cls = clsMatch ? clsMatch[2] : "";
    const isAllowed =
      /data-freshness-allow\b/i.test(attrs) ||
      WARNING_BLOCK_CLASS_RE.test(cls);
    const isCalloutCandidate = !isAllowed && /\bcallout\b/i.test(cls);
    if (!isAllowed && !isCalloutCandidate) continue;

    // Find matching closing tag using nesting depth
    const start = m.index;
    const tagRe = new RegExp(`<(\\/?)${tag}\\b[^>]*>`, "gi");
    tagRe.lastIndex = openTagRe.lastIndex;
    let depth = 1;
    let t;
    while ((t = tagRe.exec(html)) !== null) {
      if (t[1] === "/") {
        depth -= 1;
        if (depth === 0) {
          if (isAllowed) {
            ranges.push([start, tagRe.lastIndex]);
          } else {
            const inner = html.slice(openTagRe.lastIndex, t.index);
            if (WARNING_BLOCK_CONTENT_RE.test(inner)) {
              ranges.push([start, tagRe.lastIndex]);
            }
          }
          break;
        }
      } else if (!t[0].endsWith("/>")) {
        depth += 1;
      }
    }
  }
  return ranges;
}

function isInsideRanges(idx, ranges) {
  for (const [s, e] of ranges) {
    if (idx >= s && idx < e) return true;
  }
  return false;
}

function checkInlineScripts(html) {
  const errors = [];
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  let scriptIndex = 0;
  while ((m = scriptRe.exec(html)) !== null) {
    scriptIndex += 1;
    const attrs = m[1] ?? "";
    const code = m[2] ?? "";
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const typeMatch = attrs.match(/\btype\s*=\s*(["'])(.*?)\1/i);
    const type = typeMatch ? typeMatch[2].trim().toLowerCase() : "";
    if (type && type !== "text/javascript" && type !== "application/javascript" && type !== "module") {
      // Skip JSON-LD, templates, etc.
      continue;
    }
    if (!code.trim()) continue;
    if (type === "module") {
      // Module scripts may contain import/export which new Function rejects.
      // Validate by skipping top-level import/export syntax errors only when harmless,
      // or checking non-module syntax after neutralizing import/export statements.
      const sanitized = code
        .replace(/^\s*import\s+[\s\S]*?from\s+["'][^"']+["'];?/gm, "")
        .replace(/^\s*import\s+["'][^"']+["'];?/gm, "")
        .replace(/^\s*export\s+default\s+/gm, "const __exp_default = ")
        .replace(/^\s*export\s+(?=(?:const|let|var|function|class|async\s+function)\b)/gm, "");
      try {
        // eslint-disable-next-line no-new-func
        new Function(sanitized);
      } catch (err) {
        const lineNum = html.slice(0, m.index).split("\n").length;
        errors.push(`inline <script type="module"> #${scriptIndex} (line ~${lineNum}): ${err.message}`);
      }
      continue;
    }
    try {
      // eslint-disable-next-line no-new-func
      new Function(code);
    } catch (err) {
      const lineNum = html.slice(0, m.index).split("\n").length;
      errors.push(`inline <script> #${scriptIndex} (line ~${lineNum}): ${err.message}`);
    }
  }
  return errors;
}

function getLineNumber(text, idx) {
  let line = 1;
  for (let i = 0; i < idx; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function extractContextSnippet(text, idx, len) {
  // Expand to enclosing sentence/line boundary up to +/- 140 chars
  const lineStart = text.lastIndexOf("\n", idx) + 1;
  const lineEndRaw = text.indexOf("\n", idx + len);
  const lineEnd = lineEndRaw === -1 ? text.length : lineEndRaw;
  const start = Math.max(lineStart, idx - 120);
  const end = Math.min(lineEnd, idx + len + 120);
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}

function auditFile(filePath) {
  const rel = relative(ROOT, filePath).replace(/\\/g, "/");
  const html = readFileSync(filePath, "utf8");
  const issues = [];
  const suppressed = [];

  // 1. Structural markers
  if (!html.includes("data-pagefind-body")) {
    issues.push({ kind: "structure", id: "missing-pagefind", line: 1, match: "data-pagefind-body", detail: "Missing data-pagefind-body attribute" });
  }
  const hasTopbarOrDock =
    html.includes("exile-global-topbar") ||
    /\bNavDock\b/.test(html) ||
    /nav-dock/i.test(html);
  if (!hasTopbarOrDock) {
    issues.push({ kind: "structure", id: "missing-nav", line: 1, match: "#exile-global-topbar / NavDock", detail: "Missing #exile-global-topbar or NavDock" });
  }

  // 2. Inline <script> syntax check
  for (const err of checkInlineScripts(html)) {
    issues.push({ kind: "script", id: "script-syntax", line: 1, match: err, detail: err });
  }

  // 3. Prepare non-script/non-style HTML view preserving line count & offsets
  const cleanHtml = html
    .replace(/<!--[\s\S]*?-->/g, (s) => s.replace(/[^\n]/g, " "))
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (s) => s.replace(/[^\n]/g, " "))
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, (s) => s.replace(/[^\n]/g, " "))
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, (s) => s.replace(/[^\n]/g, " "));

  // Replace tags with spaces of equal length (preserving newlines) so indices stay aligned
  const textAligned = decodeHtmlEntities(
    cleanHtml.replace(/<[^>]+>/g, (tag) => tag.replace(/[^\n]/g, " ")),
  );
  // Note: entity decoding can shift indices slightly relative to cleanHtml, so build warning mask on raw html
  const rawWarningRanges = buildWarningHtmlMask(html);

  // Also scan raw tag-stripped per-line for warning context
  const cleanLines = cleanHtml.split("\n");

  // 4. Leak rules (respect warning/anti-bait blocks)
  for (const rule of LEAK_RULES) {
    const re = new RegExp(rule.re.source, rule.re.flags);
    let m;
    while ((m = re.exec(cleanHtml)) !== null) {
      // Ignore matches inside HTML tags/attributes (except alt/title/content)
      const beforeTagOpen = cleanHtml.lastIndexOf("<", m.index);
      const beforeTagClose = cleanHtml.lastIndexOf(">", m.index);
      if (beforeTagOpen > beforeTagClose) {
        // Inside a tag opening — skip CSS classes, URLs, data attributes unless meta description/title
        const tagEnd = cleanHtml.indexOf(">", m.index);
        const tagStr = cleanHtml.slice(beforeTagOpen, tagEnd === -1 ? m.index + 80 : tagEnd + 1);
        const isMetaDesc = /^<meta\b/i.test(tagStr) && /\bcontent\s*=/i.test(tagStr);
        if (!isMetaDesc) continue;
      }

      const line = getLineNumber(cleanHtml, m.index);
      const lineText = stripTagsToText(cleanLines[line - 1] ?? "");
      const inWarningBlock = isInsideRanges(m.index, rawWarningRanges);
      const snippet = extractContextSnippet(textAligned, Math.min(m.index, textAligned.length), m[0].length);
      const hasLineWarning = WARNING_CONTEXT_RE.test(lineText);

      // Avoid matching "0.1" / "0.2" inside decimal prices/percentages/ratios like "10.2%", "0.5/10", "Transmute 0.2 + Aug 0.2 = 0.4 ex"
      if (rule.id === "old-patch-version") {
        const beforeChar = cleanHtml[m.index - 1] ?? "";
        const afterChar = cleanHtml[m.index + m[0].length] ?? "";
        const afterSlice = cleanHtml.slice(m.index + m[0].length, m.index + m[0].length + 6);
        const beforeSlice = cleanHtml.slice(Math.max(0, m.index - 32), m.index);
        if (/\d|\./.test(beforeChar) || afterChar === "%") continue;
        if (beforeChar === "(" || afterChar === ")" || beforeChar === "–" || afterChar === "–" || beforeChar === "-" || afterChar === "-") continue;
        if (/^\/\d/.test(afterSlice) || /^\s+(?:ex\b|\+)/i.test(afterSlice)) continue;
        if (/(?:Transmute|Aug|Regal|Exalt|Alch|Orb of Transmutation|=|\+)\s+$/i.test(beforeSlice)) continue;
      }

      // Avoid duplicate match between ea-distilled and ea-distilled-generic
      if (rule.id === "ea-distilled-generic" && /\bDistilled\s+(?:Ire|Guilt|Greed|Paranoia|Envy|Disgust|Despair|Fear|Suffering|Isolation|Emotion)\b/.test(m[0])) {
        continue;
      }

      // Ignore "Expert" when it's normal English like "Expert Tip" / "Expert Guide" / "Expert Note"
      if (rule.id === "ea-expert-base" && /\bExpert\s+(?:Tip|Tips|Guide|Guides|Note|Notes|Mode|Level|Tier|Choice|Advice|Strategy|Strategies|Setup|Build|Builds|Crafting|Farming|Player|Players|Only|View|Summary|Analysis|Insight|Insights|Verdict|Pick|Picks|Takeaway|Takeaways)\b/i.test(m[0])) {
        continue;
      }

      if (inWarningBlock || hasLineWarning) {
        suppressed.push({
          kind: "leak-suppressed",
          id: rule.id,
          line,
          match: m[0],
          reason: inWarningBlock ? "warning-block" : "warning-context",
          snippet: lineText.slice(0, 180),
        });
      } else {
        issues.push({
          kind: "leak",
          id: rule.id,
          line,
          match: m[0],
          detail: rule.label,
          snippet: lineText.slice(0, 180) || snippet,
        });
      }
    }
  }

  // 5. Banned glossary phrasing (strict, even inside warning blocks)
  for (const rule of GLOSSARY_RULES) {
    const re = new RegExp(rule.re.source, rule.re.flags);
    let m;
    while ((m = re.exec(cleanHtml)) !== null) {
      const beforeTagOpen = cleanHtml.lastIndexOf("<", m.index);
      const beforeTagClose = cleanHtml.lastIndexOf(">", m.index);
      if (beforeTagOpen > beforeTagClose) {
        const tagEnd = cleanHtml.indexOf(">", m.index);
        const tagStr = cleanHtml.slice(beforeTagOpen, tagEnd === -1 ? m.index + 80 : tagEnd + 1);
        const isMetaDesc = /^<meta\b/i.test(tagStr) && /\bcontent\s*=/i.test(tagStr);
        if (!isMetaDesc) continue;
      }
      const line = getLineNumber(cleanHtml, m.index);
      const lineText = stripTagsToText(cleanLines[line - 1] ?? "");
      issues.push({
        kind: "glossary",
        id: rule.id,
        line,
        match: m[0],
        detail: rule.label,
        snippet: lineText.slice(0, 180),
      });
    }
  }

  return { file: rel, issues, suppressed };
}

function main() {
  const files = SCAN_DIRS.flatMap((d) => findIndexHtmlFiles(join(ROOT, d))).sort();
  if (files.length === 0) {
    console.error("No index.html files found under target directories.");
    process.exit(1);
  }

  let totalIssues = 0;
  let totalSuppressed = 0;
  let failedFiles = 0;

  console.log(`Auditing ${files.length} HTML pages for PoE2 1.0 / 1.0.1 patch purity...\n`);

  for (const f of files) {
    const res = auditFile(f);
    totalSuppressed += res.suppressed.length;
    if (res.issues.length > 0) {
      failedFiles += 1;
      totalIssues += res.issues.length;
      console.log(`FAIL  ${res.file} (${res.issues.length} issue${res.issues.length === 1 ? "" : "s"})`);
      for (const it of res.issues) {
        console.log(`  L${it.line} [${it.kind}:${it.id}] "${it.match}" — ${it.detail}`);
        if (it.snippet) console.log(`      context: ${it.snippet}`);
      }
    } else if (VERBOSE) {
      console.log(`PASS  ${res.file}`);
    }
    if (VERBOSE && res.suppressed.length > 0) {
      for (const s of res.suppressed) {
        console.log(`  (warn-ctx L${s.line} [${s.id}] "${s.match}" via ${s.reason}): ${s.snippet}`);
      }
    }
  }

  console.log("\n--- Summary ---");
  console.log(`Pages scanned : ${files.length}`);
  console.log(`Pages passed  : ${files.length - failedFiles}`);
  console.log(`Pages failed  : ${failedFiles}`);
  console.log(`Total issues  : ${totalIssues}`);
  console.log(`Suppressed    : ${totalSuppressed} (in warning/anti-bait context; use --verbose to inspect)`);

  if (totalIssues > 0) {
    process.exit(1);
  }
}

main();
