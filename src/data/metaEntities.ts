import { resolveTreePack } from "../pob/tree.js";

/**
 * Single source of truth for PoE 2 1.0 classes, ascendancies (derived directly from
 * `data/tree-1.0.json.gz`), GGG `.build` ascendancy ID mappings, and meta/creator
 * ascendancy & skill matchers.
 */

export interface EntityMatcherSpec {
  name: string;
  patterns: readonly RegExp[];
  isBaseClass?: boolean;
}

export interface Poe2AscendancyIdEntry {
  className: string;
  ascendancy: string;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildDefaultWordPatterns(name: string): RegExp[] {
  const escaped = escapeRegExp(name).replace(/\s+/g, "\\s+");
  return [new RegExp(`\\b${escaped}\\b`, "gi")];
}

function buildClassesAndIds(): {
  classes: Readonly<Record<string, readonly string[]>>;
  idMap: Readonly<Record<string, Poe2AscendancyIdEntry>>;
} {
  const { raw } = resolveTreePack();
  const classes: Record<string, readonly string[]> = {};
  const idMap: Record<string, Poe2AscendancyIdEntry> = {};

  for (const [className, info] of Object.entries(raw.classes)) {
    const ascList = Object.freeze([...info.ascendancies]);
    classes[className] = ascList;
    ascList.forEach((ascendancy, idx) => {
      idMap[`${className}${idx + 1}`] = Object.freeze({ className, ascendancy });
    });
  }

  return {
    classes: Object.freeze(classes),
    idMap: Object.freeze(idMap),
  };
}

const TREE_CLASS_DATA = buildClassesAndIds();

/**
 * Canonical PoE 2 1.0 base classes and their ascendancies, derived directly from
 * `data/tree-1.0.json.gz` `tree.classes`.
 */
export const POE2_CLASSES_AND_ASCENDANCIES: Readonly<Record<string, readonly string[]>> =
  TREE_CLASS_DATA.classes;

/**
 * Canonical GGG internal `.build` ascendancy IDs (`<ClassName><1-indexed-slot>`)
 * mapped to `{ className, ascendancy }`, derived directly from `tree.classes`.
 */
export const POE2_ASCENDANCY_ID_MAP: Readonly<Record<string, Poe2AscendancyIdEntry>> =
  TREE_CLASS_DATA.idMap;

/**
 * Regex overrides for ascendancies whose common creator/community spellings vary
 * (hyphens, omitted spaces, or distinctive short aliases).
 */
const ASCENDANCY_PATTERN_OVERRIDES: Readonly<Record<string, readonly RegExp[]>> = {
  "Master at Arms": [/\bmaster[-\s]+at[-\s]+arms\b/gi],
  Stormweaver: [/\bstorm\s?weaver\b/gi],
  "Disciple of Varashta": [/\bdisciple of varashta\b/gi, /\bvarashta\b/gi],
  Deadeye: [/\bdead\s?eye\b/gi],
  "Blood Mage": [/\bblood\s?mage\b/gi],
  "Smith of Kitava": [/\bsmith of kitava\b/gi, /\bkitava\b/gi],
  "Acolyte of Chayula": [/\bacolyte of chayula\b/gi, /\bchayula\b/gi],
  "Gemling Legionnaire": [/\bgemling(?: legionnaire)?\b/gi],
  Witchhunter: [/\bwitch\s?hunter\b/gi],
};

/**
 * Base classes also tracked directly by meta/creator scanners (because players and
 * creators often label builds by the new 1.0 base class before ascendancy).
 */
const META_TRACKED_BASE_CLASSES: readonly string[] = ["Shadow", "Duelist"];

function buildAscendancySpecs(): EntityMatcherSpec[] {
  const specs: EntityMatcherSpec[] = [];
  const seen = new Set<string>();

  for (const baseClass of META_TRACKED_BASE_CLASSES) {
    if (!(baseClass in POE2_CLASSES_AND_ASCENDANCIES)) continue;
    const ascNames = POE2_CLASSES_AND_ASCENDANCIES[baseClass] ?? [];
    for (const name of ascNames) {
      if (seen.has(name)) continue;
      seen.add(name);
      specs.push({
        name,
        patterns: ASCENDANCY_PATTERN_OVERRIDES[name] ?? buildDefaultWordPatterns(name),
      });
    }
    specs.push({
      name: baseClass,
      patterns: buildDefaultWordPatterns(baseClass),
      isBaseClass: true,
    });
    seen.add(baseClass);
  }

  for (const ascNames of Object.values(POE2_CLASSES_AND_ASCENDANCIES)) {
    for (const name of ascNames) {
      if (seen.has(name)) continue;
      seen.add(name);
      specs.push({
        name,
        patterns: ASCENDANCY_PATTERN_OVERRIDES[name] ?? buildDefaultWordPatterns(name),
      });
    }
  }

  return specs;
}

/**
 * Unified canonical ascendancy (plus Shadow/Duelist base class) matchers shared by
 * `src/meta/creators.ts` and `src/meta/fetchers.ts`.
 */
export const POE2_ASCENDANCY_SPECS: readonly EntityMatcherSpec[] = Object.freeze(buildAscendancySpecs());

/** Canonical ascendancy names (plus tracked base classes) derived from `POE2_ASCENDANCY_SPECS`. */
export const POE2_ASCENDANCY_NAMES: readonly string[] = Object.freeze(
  POE2_ASCENDANCY_SPECS.map((s) => s.name),
);

/**
 * Unified canonical skill matchers shared by `src/meta/creators.ts` and
 * `src/meta/fetchers.ts` (superset of both prior drifted tables).
 */
export const POE2_SKILL_SPECS: readonly EntityMatcherSpec[] = Object.freeze([
  { name: "Freezing Trap", patterns: [/\bfreez(?:ing|e)\s+traps?\b/gi] },
  { name: "Concussive Trap", patterns: [/\b(?:concussive|console)\s+traps?\b/gi] },
  { name: "Cluster Trap", patterns: [/\bcluster\s+traps?\b/gi] },
  { name: "Electrocution Trap", patterns: [/\belectrocut(?:ion|ing)\s+traps?\b/gi] },
  { name: "Shadow Traps", patterns: [/\bshadow\s+traps?\b/gi] },
  { name: "Null Trap", patterns: [/\bnull\s+traps?\b/gi] },
  { name: "Blade of Night", patterns: [/\bblade of night\b/gi] },
  { name: "Blade Vortex", patterns: [/\bblade\s+vortex\b/gi] },
  { name: "Ethereal Knives", patterns: [/\bethereal\s+knives\b/gi] },
  { name: "Whirling Blades", patterns: [/\bwhirling\s+blades\b/gi] },
  { name: "Eviscerate", patterns: [/\beviscerate\b/gi] },
  { name: "Engage", patterns: [/\bengage\b/gi] },
  { name: "Sandblast", patterns: [/\bsandblast\b/gi] },
  { name: "Berserk", patterns: [/\bberserk\b/gi] },
  { name: "Wind Dancer", patterns: [/\bwind\s+dancer\b/gi] },
  { name: "Herald of Blood", patterns: [/\bherald\s+of\s+blood\b/gi] },
  { name: "Scavenged Plating", patterns: [/\bscavenged\s+plating\b/gi] },
  { name: "War Banner", patterns: [/\bwar\s+banner\b/gi] },
  { name: "Cyclone", patterns: [/\bcyclone\b/gi] },
  { name: "Charged Slash", patterns: [/\bcharged\s+slash\b/gi] },
  { name: "Worldcutter", patterns: [/\bworldcutter\b/gi] },
  { name: "Arcane Parry", patterns: [/\barcane\s+parry\b/gi] },
  { name: "Perforate", patterns: [/\bperforate\b/gi] },
  { name: "Shockburst Shards", patterns: [/\bshockburst\s+shards?\b/gi] },
  { name: "Galvanic Shards", patterns: [/\bgalvanic\s+shards?\b/gi] },
  { name: "Galvanic Rounds", patterns: [/\bgalvanic\s+rounds?\b/gi] },
  { name: "Molten Forge", patterns: [/\bmolten\s+forge\b/gi] },
  { name: "Blood Rage", patterns: [/\bblood\s+rage\b/gi] },
  { name: "Soul Extraction", patterns: [/\bsoul\s+extraction\b/gi] },
  { name: "Spirits of Solerai", patterns: [/\bspirits of solerai\b/gi] },
  { name: "Spark", patterns: [/\bspark\b/gi] },
  { name: "Arc", patterns: [/\barc\b/gi] },
  { name: "Lightning Arrow", patterns: [/\blightning\s+arrows?\b/gi] },
  { name: "Ice Shot", patterns: [/\bice\s+shot\b/gi] },
  { name: "Gas Arrow", patterns: [/\bgas\s+arrows?\b/gi] },
  { name: "Explosive Shot", patterns: [/\bexplosive\s+shot\b/gi] },
  { name: "Essence Drain", patterns: [/\bessence\s+drain\b/gi] },
  { name: "Contagion", patterns: [/\bcontagion\b/gi] },
  { name: "Minion Army", patterns: [/\bminion\s+army\b/gi] },
  { name: "Skeletal Arsonist", patterns: [/\bskeletal\s+arsonist\b/gi] },
  { name: "Skeletal Sniper", patterns: [/\bskeletal\s+sniper\b/gi] },
  { name: "Raise Spectre", patterns: [/\braise\s+spect(?:re|er)s?\b/gi, /\bspect(?:re|er)s?\b/gi] },
  { name: "Minions", patterns: [/\bminion\s+(?:army|builds?)\b/gi, /\bminions?\b/gi] },
  { name: "Stampede", patterns: [/\bstampede\b/gi] },
  { name: "Earthshatter", patterns: [/\bearthshatter\b/gi] },
  { name: "Rolling Slam", patterns: [/\brolling\s+slam\b/gi] },
  { name: "Hammer of the Gods", patterns: [/\bhammer of the gods\b/gi] },
  { name: "Tempest Flurry", patterns: [/\btempest\s+flurry\b/gi] },
  { name: "Ice Strike", patterns: [/\bice\s+strike\b/gi] },
  { name: "Flicker Strike", patterns: [/\bflicker\s+strike\b/gi] },
  { name: "Lightning Spear", patterns: [/\blightning\s+spear\b/gi] },
  { name: "Viper Strike", patterns: [/\bviper\s+strike\b/gi] },
  { name: "Tornado", patterns: [/\btornado(?:es|s)?\b/gi] },
  { name: "Volcano", patterns: [/\bvolcano\b/gi] },
  { name: "Whirlwind", patterns: [/\bwhirlwind\b/gi] },
  { name: "Apocalypse", patterns: [/\bapocalypse\b/gi] },
  { name: "Frostbolt", patterns: [/\bfrostbolt\b/gi] },
  { name: "Fireball", patterns: [/\bfire\s?balls?\b/gi] },
  { name: "Comet", patterns: [/\bcomet\b/gi] },
  { name: "Ball Lightning", patterns: [/\bball\s+lightning\b/gi] },
  { name: "Poisonous Concoction", patterns: [/\bpoisonous\s+concoction\b/gi] },
  { name: "Twister", patterns: [/\btwisters?\b/gi] },
  { name: "Falling Thunder", patterns: [/\bfalling\s+thunder\b/gi] },
  { name: "Flameblast", patterns: [/\bflame\s?blast\b/gi] },
  { name: "Oil Grenade", patterns: [/\boil\s+grenades?\b/gi] },
  { name: "Frost Bomb", patterns: [/\bfrost\s+bomb\b/gi] },
  { name: "Detonate Dead", patterns: [/\bdetonate\s+dead\b/gi] },
  { name: "Shockwave Totem", patterns: [/\bshockwave\s+totems?\b/gi] },
  { name: "Shield Wall", patterns: [/\bshield\s+wall\b/gi] },
]);

/** Canonical skill names derived from `POE2_SKILL_SPECS`. */
export const POE2_SKILL_NAMES: readonly string[] = Object.freeze(
  POE2_SKILL_SPECS.map((s) => s.name),
);

/**
 * Counts total regex matches across all patterns without leaking stateful `lastIndex`.
 */
export function countEntityPatternHits(patterns: readonly RegExp[], text: string): number {
  let total = 0;
  for (const re of patterns) {
    const flags = re.flags.includes("g") ? re.flags : `${re.flags}g`;
    const fresh = new RegExp(re.source, flags);
    const matches = text.match(fresh);
    if (matches) total += matches.length;
  }
  return total;
}

/**
 * Returns the canonical names of all entity specs matching `text`.
 */
export function matchEntitySpecs(
  text: string,
  specs: readonly EntityMatcherSpec[],
): string[] {
  const found: string[] = [];
  for (const spec of specs) {
    if (countEntityPatternHits(spec.patterns, text) > 0) {
      found.push(spec.name);
    }
  }
  return found;
}
