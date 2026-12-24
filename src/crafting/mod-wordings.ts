/**
 * Known modifiers and prose/flavour detection shared by the item parser and
 * telemetry unknown-mod extraction.
 *
 * PoE2 item tooltips put unique flavour text in its own final section after
 * the explicit modifier section. Those lines are prose, not mods, and must not
 * be counted as explicits or reported as unknown mod templates.
 */

/** Real PoE2 1.0 modifier wordings seen in telemetry that are not in the bundled pool. */
export const KNOWN_MOD_WORDINGS = [
  "#% increased Pin Buildup",
  "#% of Cold Damage Converted to Lightning Damage",
  "Deal no Elemental Damage",
  "Debuffs you inflict have #% increased Slow Magnitude",
  "Enemies Pinned by you are Pacified",
  "Trigger Eternal Screams when you Pin a target",
  "#% increased maximum Mana",
  // Base attribute/defence/resistance/rarity mods rendered with bare or
  // rolled parenthesized ranges in advanced item text (e.g. "+(10-15) to Strength",
  // "+(#-#)% to Lightning Resistance").
  "#% increased Energy Shield",
  "#% increased Rarity of Items found",
  "# to Strength",
  "# to Dexterity",
  "# to Intelligence",
  "# to all Attributes",
  "# to maximum Life",
  "# to maximum Energy Shield",
  "+#% to Lightning Resistance",
  "+#% to Fire Resistance",
  "+#% to Cold Resistance",
  "+#% to Chaos Resistance",
  "+#% to all Elemental Resistances",
  "When you kill a Rare monster, you gain its Modifiers for # seconds",
  // Essence of the Breach fractured max-quality mod and unique/1.0 mods seen in telemetry.
  "+#% to Maximum Quality",
  "#% increased Skill Speed",
  "#% reduced maximum Mana",
  "Share Charges with Allies in your Presence",
] as const;

const NUMBER_RE = /[+-]?\d+(?:\.\d+)?/g;
const EDGE_QUOTES_RE = /^[\s"'“”‘’]+|[\s"'“”‘’]+$/g;
const PAREN_RANGE_INNER = "[+-]?(?:\\d+(?:\\.\\d+)?|#)";
// Collapses advanced tooltip roll+range (e.g. `40(36-40)` -> `40`, `15(10-20)` -> `15`).
const VALUE_WITH_PAREN_RANGE_RE = new RegExp(
  `(${PAREN_RANGE_INNER})\\(\\s*${PAREN_RANGE_INNER}(?:\\s*-\\s*${PAREN_RANGE_INNER})?\\s*\\)`,
  "g",
);
// Collapses bare parenthesized roll ranges (e.g. `(10-15)`, `(#-#)`, `(##)` -> `#`).
const BARE_PAREN_RANGE_RE = new RegExp(
  `\\(\\s*(?:${PAREN_RANGE_INNER}(?:\\s*-\\s*${PAREN_RANGE_INNER})?|##)\\s*\\)`,
  "g",
);

/** Normalize an item-text line or template to a comparable lowercase wording. */
export function normalizeModWording(text: string): string {
  return text
    .replace(EDGE_QUOTES_RE, "")
    .replace(VALUE_WITH_PAREN_RANGE_RE, "$1")
    .replace(BARE_PAREN_RANGE_RE, "#")
    .replace(NUMBER_RE, "#")
    .replace(/\+(?=#)/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const KNOWN_MOD_WORDING_SET = new Set(KNOWN_MOD_WORDINGS.map((w) => normalizeModWording(w)));
// Amulet anoints and passive-allocation enchants (e.g. "Allocates Jack of all Trades",
// "Allocates Stormcharged") have no numeric roll and vary per notable.
const ALLOCATES_MOD_RE = /^allocates\s+[a-z][a-z'\-\s]{1,60}$/;

/** True when a cleaned mod line matches one of the known real modifier wordings. */
export function isKnownModWording(line: string): boolean {
  const norm = normalizeModWording(line);
  return KNOWN_MOD_WORDING_SET.has(norm) || ALLOCATES_MOD_RE.test(norm);
}

/**
 * Heuristic for prose lines (unique flavour text / lore) as opposed to stat lines.
 * Stat lines contain digits, percent signs, signed values or brackets; prose is
 * free text and usually ends in punctuation, starts lowercase, or is long enough
 * to read as a sentence. Callers should check known mod templates first so
 * number-less real mods (e.g. "Deal no Elemental Damage") are preserved.
 */
export function isFlavourProseLine(line: string): boolean {
  const clean = line.trim().replace(EDGE_QUOTES_RE, "");
  if (!clean) return false;
  if (isKnownModWording(clean)) return false;
  if (/[0-9%+#[\]{}()|<>/=~$]/.test(clean)) return false;
  if (/^Flavour Text\s*:/i.test(clean)) return true;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length < 3) return false;
  if (words.length >= 5) return true;
  return /[.!?]$/.test(clean) || /^[a-z]/.test(clean);
}
