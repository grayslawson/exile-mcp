import type { AffixSide, CraftPrices, ModTierSpec } from "../types.js";
import { ALLOY_CATALOG_1_0, findAlloyByName, type AlloySpec } from "../data/alloys-1.0.js";
import { normalizeEssenceItemClass } from "../data/essences-1.0.js";
import { matchesTargetMod } from "./targetMatch.js";

export type { AlloySpec };
export { ALLOY_CATALOG_1_0, findAlloyByName };

export const DEFAULT_ALLOY_PRICE_EX = 150;

export const MARTIAL_WEAPON_ALLOY_CLASSES: readonly string[] = [
  "One Hand Swords",
  "Two Hand Swords",
  "One Hand Axes",
  "Two Hand Axes",
  "One Hand Maces",
  "Two Hand Maces",
  "Spears",
  "Bows",
  "Quarterstaves",
  "Daggers",
  "Claws",
  "Crossbows",
  "Flails",
  "Talismans",
  "Traps",
];

export const ALL_EQUIPMENT_ALLOY_CLASSES: readonly string[] = [
  ...MARTIAL_WEAPON_ALLOY_CLASSES,
  "Wands",
  "Staves",
  "Sceptres",
  "Foci",
  "Quivers",
  "Helmets",
  "Body Armours",
  "Gloves",
  "Boots",
  "Tower Shields",
  "Crest Shields",
  "Targes",
  "Bucklers",
  "Rings",
  "Amulets",
  "Belts",
];

const JEWEL_CLASS_SET = new Set<string>([
  "Jewels",
  "Ruby",
  "Emerald",
  "Sapphire",
  "Diamond",
  "Time-Lost Ruby",
  "Time-Lost Emerald",
  "Time-Lost Sapphire",
  "Time-Lost Diamond",
]);

const MARTIAL_WEAPON_CLASS_SET = new Set<string>(MARTIAL_WEAPON_ALLOY_CLASSES);
const EQUIPMENT_CLASS_SET = new Set<string>(ALL_EQUIPMENT_ALLOY_CLASSES);

export interface AlloyVerifiedOutcome {
  itemClasses: readonly string[];
  side: AffixSide | "unknown";
  tierSpec: ModTierSpec;
  excludedQueryPattern?: RegExp;
}

export interface AlloyRuleEntry {
  alloy: AlloySpec;
  itemClasses: readonly string[];
  verifiedOutcome?: AlloyVerifiedOutcome;
  removedOutcomesPattern?: RegExp;
}

export interface MatchAlloyOptions {
  /** Number of crafted modifiers already present on the item (default 0). */
  usedCraftedMods?: number;
  /** Whether Astrid's Creativity (Socket-bound, Limited to 1) is socketed (raises cap from 1 to 2). */
  astridCreativity?: boolean;
  /** Explicit crafted modifier cap override (defaults to astridCreativity ? 2 : 1). */
  maxCraftedMods?: number;
  /** Include alloys with provisional 1.0.0 outcomes (default true). */
  allowProvisional?: boolean;
  /** Optional price overrides for ranking `matchBestAlloyForTarget`. */
  prices?: AlloyPriceInput | null;
}

export interface AlloyMatchDetail {
  alloy: AlloySpec;
  canonicalClass: string;
  matchedBy: "verified_stat" | "name_or_alias";
  verifiedForClass: boolean;
  side: AffixSide | "unknown";
  modText: string | null;
  priceEx: number;
  provisional: boolean;
  note: string;
}

export interface CraftedModCapStatus {
  usedCraftedMods: number;
  maxCraftedMods: number;
  remainingCraftedSlots: number;
  canApplyCraftedMod: boolean;
  astridCreativity: boolean;
}

export type AlloyPriceInput = Partial<CraftPrices> &
  Record<string, unknown> & {
    alloyEx?: number;
    alloy?: number;
    alloyPrices?: Record<string, number>;
  };

const TRANSCENDENT_ALLOY_TIER: ModTierSpec = {
  id: "alloy:transcendent-alloy",
  group: "alloy:transcendent-alloy",
  name: "Transcendent Alloy",
  text: "(39-47)% increased Cast Speed / Gain (11-16)% of Elemental Damage as Extra Cold Damage",
  side: "suffix",
  ilvl: 1,
  weight: 1,
  tier: 1,
  ranges: [
    { text: "#% increased Cast Speed", min: 39, max: 47 },
    { text: "Gain #% of Elemental Damage as Extra Cold Damage", min: 11, max: 16 },
  ],
};

// Celestial Alloy grants 5-8% increased Critical Hit Chance on Martial Weapons (below T1 57-66% local crit),
// so tier is set to 6 to avoid false-matching "T1 Critical Hit Chance" while matching general/numeric crit queries.
const CELESTIAL_ALLOY_TIER: ModTierSpec = {
  id: "alloy:celestial-alloy",
  group: "alloy:celestial-alloy",
  name: "Celestial Alloy",
  text: "(5-8)% increased Critical Hit Chance",
  side: "suffix",
  ilvl: 1,
  weight: 1,
  tier: 6,
  ranges: [{ text: "#% increased Critical Hit Chance", min: 5, max: 8 }],
};

const ALLOY_VERIFIED_OUTCOMES: Record<string, AlloyVerifiedOutcome> = {
  "transcendent-alloy": {
    itemClasses: ["Staves"],
    side: "suffix",
    tierSpec: TRANSCENDENT_ALLOY_TIER,
    // Exclude plain Desecrated Prefix "Gain #% of Damage as Extra Cold Damage" unless elemental or cast speed is requested.
    excludedQueryPattern: /extra\s+cold/i,
  },
  "celestial-alloy": {
    itemClasses: MARTIAL_WEAPON_ALLOY_CLASSES,
    side: "unknown",
    tierSpec: CELESTIAL_ALLOY_TIER,
  },
};

const ALLOY_REMOVED_PATTERNS: Record<string, RegExp> = {
  // 1.0.0: Celestial Alloy no longer grants Attack Speed on Martial Weapons.
  "celestial-alloy": /\battack\s+speed\b/i,
  // 1.0.0: Swift Alloy no longer grants Flasks Gain Charges per Second on Belts.
  "swift-alloy": /\bflasks?\s+gain\b.*\bcharges?\b/i,
};

export const ALLOY_RULES_1_0: readonly AlloyRuleEntry[] = ALLOY_CATALOG_1_0.map((alloy) => ({
  alloy,
  itemClasses: ALL_EQUIPMENT_ALLOY_CLASSES,
  verifiedOutcome: ALLOY_VERIFIED_OUTCOMES[alloy.id],
  removedOutcomesPattern: ALLOY_REMOVED_PATTERNS[alloy.id],
}));

const ALLOY_RULE_BY_ID = new Map<string, AlloyRuleEntry>(ALLOY_RULES_1_0.map((entry) => [entry.alloy.id, entry]));

export function isAlloyJewelClass(itemClass: string): boolean {
  const raw = itemClass.trim();
  if (!raw) return false;
  if (/\bjewels?\b/i.test(raw)) return true;
  const canonical = normalizeEssenceItemClass(raw);
  return JEWEL_CLASS_SET.has(canonical);
}

export function isAlloySupportedItemClass(itemClass: string): boolean {
  const canonical = normalizeEssenceItemClass(itemClass);
  if (!canonical || isAlloyJewelClass(canonical)) return false;
  return EQUIPMENT_CLASS_SET.has(canonical);
}

export function getCraftedModCap(options?: Pick<MatchAlloyOptions, "usedCraftedMods" | "astridCreativity" | "maxCraftedMods">): CraftedModCapStatus {
  const used = Math.max(0, Math.floor(options?.usedCraftedMods ?? 0));
  const astridCreativity = Boolean(options?.astridCreativity || (options?.maxCraftedMods != null && options.maxCraftedMods >= 2));
  const defaultCap = astridCreativity ? 2 : 1;
  const maxCraftedMods = Math.max(1, Math.floor(options?.maxCraftedMods ?? defaultCap));
  const remainingCraftedSlots = Math.max(0, maxCraftedMods - used);
  return {
    usedCraftedMods: used,
    maxCraftedMods,
    remainingCraftedSlots,
    canApplyCraftedMod: remainingCraftedSlots > 0,
    astridCreativity,
  };
}

export function getAlloyRule(alloyOrName: AlloySpec | string): AlloyRuleEntry | null {
  const spec = typeof alloyOrName === "string" ? findAlloyByName(alloyOrName) : ALLOY_CATALOG_1_0.find((a) => a.id === alloyOrName.id) ?? null;
  if (!spec) return null;
  return ALLOY_RULE_BY_ID.get(spec.id) ?? null;
}

export function getAlloysForItemClass(itemClass: string, options?: Pick<MatchAlloyOptions, "allowProvisional">): AlloySpec[] {
  if (!isAlloySupportedItemClass(itemClass)) return [];
  const allowProvisional = options?.allowProvisional !== false;
  return ALLOY_RULES_1_0.filter((entry) => allowProvisional || !entry.alloy.provisional).map((entry) => entry.alloy);
}

function matchesVerifiedOutcome(entry: AlloyRuleEntry, canonicalClass: string, target: string): boolean {
  const outcome = entry.verifiedOutcome;
  if (!outcome) return false;
  if (!outcome.itemClasses.includes(canonicalClass)) return false;

  const trimmed = target.trim();
  if (!trimmed) return false;
  if (entry.removedOutcomesPattern?.test(trimmed)) return false;

  if (entry.alloy.id === "transcendent-alloy") {
    if (/extra\s+cold/i.test(trimmed) && !/elemental/i.test(trimmed) && !/cast\s*speed/i.test(trimmed)) {
      return false;
    }
    if (/cast\s*speed/i.test(trimmed) && /extra\s*cold/i.test(trimmed)) {
      return true;
    }
  }

  if (entry.alloy.id === "celestial-alloy") {
    // Martial weapon crit chance only; exclude spell/minion/ally/crit-damage targets.
    if (/\b(?:spell|spells|minion|minions|allies|presence|damage\s+bonus|multi|multiplier)\b/i.test(trimmed)) {
      return false;
    }
    return matchesTargetMod(outcome.tierSpec, trimmed);
  }

  return matchesTargetMod(outcome.tierSpec, trimmed);
}

function matchesAlloyByName(alloy: AlloySpec, target: string): boolean {
  const direct = findAlloyByName(target);
  if (direct && direct.id === alloy.id) return true;
  return false;
}

/**
 * Resolves the price of a Verisium Remnant Alloy in ex using specific alloy keys first,
 * then generic `alloyEx` / `alloy`, falling back to `DEFAULT_ALLOY_PRICE_EX` (150 ex, matching `ssp.ts`).
 */
export function getAlloyPriceEx(alloy: AlloySpec | string, prices?: AlloyPriceInput | null): number {
  const spec = typeof alloy === "string" ? findAlloyByName(alloy) : alloy;
  const rawSlug = spec?.slug ?? (typeof alloy === "string" ? alloy.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-") : "");
  const snake = rawSlug.replace(/-/g, "_");
  const camel = rawSlug.replace(/-([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());

  const validNum = (val: unknown): number | null =>
    typeof val === "number" && Number.isFinite(val) && val >= 0 ? val : null;

  if (prices) {
    if (prices.alloyPrices && typeof prices.alloyPrices === "object") {
      for (const [k, v] of Object.entries(prices.alloyPrices)) {
        const n = validNum(v);
        if (n === null) continue;
        const found = findAlloyByName(k);
        if ((found && spec && found.id === spec.id) || k.trim().toLowerCase() === rawSlug) {
          return n;
        }
      }
    }

    const candidateKeys = [
      `${camel}Ex`,
      snake,
      rawSlug,
      spec?.name,
      ...(spec?.id === "transcendent-alloy" ? ["transcendentAlloyEx", "transcendent_alloy"] : []),
      "alloyEx",
      "alloy",
    ].filter((k): k is string => Boolean(k));

    for (const key of candidateKeys) {
      const n = validNum(prices[key]);
      if (n !== null) return n;
    }

    const targetNameLc = spec?.name.toLowerCase();
    for (const [k, v] of Object.entries(prices)) {
      const n = validNum(v);
      if (n === null) continue;
      if (targetNameLc && k.trim().toLowerCase() === targetNameLc) return n;
      const resolved = findAlloyByName(k);
      if (resolved && spec && resolved.id === spec.id) return n;
    }
  }

  return DEFAULT_ALLOY_PRICE_EX;
}

/**
 * Evaluates all 13 Verisium Remnant Alloys against `(itemClass, target)` with crafted-mod slot cap checks,
 * canonical class normalization, and `targetMatch.ts` stat matching.
 */
export function evaluateAlloysForTarget(
  itemClass: string,
  target: string,
  options?: MatchAlloyOptions,
): AlloyMatchDetail[] {
  const canonicalClass = normalizeEssenceItemClass(itemClass);
  const trimmedTarget = target.trim();
  if (!canonicalClass || !trimmedTarget) return [];
  if (!isAlloySupportedItemClass(canonicalClass)) return [];

  const cap = getCraftedModCap(options);
  if (!cap.canApplyCraftedMod) return [];

  const allowProvisional = options?.allowProvisional !== false;
  const out: AlloyMatchDetail[] = [];

  for (const entry of ALLOY_RULES_1_0) {
    const { alloy } = entry;
    if (!allowProvisional && alloy.provisional) continue;

    const byStat = matchesVerifiedOutcome(entry, canonicalClass, trimmedTarget);
    const byName = !byStat && matchesAlloyByName(alloy, trimmedTarget);
    if (!byStat && !byName) continue;

    const verifiedForClass = Boolean(entry.verifiedOutcome?.itemClasses.includes(canonicalClass));
    const side: AffixSide | "unknown" = verifiedForClass
      ? (entry.verifiedOutcome?.side ?? alloy.verifiedSide ?? "unknown")
      : "unknown";
    const modText = verifiedForClass ? (alloy.verifiedModText ?? entry.verifiedOutcome?.tierSpec.text ?? null) : null;
    const priceEx = getAlloyPriceEx(alloy, options?.prices);

    out.push({
      alloy,
      canonicalClass,
      matchedBy: byStat ? "verified_stat" : "name_or_alias",
      verifiedForClass,
      side,
      modText,
      priceEx,
      provisional: !verifiedForClass || alloy.provisional,
      note: verifiedForClass
        ? `${alloy.name} (${priceEx} ex, rare_replace crafted modifier): ${modText ?? alloy.note}`
        : `${alloy.name} (${priceEx} ex, provisional on ${canonicalClass}): ${alloy.note}`,
    });
  }

  out.sort((a, b) => {
    if (a.verifiedForClass !== b.verifiedForClass) return a.verifiedForClass ? -1 : 1;
    if (a.provisional !== b.provisional) return a.provisional ? 1 : -1;
    if (a.priceEx !== b.priceEx) return a.priceEx - b.priceEx;
    return a.alloy.name.localeCompare(b.alloy.name);
  });

  return out;
}

/**
 * Matches all eligible Verisium Remnant Alloys (across all 13 catalog entries) for `(itemClass, target)`.
 */
export function matchAlloysForTarget(
  itemClass: string,
  target: string,
  options?: MatchAlloyOptions,
): AlloySpec[] {
  return evaluateAlloysForTarget(itemClass, target, options).map((d) => d.alloy);
}

/**
 * Returns the highest-priority Verisium Remnant Alloy matching `(itemClass, target)` or `null`.
 */
export function matchBestAlloyForTarget(
  itemClass: string,
  target: string,
  options?: MatchAlloyOptions,
): AlloySpec | null {
  return matchAlloysForTarget(itemClass, target, options)[0] ?? null;
}

export function isMartialWeaponAlloyClass(itemClass: string): boolean {
  const canonical = normalizeEssenceItemClass(itemClass);
  return MARTIAL_WEAPON_CLASS_SET.has(canonical);
}
