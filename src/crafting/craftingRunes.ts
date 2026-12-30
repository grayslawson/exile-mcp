import type { ModPoolSpec, ModTierSpec } from "../types.js";
import { matchesTargetMod } from "./targetMatch.js";

/**
 * PoE 2 1.0 Runeforged influence names whose crafting pools are unlocked by socketing
 * their corresponding socket-bound rune (Craft of Exile influence IDs 1002..1007).
 */
export const RUNE_INFLUENCE_NAMES = [
  "Chronomancy",
  "Soul",
  "Berserking",
  "Marksman",
  "Decay",
  "Destruction",
] as const;

export type RuneInfluenceName = (typeof RUNE_INFLUENCE_NAMES)[number];

export type RuneSlotGroup = "boots" | "body armour" | "helmet" | "gloves" | "weapon" | "caster" | "armour";

export type AldurElement = "fire" | "cold" | "lightning" | "chaos";

export interface RuneInfluenceSpec {
  runeName: string;
  influence: RuneInfluenceName;
  modText: string;
  slotGroups: readonly RuneSlotGroup[];
  itemClassRe: RegExp;
  socketBound: true;
  limit: 1;
  fallbackPriceEx: number;
}

export interface AldurTransformSpec {
  runeName: string;
  targetElement: AldurElement;
  sourceElements: readonly Exclude<AldurElement, "chaos">[];
  modText: string;
  slotGroups: readonly ("weapon" | "caster")[];
  itemClassRe: RegExp;
  socketBound: true;
  fallbackPriceEx: number;
}

export interface StructuralCraftingRuneSpec {
  runeName: string;
  modText: string;
  slotGroups: readonly RuneSlotGroup[];
  itemClassRe: RegExp;
  socketBound: boolean;
  limit: 1 | null;
  fallbackPriceEx: number;
}

export interface ActivatedModTierSpec extends ModTierSpec {
  sourceInfluence?: string;
}

export interface ActivatedModPoolSpec extends ModPoolSpec {
  tiers: ActivatedModTierSpec[];
}

export interface DetectedCraftingRunes {
  influences: RuneInfluenceName[];
  influenceRunes: RuneInfluenceSpec[];
  aldurRunes: AldurTransformSpec[];
  structuralRunes: StructuralCraftingRuneSpec[];
  serleTriumph: boolean;
  astridCreativity: boolean;
  cadiganEpiphany: boolean;
  masterworkRune: boolean;
  aldursLegacy: boolean;
  matchedRuneNames: string[];
}

export interface RequiredRuneInfluenceAnalysis {
  requiredInfluences: RuneInfluenceName[];
  requiredRunes: RuneInfluenceSpec[];
  targetToInfluence: Record<string, RuneInfluenceName>;
  candidateInfluencesByTarget: Record<string, RuneInfluenceName[]>;
  baseTargets: string[];
  unmatchedTargets: string[];
  conflicts: string[];
  notes: string[];
}

const BOOTS_CLASS_RE = /\bboots?\b/i;
const BODY_ARMOUR_CLASS_RE = /\b(?:body\s*armours?|grasping\s*mail)\b/i;
const HELMET_CLASS_RE = /\bhelmets?\b/i;
const GLOVES_CLASS_RE = /\bgloves?\b/i;
const WEAPON_OR_CASTER_CLASS_RE =
  /\b(?:bows?|claws?|crossbows?|daggers?|flails?|one\s+hand\s+(?:axes?|maces?|swords?)|two\s+hand\s+(?:axes?|maces?|swords?)|quarterstaves?|quarterstaff|sceptres?|spears?|staves?|staff|talismans?|traps?|trarthan\s+cannons?|wands?)\b/i;
const ARMOUR_OR_WEAPON_OR_CASTER_CLASS_RE =
  /\b(?:boots?|body\s*armours?|grasping\s*mail|helmets?|gloves?|shields?|tower\s*shields?|crest\s*shields?|targes?|bucklers?|foci|focus|bows?|claws?|crossbows?|daggers?|flails?|one\s+hand\s+(?:axes?|maces?|swords?)|two\s+hand\s+(?:axes?|maces?|swords?)|quarterstaves?|quarterstaff|sceptres?|spears?|staves?|staff|talismans?|traps?|trarthan\s+cannons?|wands?)\b/i;

const EXCLUDED_WEAPON_OFFHAND_RE =
  /\b(?:shields?|tower\s*shields?|crest\s*shields?|targes?|bucklers?|quivers?|foci|focus|rings?|amulets?|belts?|jewels?|boots?|helmets?|gloves?|body\s*armours?|grasping\s*mail)\b/i;

/**
 * All 6 verified Runeforged influence runes in PoE 2 1.0 (every name exists in both
 * `data/live-catalog-1.0.json` and `data/runes-1.0.json`).
 */
export const RUNE_INFLUENCE_SPECS: readonly RuneInfluenceSpec[] = [
  {
    runeName: "Uhtred's Sidereus",
    influence: "Chronomancy",
    modText: "Can roll Chronomancy modifiers",
    slotGroups: ["boots"],
    itemClassRe: BOOTS_CLASS_RE,
    socketBound: true,
    limit: 1,
    fallbackPriceEx: 120,
  },
  {
    runeName: "Medved's Tending",
    influence: "Soul",
    modText: "Can roll Soul modifiers",
    slotGroups: ["body armour"],
    itemClassRe: BODY_ARMOUR_CLASS_RE,
    socketBound: true,
    limit: 1,
    fallbackPriceEx: 120,
  },
  {
    runeName: "Vorana's Carnage",
    influence: "Berserking",
    modText: "Can roll Berserking modifiers",
    slotGroups: ["helmet"],
    itemClassRe: HELMET_CLASS_RE,
    socketBound: true,
    limit: 1,
    fallbackPriceEx: 120,
  },
  {
    runeName: "Kolr's Hunt",
    influence: "Marksman",
    modText: "Can roll Marksman modifiers",
    slotGroups: ["gloves"],
    itemClassRe: GLOVES_CLASS_RE,
    socketBound: true,
    limit: 1,
    fallbackPriceEx: 120,
  },
  {
    runeName: "Katla's Gloom",
    influence: "Decay",
    modText: "Can roll Decay modifiers",
    slotGroups: ["gloves"],
    itemClassRe: GLOVES_CLASS_RE,
    socketBound: true,
    limit: 1,
    fallbackPriceEx: 120,
  },
  {
    runeName: "Thrud's Might",
    influence: "Destruction",
    modText: "Can roll Destruction modifiers",
    slotGroups: ["weapon", "caster"],
    itemClassRe: WEAPON_OR_CASTER_CLASS_RE,
    socketBound: true,
    limit: 1,
    fallbackPriceEx: 150,
  },
];

/**
 * All 4 Aldur element-transform runes in PoE 2 1.0 (socket-bound, weapons & caster weapons).
 */
export const ALDUR_TRANSFORM_RUNES: readonly AldurTransformSpec[] = [
  {
    runeName: "Passion of Aldur",
    targetElement: "fire",
    sourceElements: ["cold", "lightning"],
    modText: "Transforms all Cold and Lightning modifiers on the item into equivalent Fire modifiers",
    slotGroups: ["weapon", "caster"],
    itemClassRe: WEAPON_OR_CASTER_CLASS_RE,
    socketBound: true,
    fallbackPriceEx: 200,
  },
  {
    runeName: "Breath of Aldur",
    targetElement: "cold",
    sourceElements: ["fire", "lightning"],
    modText: "When socketed, transforms all Fire and Lightning modifiers to equivalent Cold modifiers",
    slotGroups: ["weapon", "caster"],
    itemClassRe: WEAPON_OR_CASTER_CLASS_RE,
    socketBound: true,
    fallbackPriceEx: 200,
  },
  {
    runeName: "Ire of Aldur",
    targetElement: "lightning",
    sourceElements: ["fire", "cold"],
    modText: "Transforms all Fire and Cold modifiers on the item into equivalent Lightning modifiers",
    slotGroups: ["weapon", "caster"],
    itemClassRe: WEAPON_OR_CASTER_CLASS_RE,
    socketBound: true,
    fallbackPriceEx: 200,
  },
  {
    runeName: "Betrayal of Aldur",
    targetElement: "chaos",
    sourceElements: ["fire", "cold", "lightning"],
    modText: "Transforms all Fire, Cold and Lightning modifiers on the item into equivalent Chaos modifiers",
    slotGroups: ["weapon", "caster"],
    itemClassRe: WEAPON_OR_CASTER_CLASS_RE,
    socketBound: true,
    fallbackPriceEx: 250,
  },
];

/**
 * Structural crafting-modifying runes in PoE 2 1.0 (non-influence pool modifiers, socket/cap changers,
 * rune upgraders, and unique-to-rune converters).
 */
export const STRUCTURAL_CRAFTING_RUNES: readonly StructuralCraftingRuneSpec[] = [
  {
    runeName: "Serle's Triumph",
    modText: "+1 Suffix Modifier allowed",
    slotGroups: ["weapon", "armour", "caster"],
    itemClassRe: ARMOUR_OR_WEAPON_OR_CASTER_CLASS_RE,
    socketBound: true,
    limit: 1,
    fallbackPriceEx: 300,
  },
  {
    runeName: "Astrid's Creativity",
    modText: "Can have 1 additional Crafted Modifier",
    slotGroups: ["weapon", "armour", "caster"],
    itemClassRe: ARMOUR_OR_WEAPON_OR_CASTER_CLASS_RE,
    socketBound: true,
    limit: 1,
    fallbackPriceEx: 300,
  },
  {
    runeName: "Cadigan's Epiphany",
    modText: "Destroys all Augment Sockets on the item to create a Jewel Socket",
    slotGroups: ["gloves"],
    itemClassRe: GLOVES_CLASS_RE,
    socketBound: true,
    limit: 1,
    fallbackPriceEx: 200,
  },
  {
    runeName: "Masterwork Rune",
    modText: "Upgrades a socketed Rune",
    slotGroups: ["weapon", "armour", "caster"],
    itemClassRe: ARMOUR_OR_WEAPON_OR_CASTER_CLASS_RE,
    socketBound: false,
    limit: null,
    fallbackPriceEx: 100,
  },
  {
    runeName: "Aldur's Legacy",
    modText:
      "When socketed into a Unique Kalguuran or Ezomyte item, destroys the item to create a Rune imbued with that item's power",
    slotGroups: ["weapon", "armour", "caster"],
    itemClassRe: ARMOUR_OR_WEAPON_OR_CASTER_CLASS_RE,
    socketBound: false,
    limit: null,
    fallbackPriceEx: 250,
  },
];

const RUNE_INFLUENCE_SET = new Set<string>(RUNE_INFLUENCE_NAMES);
const RUNE_INFLUENCE_BY_LOWER = new Map<string, RuneInfluenceSpec>(
  RUNE_INFLUENCE_SPECS.map((s) => [s.influence.toLowerCase(), s]),
);

const ELEMENT_WORD_RE = /\b(fire|cold|lightning|chaos)\b/gi;
const CAN_ROLL_INFLUENCE_RE = /\bcan\s+roll\s+(chronomancy|soul|berserking|marksman|decay|destruction)\s+modifiers?\b/i;

function normalizeApostrophes(raw: string): string {
  return raw.replace(/[’`]/g, "'");
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isWeaponOrCasterClass(itemClass: string): boolean {
  const cls = itemClass.trim();
  if (!cls || EXCLUDED_WEAPON_OFFHAND_RE.test(cls)) return false;
  return WEAPON_OR_CASTER_CLASS_RE.test(cls);
}

function preserveCase(template: string, replacementLower: string): string {
  if (template === template.toUpperCase()) return replacementLower.toUpperCase();
  if (template[0] === template[0]!.toUpperCase()) {
    return replacementLower[0]!.toUpperCase() + replacementLower.slice(1);
  }
  return replacementLower;
}

export function isRuneInfluence(influence: string | undefined): influence is RuneInfluenceName {
  return typeof influence === "string" && RUNE_INFLUENCE_SET.has(influence);
}

export function getRuneForInfluence(influence: string): RuneInfluenceSpec | null {
  return RUNE_INFLUENCE_BY_LOWER.get(influence.trim().toLowerCase()) ?? null;
}

export function getRunesForItemClass(itemClass: string): RuneInfluenceSpec[] {
  const cls = itemClass.trim();
  if (!cls) return [];
  return RUNE_INFLUENCE_SPECS.filter((spec) => {
    if (spec.influence === "Destruction") return isWeaponOrCasterClass(cls);
    return spec.itemClassRe.test(cls);
  });
}

function lineMatchesRuneName(line: string, runeName: string): boolean {
  const re = new RegExp(`(?:^|[^a-z0-9'])${escapeRe(runeName)}(?:$|[^a-z0-9'])`, "i");
  return re.test(line);
}

export function detectCraftingRunesOnItem(lines: readonly string[]): DetectedCraftingRunes {
  const foundInfluences = new Set<RuneInfluenceName>();
  const foundAldur = new Set<string>();
  const foundStructural = new Set<string>();
  const matchedNames = new Set<string>();

  for (const raw of lines) {
    const line = normalizeApostrophes(raw).trim();
    if (!line) continue;

    // 1. Runeforged influence runes (by "Can roll <X> modifiers" stat or rune name)
    const infMatch = line.match(CAN_ROLL_INFLUENCE_RE);
    if (infMatch) {
      const spec = getRuneForInfluence(infMatch[1]!);
      if (spec) {
        foundInfluences.add(spec.influence);
        matchedNames.add(spec.runeName);
      }
    }
    for (const spec of RUNE_INFLUENCE_SPECS) {
      if (lineMatchesRuneName(line, spec.runeName)) {
        foundInfluences.add(spec.influence);
        matchedNames.add(spec.runeName);
      }
    }

    // 2. Aldur element-transform runes (by rune name or transform text)
    for (const spec of ALDUR_TRANSFORM_RUNES) {
      if (lineMatchesRuneName(line, spec.runeName) || line.toLowerCase().includes(spec.modText.toLowerCase())) {
        foundAldur.add(spec.runeName);
        matchedNames.add(spec.runeName);
      } else if (
        spec.targetElement === "fire" &&
        /transforms?\s+all\s+cold\s+and\s+lightning\s+modifiers/i.test(line)
      ) {
        foundAldur.add(spec.runeName);
        matchedNames.add(spec.runeName);
      } else if (
        spec.targetElement === "cold" &&
        /transforms?\s+all\s+fire\s+and\s+lightning\s+modifiers/i.test(line)
      ) {
        foundAldur.add(spec.runeName);
        matchedNames.add(spec.runeName);
      } else if (
        spec.targetElement === "lightning" &&
        /transforms?\s+all\s+fire\s+and\s+cold\s+modifiers/i.test(line)
      ) {
        foundAldur.add(spec.runeName);
        matchedNames.add(spec.runeName);
      } else if (
        spec.targetElement === "chaos" &&
        /transforms?\s+all\s+fire,\s*cold\s+and\s+lightning\s+modifiers/i.test(line)
      ) {
        foundAldur.add(spec.runeName);
        matchedNames.add(spec.runeName);
      }
    }

    // 3. Structural crafting runes
    for (const spec of STRUCTURAL_CRAFTING_RUNES) {
      if (lineMatchesRuneName(line, spec.runeName)) {
        foundStructural.add(spec.runeName);
        matchedNames.add(spec.runeName);
        continue;
      }
      if (spec.runeName === "Serle's Triumph" && /\+1\s+suffix\s+modifier\s+allowed/i.test(line)) {
        foundStructural.add(spec.runeName);
        matchedNames.add(spec.runeName);
      } else if (
        spec.runeName === "Astrid's Creativity" &&
        /can\s+have\s+1\s+additional\s+crafted\s+modifier/i.test(line)
      ) {
        foundStructural.add(spec.runeName);
        matchedNames.add(spec.runeName);
      } else if (
        spec.runeName === "Cadigan's Epiphany" &&
        /destroys?\s+all\s+augment\s+sockets.*jewel\s+socket/i.test(line)
      ) {
        foundStructural.add(spec.runeName);
        matchedNames.add(spec.runeName);
      } else if (spec.runeName === "Masterwork Rune" && /\bupgrades?\s+a\s+socketed\s+rune\b/i.test(line)) {
        foundStructural.add(spec.runeName);
        matchedNames.add(spec.runeName);
      } else if (
        spec.runeName === "Aldur's Legacy" &&
        /destroys?\s+the\s+item\s+to\s+create\s+a\s+rune\s+imbued/i.test(line)
      ) {
        foundStructural.add(spec.runeName);
        matchedNames.add(spec.runeName);
      }
    }
  }

  const influences = RUNE_INFLUENCE_NAMES.filter((name) => foundInfluences.has(name));
  const influenceRunes = RUNE_INFLUENCE_SPECS.filter((s) => foundInfluences.has(s.influence));
  const aldurRunes = ALDUR_TRANSFORM_RUNES.filter((s) => foundAldur.has(s.runeName));
  const structuralRunes = STRUCTURAL_CRAFTING_RUNES.filter((s) => foundStructural.has(s.runeName));

  return {
    influences,
    influenceRunes,
    aldurRunes,
    structuralRunes,
    serleTriumph: foundStructural.has("Serle's Triumph"),
    astridCreativity: foundStructural.has("Astrid's Creativity"),
    cadiganEpiphany: foundStructural.has("Cadigan's Epiphany"),
    masterworkRune: foundStructural.has("Masterwork Rune"),
    aldursLegacy: foundStructural.has("Aldur's Legacy"),
    matchedRuneNames: [...matchedNames],
  };
}

/**
 * Checks each requested target against the item pool's Base tiers vs the 6 Runeforged
 * influence pools. Targets that can only roll via a rune influence record the required
 * influence and rune, along with socket/slot conflict diagnostics.
 */
export function inferRequiredRuneInfluencesForTargets(
  pool: ModPoolSpec,
  targets: readonly string[],
  ilvl: number,
): RequiredRuneInfluenceAnalysis {
  const requiredSet = new Set<RuneInfluenceName>();
  const targetToInfluence: Record<string, RuneInfluenceName> = {};
  const candidateInfluencesByTarget: Record<string, RuneInfluenceName[]> = {};
  const baseTargets: string[] = [];
  const unmatchedTargets: string[] = [];
  const conflicts: string[] = [];
  const notes: string[] = [];

  for (const rawTarget of targets) {
    const target = rawTarget.trim();
    if (!target) continue;

    const baseMatch = pool.tiers.some(
      (t) => (!t.influence || t.influence === "Base") && t.weight > 0 && t.ilvl <= ilvl && matchesTargetMod(t, target),
    );
    if (baseMatch) {
      baseTargets.push(target);
      continue;
    }

    const candidates: Array<{ influence: RuneInfluenceName; totalWeight: number; minIlvl: number }> = [];
    const ilvlBlocked: Array<{ influence: RuneInfluenceName; minIlvl: number }> = [];

    for (const inf of RUNE_INFLUENCE_NAMES) {
      const matchingAllIlvl = pool.tiers.filter(
        (t) => t.influence === inf && t.weight > 0 && matchesTargetMod(t, target),
      );
      if (matchingAllIlvl.length === 0) continue;

      const eligible = matchingAllIlvl.filter((t) => t.ilvl <= ilvl);
      if (eligible.length > 0) {
        candidates.push({
          influence: inf,
          totalWeight: eligible.reduce((s, t) => s + t.weight, 0),
          minIlvl: Math.min(...eligible.map((t) => t.ilvl)),
        });
      } else {
        ilvlBlocked.push({
          influence: inf,
          minIlvl: Math.min(...matchingAllIlvl.map((t) => t.ilvl)),
        });
      }
    }

    if (candidates.length === 0) {
      unmatchedTargets.push(target);
      if (ilvlBlocked.length > 0) {
        const desc = ilvlBlocked
          .map((b) => `${b.influence} (${getRuneForInfluence(b.influence)?.runeName}, ilvl ${b.minIlvl}+)`)
          .join(", ");
        notes.push(`"${target}" exists in Runeforged influence pool(s) above ilvl ${ilvl}: ${desc}.`);
      }
      continue;
    }

    candidates.sort((a, b) => b.totalWeight - a.totalWeight);
    const chosen = candidates[0]!.influence;
    targetToInfluence[target] = chosen;
    candidateInfluencesByTarget[target] = candidates.map((c) => c.influence);
    requiredSet.add(chosen);

    const rune = getRuneForInfluence(chosen)!;
    if (candidates.length > 1) {
      const altList = candidates.map((c) => `${c.influence} (${getRuneForInfluence(c.influence)?.runeName})`).join(" or ");
      notes.push(`"${target}" can roll under multiple Runeforged influences (${altList}); selected ${chosen}.`);
    } else {
      notes.push(`"${target}" requires ${chosen} influence via ${rune.runeName} (socket-bound, limit 1).`);
    }
  }

  const requiredInfluences = RUNE_INFLUENCE_NAMES.filter((name) => requiredSet.has(name));
  const requiredRunes = RUNE_INFLUENCE_SPECS.filter((s) => requiredSet.has(s.influence));

  for (const spec of requiredRunes) {
    const slotOk = spec.influence === "Destruction" ? isWeaponOrCasterClass(pool.itemClass) : spec.itemClassRe.test(pool.itemClass);
    if (!slotOk) {
      conflicts.push(
        `${spec.runeName} (${spec.influence}) is not compatible with item class "${pool.itemClass}" (requires ${spec.slotGroups.join(" / ")}).`,
      );
    }
  }

  if (requiredInfluences.length > 1) {
    const pairDesc = requiredRunes.map((r) => `${r.runeName} (${r.influence})`).join(", ");
    conflicts.push(
      `Multiple Runeforged influences required (${pairDesc}): each rune is socket-bound (limit 1) and conflicts on a 1-socket item.`,
    );
  }

  return {
    requiredInfluences,
    requiredRunes,
    targetToInfluence,
    candidateInfluencesByTarget,
    baseTargets,
    unmatchedTargets,
    conflicts,
    notes,
  };
}

/**
 * Returns a pool view where tiers belonging to `activeInfluences` are promoted to active
 * rollable tiers (`influence: "Base"`, original influence retained on `sourceInfluence`),
 * while inactive Runeforged influence tiers are excluded so every downstream solver computes
 * exact weighted probabilities across Base + active Runeforged influences only.
 */
export function activatePoolInfluences(
  pool: ModPoolSpec,
  activeInfluences: readonly string[],
): ActivatedModPoolSpec {
  const activeLower = new Set(activeInfluences.map((inf) => inf.trim().toLowerCase()).filter(Boolean));
  const tiers: ActivatedModTierSpec[] = [];

  for (const tier of pool.tiers) {
    const origInfluence = tier.influence;
    if (!origInfluence || origInfluence === "Base") {
      tiers.push(tier);
      continue;
    }
    if (isRuneInfluence(origInfluence)) {
      if (activeLower.has(origInfluence.toLowerCase())) {
        tiers.push({
          ...tier,
          influence: "Base",
          sourceInfluence: origInfluence,
        });
      }
      continue;
    }
    // Preserve non-Runeforged pools (e.g. Desecrated, Bloodforged) as-is.
    tiers.push(tier);
  }

  return {
    ...pool,
    tiers,
  };
}

/**
 * Returns the Aldur element-transform rune that can convert other elemental modifiers into
 * the element requested by `targetText` on a weapon or caster weapon base, or `null` when
 * the slot is ineligible or the target does not specify a single Fire/Cold/Lightning/Chaos element.
 */
export function findAldurTransformForTarget(itemClass: string, targetText: string): AldurTransformSpec | null {
  if (!isWeaponOrCasterClass(itemClass)) return null;
  const trimmed = targetText.trim();
  if (!trimmed) return null;

  const foundElements = new Set<AldurElement>();
  for (const match of trimmed.matchAll(ELEMENT_WORD_RE)) {
    foundElements.add(match[1]!.toLowerCase() as AldurElement);
  }
  if (foundElements.size !== 1) return null;

  const targetElement = [...foundElements][0]!;
  return ALDUR_TRANSFORM_RUNES.find((spec) => spec.targetElement === targetElement) ?? null;
}

/**
 * Expands a target query into the equivalent source-element queries that an Aldur rune
 * transforms into `targetText` (e.g. Fire target + Passion of Aldur -> [Cold query, Lightning query]).
 */
export function getAldurEquivalentTargetQueries(targetText: string, aldur: AldurTransformSpec): string[] {
  const re = new RegExp(`\\b${escapeRe(aldur.targetElement)}\\b`, "gi");
  if (!re.test(targetText)) return [];
  return aldur.sourceElements.map((srcElem) =>
    targetText.replace(new RegExp(`\\b${escapeRe(aldur.targetElement)}\\b`, "gi"), (m) => preserveCase(m, srcElem)),
  );
}
