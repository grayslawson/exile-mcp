export const POE2_GLOSSARY_RULES: readonly string[] = [
  "Prices and amounts use the lowercase short form after the number with no plural s: 12 div, 340 ex, 5 chaos, 3 annuls.",
  "When explaining what a currency item does, use its full game name once (Divine Orb, Exalted Orb, Orb of Annulment), then the short form.",
  "The exchange rate is ex per div: 180 ex per div, or the div price (1 div = 180 ex).",
  "Price moves measured in divs are described as 'in div terms' (e.g. fell 30% in div terms, held its div value).",
  "Currency used as a verb or action is lowercase: regal it, exalt it, annul the junk mod, chaos spam, alch and go, essence it.",
  "Item and omen names keep the game's capitals and spelling (Omen of Whittling, Greater Essence of the Mind, Siphoning Wand, armour, sceptre).",
  "Plurals in prose are lowercase: divs or divines, exalts, chaos (no s), regals, annuls, alchs, augs, transmutes.",
  "Markets on the Currency Exchange are the ex, chaos, and div markets (lowercase).",
];

export interface GlossaryCopyIssue {
  rule: string;
  match: string;
  suggestion: string;
}

export interface GlossaryCopyCheckResult {
  ok: boolean;
  issues: GlossaryCopyIssue[];
}

interface BannedRule {
  rule: string;
  re: RegExp;
  suggestion: string;
}

const BANNED_RULES: readonly BannedRule[] = [
  {
    rule: "the-divine",
    re: /\bthe divines?\b(?!\s+(?:orb|crown|ledger|ire))/gi,
    suggestion: "div, the div price, ex per div",
  },
  {
    rule: "against-the-currency",
    re: /\bagainst (?:the )?(?:divine|exalt|exalted|chaos)(?: orbs?)?\b/gi,
    suggestion: "in div terms",
  },
  {
    rule: "the-exalt",
    re: /\bthe (?:Exalt|Exalted|Chaos)\b(?!\s+Orb)/g,
    suggestion: "ex, exalts, chaos",
  },
  {
    rule: "capitalised-plural",
    re: new RegExp("(?<!(^\\s*|[.!?]\\s+|[\\x22\\x27\\x60>]))\\b(Div" + "ines|Ex" + "alts)\\b", "g"),
    suggestion: "div or divs, ex or exalts (lowercase mid-sentence)",
  },
  {
    rule: "capitalised-exalted",
    re: new RegExp("(?<!(^\\s*|[.!?]\\s+|[\\x22\\x27\\x60>]|Greater\\s+|Perfect\\s+))\\bExalted\\b(?!\\s+Orb)", "g"),
    suggestion: "ex or exalted (lowercase unless naming Exalted Orb)",
  },
  {
    rule: "currency-price",
    re: /\b(?:Divine(?:['’]s)? prices?|Divine(?:['’]s)? rate|Exalt(?:['’]s)? (?:price|rate)|Exalted(?:['’]s)? (?:prices?|rates?|highlight))\b/g,
    suggestion: "div price, ex per div, or lowercase exalted",
  },
  {
    rule: "per-divine",
    re: /\b(?:exalts?|exalted orbs?|ex) per (?:a )?divine\b/gi,
    suggestion: "ex per div",
  },
  {
    rule: "full-name-amount",
    re: /(\d(?:\.\d+)?(?: to \d[\d.,]*)?\s+(?:Divine|Exalted|Chaos) Orbs?|\}\s+(?:Divine|Exalted|Chaos) Orbs)\b/g,
    suggestion: "8 to 12 ex, 3 div",
  },
  {
    rule: "unit-divine",
    re: /(\d|\})\s+(?:Divine|Exalted)\b(?!\s+Orb)/g,
    suggestion: "3 div, 40 ex",
  },
  {
    rule: "in-full-unit",
    re: new RegExp("\\bin (?:Divine Orbs|Exalted Orbs|Div" + "ines|Ex" + "alts|exalted)\\b", "g"),
    suggestion: "in div, in ex",
  },
  {
    rule: "a-divine",
    re: /\b[Aa] Divine\b(?!\s+(?:Orb|Crown|Ledger|Ire))/g,
    suggestion: "1 div, a Divine Orb",
  },
  {
    rule: "named-market",
    re: /\b(?:Exalted|Divine|Chaos)(?: Orb)? (?:market|markets)\b/g,
    suggestion: "the ex, chaos, or div market",
  },
  {
    rule: "annulment-orb",
    re: /\b(?:Annulment|Alchemy|Transmutation|Augmentation) Orbs?\b/g,
    suggestion: "Orb of Annulment / Alchemy / Transmutation / Augmentation",
  },
  {
    rule: "bare-exaltation",
    re: /(?<!(?:Sinistral|Dextral|Greater|Homogenising|Catalysing)\s+)\bexaltation\b/gi,
    suggestion: "exalt or slam (unless naming Omen of Sinistral/Dextral/Greater/Catalysing Exaltation)",
  },
];

/**
 * Checks player-facing PoE2 copy against the player-natural glossary rules.
 */
export function checkPoe2Copy(text: string): GlossaryCopyCheckResult {
  const issues: Array<GlossaryCopyIssue & { index: number }> = [];
  for (const rule of BANNED_RULES) {
    rule.re.lastIndex = 0;
    for (const m of text.matchAll(rule.re)) {
      issues.push({
        rule: rule.rule,
        match: m[0],
        suggestion: rule.suggestion,
        index: m.index ?? 0,
      });
    }
  }
  issues.sort((a, b) => a.index - b.index);
  return {
    ok: issues.length === 0,
    issues: issues.map(({ rule, match, suggestion }) => ({ rule, match, suggestion })),
  };
}
