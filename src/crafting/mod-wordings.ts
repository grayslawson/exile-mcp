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
  // Base attribute/defence mods and values rendered with roll ranges in
  // parentheses by advanced item text (e.g. "+(10-15) to Strength").
  "#% increased Energy Shield",
  "+(##)% increased Energy Shield",
  "(##)% increased Energy Shield",
  "+(#-#)% increased Energy Shield",
  "(#-#)% increased Energy Shield",
  "# to Strength",
  "+(##) to Strength",
  "(##) to Strength",
  "+(#-#) to Strength",
  "(#-#) to Strength",
  "# to Dexterity",
  "#(##) to Dexterity",
  "+(##) to Dexterity",
  "(##) to Dexterity",
  "+(#-#) to Dexterity",
  "(#-#) to Dexterity",
  "# to maximum Energy Shield",
  "+(##) to maximum Energy Shield",
  "(##) to maximum Energy Shield",
  "+(#-#) to maximum Energy Shield",
  "(#-#) to maximum Energy Shield",
  "When you kill a Rare monster, you gain its Modifiers for # seconds",
] as const;

const NUMBER_RE = /[+-]?\d+(?:\.\d+)?/g;
const EDGE_QUOTES_RE = /^[\s"'“”‘’]+|[\s"'“”‘’]+$/g;

/** Normalize a item-text line or template to a comparable lowercase wording. */
export function normalizeModWording(text: string): string {
  return text
    .replace(EDGE_QUOTES_RE, "")
    .replace(NUMBER_RE, "#")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const KNOWN_MOD_WORDING_SET = new Set(KNOWN_MOD_WORDINGS.map((w) => normalizeModWording(w)));

/** True when a cleaned mod line matches one of the known real modifier wordings. */
export function isKnownModWording(line: string): boolean {
  return KNOWN_MOD_WORDING_SET.has(normalizeModWording(line));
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
