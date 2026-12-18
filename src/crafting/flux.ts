import type { ModPoolSpec, ModTierSpec } from "../types.js";
import { FLUX_CATALOG_1_0, findFluxByName, type FluxSpec } from "../data/essences-1.0.js";
import { matchesTargetMod, normalizeTargetQuery, stripTierQualifier } from "./targetMatch.js";

export type { FluxSpec };
export { FLUX_CATALOG_1_0, findFluxByName };

export type ElementalResistanceElement = "fire" | "cold" | "lightning";
export type ResistanceElement = ElementalResistanceElement | "chaos";

export const ELEMENTAL_RESISTANCE_ELEMENTS: readonly ElementalResistanceElement[] = [
  "fire",
  "cold",
  "lightning",
];

/**
 * Default Flux unit prices in ex (grounded in PoE2 1.0 roadmap ~2-5 ex for standard elemental swaps;
 * Perfect Flux uses a provisional endgame placeholder until live telemetry overrides it).
 */
export const DEFAULT_FLUX_PRICES_EX: Record<string, number> = {
  "blazing-flux": 3,
  "chilling-flux": 3,
  "crackling-flux": 3,
  "void-flux": 3,
  "perfect-flux": 150,
};

const FLUX_BY_ELEMENT: Record<ResistanceElement | "any_resistance", FluxSpec> = {
  fire: FLUX_CATALOG_1_0.find((f) => f.id === "blazing-flux")!,
  cold: FLUX_CATALOG_1_0.find((f) => f.id === "chilling-flux")!,
  lightning: FLUX_CATALOG_1_0.find((f) => f.id === "crackling-flux")!,
  chaos: FLUX_CATALOG_1_0.find((f) => f.id === "void-flux")!,
  any_resistance: FLUX_CATALOG_1_0.find((f) => f.id === "perfect-flux")!,
};

export interface HybridChaosResistanceInfo {
  elemental: ElementalResistanceElement;
  hasHybridChaos: true;
}

export interface FluxPriceInput extends Record<string, unknown> {
  fluxEx?: number;
  flux?: number;
  blazingFluxEx?: number;
  chillingFluxEx?: number;
  cracklingFluxEx?: number;
  voidFluxEx?: number;
  perfectFluxEx?: number;
  fluxPrices?: Record<string, number>;
}

export interface FluxSwapTargetOptions {
  /** Allow Void Flux suggestions from elemental resistances toward Chaos Resistance (default false). */
  includeVoidFlux?: boolean;
  /** Sibling elements to exclude (e.g., already targeted by another target on the item). */
  excludeElements?: readonly ResistanceElement[];
  /** Optional prices for computing `swapCostEx` on returned sibling specs. */
  prices?: FluxPriceInput | null;
}

export interface SwappableResistanceTarget {
  fromElement: ResistanceElement;
  toElement: ResistanceElement;
  siblingTarget: string;
  flux: FluxSpec;
  swapCostEx: number;
  preservesHybridChaos: boolean;
  preventsDuplicates: true;
  provisional: boolean;
  note: string;
}

export interface ExpandFluxMatchesOptions extends FluxSwapTargetOptions {
  /** Existing mod lines on the item (used to enforce PoE2 1.0's no-duplicate resistance rule). */
  existingMods?: readonly string[];
  /** Other resistance targets the craft also wants on the item (avoids cannibalizing needed siblings). */
  otherTargets?: readonly string[];
  /** Explicitly blocked source elements. */
  blockedElements?: readonly ResistanceElement[];
  /** Optional filter predicate applied to candidate pool tiers (e.g. ilvl or influence). */
  tierFilter?: (tier: ModTierSpec) => boolean;
}

export interface FluxSwappableMatch extends SwappableResistanceTarget {
  tiers: ModTierSpec[];
  tierIds: Set<string>;
}

export interface ExpandedFluxMatchedTier {
  tier: ModTierSpec;
  element: ResistanceElement | null;
  swapCostEx: number;
  flux: FluxSpec | null;
  isDirect: boolean;
}

export interface ExpandedFluxMatchResult {
  targetElement: ResistanceElement | null;
  blockedByDuplicate: boolean;
  directTiers: ModTierSpec[];
  directTierIds: Set<string>;
  swappableMatches: FluxSwappableMatch[];
  allMatchedTiers: ExpandedFluxMatchedTier[];
}

function capitalizeElem(elem: ResistanceElement): string {
  return elem[0]!.toUpperCase() + elem.slice(1);
}

/**
 * Detects a Desecrated hybrid Elemental + Chaos Resistance modifier (e.g. `"+24% to Fire and Chaos Resistances"`).
 * Elemental Fluxes swap the elemental portion while preserving the hybrid Chaos Resistance portion.
 */
export function detectHybridChaosResistance(text: string): HybridChaosResistanceInfo | null {
  const m = text.match(/\b(fire|cold|lightning)\s+and\s+chaos\s+resistances?\b/i);
  if (!m) return null;
  return {
    elemental: m[1]!.toLowerCase() as ElementalResistanceElement,
    hasHybridChaos: true,
  };
}

/**
 * Detects whether a target query asks for a single resistance element (`"fire" | "cold" | "lightning" | "chaos"`).
 * Rejects non-resistance mods (`"Fire Damage"`), `"all Elemental Resistances"`, `"+# % to maximum ... Resistance"`,
 * and multi-element resistance lines.
 */
export function detectResistanceElement(target: string): ResistanceElement | null {
  const trimmed = target.trim();
  if (!trimmed) return null;

  const { rest } = stripTierQualifier(trimmed);
  const { query } = normalizeTargetQuery(rest);
  if (!query) return null;

  if (/\ball\s+elemental\b/i.test(query)) return null;
  if (/\b(?:maximum|max)\s+(?:fire|cold|lightning|chaos|elemental|all)\b/i.test(query)) return null;
  if (!/\bresistances?\b/i.test(query)) return null;

  const present: ResistanceElement[] = [];
  for (const elem of ["fire", "cold", "lightning", "chaos"] as const) {
    if (new RegExp(`\\b${elem}\\b`, "i").test(query)) {
      present.push(elem);
    }
  }
  if (present.length !== 1) return null;
  return present[0]!;
}

/**
 * Returns the PoE2 1.0 Flux spec that converts a modifier to the given target resistance element.
 */
export function getFluxForTargetElement(element: ResistanceElement | "any_resistance"): FluxSpec {
  return FLUX_BY_ELEMENT[element];
}

/**
 * Returns true if `fromElem` can be swapped to `toElem` in PoE2 1.0.
 * - Elemental <-> Elemental (`fire`, `cold`, `lightning`) swaps 1:1 via Blazing/Chilling/Crackling Flux
 *   (preserving hybrid Chaos portions when present).
 * - Chaos -> Elemental is NOT supported by Elemental Fluxes.
 * - Elemental -> Chaos via Void Flux is provisional/non-1:1 in tier roll ranges and disabled unless `allowVoidFlux: true`.
 */
export function canFluxSwap(
  fromElem: ResistanceElement,
  toElem: ResistanceElement,
  options?: { allowVoidFlux?: boolean },
): boolean {
  if (fromElem === toElem) return false;
  if (fromElem === "chaos") return false;
  if (toElem === "chaos") return Boolean(options?.allowVoidFlux);
  return true;
}

/**
 * Resolves the ex cost of swapping `fromElem` -> `toElem` using a Flux currency.
 * Returns `0` when `fromElem === toElem`, `Infinity` for invalid/unsupported Chaos -> Elemental swaps.
 */
export function getFluxSwapCostEx(
  fromElem: ResistanceElement | null | undefined,
  toElem: ResistanceElement | null | undefined,
  prices?: FluxPriceInput | null,
): number {
  if (!fromElem || !toElem) return Infinity;
  if (fromElem === toElem) return 0;
  if (fromElem === "chaos" && toElem !== "chaos") return Infinity;

  const flux = getFluxForTargetElement(toElem);
  const slug = flux.id;
  const snake = slug.replace(/-/g, "_");
  const camel = slug.replace(/-([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());

  const validNum = (val: unknown): number | null =>
    typeof val === "number" && Number.isFinite(val) && val >= 0 ? val : null;

  if (prices) {
    if (prices.fluxPrices && typeof prices.fluxPrices === "object") {
      for (const [k, v] of Object.entries(prices.fluxPrices)) {
        const n = validNum(v);
        if (n === null) continue;
        const found = findFluxByName(k);
        if ((found && found.id === slug) || k.trim().toLowerCase() === slug) {
          return n;
        }
      }
    }

    const keys = [`${camel}Ex`, snake, slug, flux.name, "fluxEx", "flux"];
    for (const key of keys) {
      const n = validNum(prices[key]);
      if (n !== null) return n;
    }

    const fluxNameLc = flux.name.toLowerCase();
    for (const [k, v] of Object.entries(prices)) {
      const n = validNum(v);
      if (n === null) continue;
      if (k.trim().toLowerCase() === fluxNameLc) return n;
      const found = findFluxByName(k);
      if (found && found.id === slug) return n;
    }
  }

  return DEFAULT_FLUX_PRICES_EX[slug] ?? 3;
}

function buildSiblingTargetQuery(originalTarget: string, fromElem: ResistanceElement, toElem: ResistanceElement): string {
  const re = new RegExp(`\\b${toElem}\\b`, "gi");
  const replaced = originalTarget.replace(re, (matched) => {
    if (matched === matched.toUpperCase()) return fromElem.toUpperCase();
    if (matched[0] === matched[0]!.toUpperCase()) return capitalizeElem(fromElem);
    return fromElem;
  });
  return replaced === originalTarget ? `${capitalizeElem(fromElem)} Resistance` : replaced;
}

/**
 * Given a target resistance query (e.g. `"T1 Fire Res"`), returns the swappable sibling resistances
 * (`Cold` and `Lightning`) together with the Flux item (`Blazing Flux`) needed to convert each to the target.
 * Preserves hybrid Chaos Resistance on Desecrated mods and respects PoE2 1.0's no-duplicate mod rule.
 */
export function getSwappableResistanceTargets(
  target: string,
  options?: FluxSwapTargetOptions,
): SwappableResistanceTarget[] {
  const toElem = detectResistanceElement(target);
  if (!toElem) return [];

  if (toElem === "chaos" && !options?.includeVoidFlux) {
    return [];
  }

  const excluded = new Set<ResistanceElement>(options?.excludeElements ?? []);
  const flux = getFluxForTargetElement(toElem);
  const out: SwappableResistanceTarget[] = [];

  for (const fromElem of ELEMENTAL_RESISTANCE_ELEMENTS) {
    if (fromElem === toElem || excluded.has(fromElem)) continue;
    const siblingTarget = buildSiblingTargetQuery(target, fromElem, toElem);
    const swapCostEx = getFluxSwapCostEx(fromElem, toElem, options?.prices);
    const isVoid = toElem === "chaos";
    const fromLabel = capitalizeElem(fromElem);
    const toLabel = capitalizeElem(toElem);

    out.push({
      fromElement: fromElem,
      toElement: toElem,
      siblingTarget,
      flux,
      swapCostEx,
      preservesHybridChaos: flux.preservesHybridChaos,
      preventsDuplicates: true,
      provisional: isVoid,
      note: isVoid
        ? `${flux.name} (${swapCostEx} ex, provisional): transforms ${fromLabel} Resistance toward ${toLabel} Resistance without duplicating existing modifiers.`
        : `${flux.name} (${swapCostEx} ex): swaps ${fromLabel} Resistance to ${toLabel} Resistance (preserves hybrid Chaos Resistance if present; cannot duplicate existing ${toLabel} Resistance).`,
    });
  }

  return out;
}

function collectPresentElementsFromMods(existingMods: readonly string[]): Set<ResistanceElement> {
  const present = new Set<ResistanceElement>();
  for (const mod of existingMods) {
    const hybrid = detectHybridChaosResistance(mod);
    if (hybrid) {
      present.add(hybrid.elemental);
      present.add("chaos");
      continue;
    }
    const elem = detectResistanceElement(mod);
    if (elem) {
      present.add(elem);
    }
  }
  return present;
}

/**
 * Expands a pool's matching tiers for `target` so `ssp.ts` / `mdp.ts` can treat hitting a swappable
 * sibling resistance as a hit plus deterministic Flux swap cost (instead of a total miss).
 * Enforces PoE2 1.0's no-duplicate rule when `existingMods` already contains `targetElement`.
 */
export function expandFluxSwappableMatches(
  poolOrTiers: ModPoolSpec | readonly ModTierSpec[],
  target: string,
  options?: ExpandFluxMatchesOptions,
): ExpandedFluxMatchResult {
  const rawTiers = Array.isArray(poolOrTiers) ? poolOrTiers : (poolOrTiers as ModPoolSpec).tiers;
  const tiers = options?.tierFilter ? rawTiers.filter(options.tierFilter) : rawTiers;

  const directTiers = tiers.filter((t) => matchesTargetMod(t, target));
  const directTierIds = new Set<string>(directTiers.map((t) => t.id));
  const targetElement = detectResistanceElement(target);

  const existingElements = options?.existingMods?.length
    ? collectPresentElementsFromMods(options.existingMods)
    : new Set<ResistanceElement>();
  const blockedByDuplicate = Boolean(targetElement && existingElements.has(targetElement));

  const excludeElements = new Set<ResistanceElement>(options?.blockedElements ?? []);
  for (const e of options?.excludeElements ?? []) excludeElements.add(e);
  for (const e of existingElements) excludeElements.add(e);
  for (const other of options?.otherTargets ?? []) {
    const otherElem = detectResistanceElement(other);
    if (otherElem && otherElem !== targetElement) {
      excludeElements.add(otherElem);
    }
  }

  const swappableSpecs =
    targetElement && !blockedByDuplicate
      ? getSwappableResistanceTargets(target, {
          includeVoidFlux: options?.includeVoidFlux,
          excludeElements: [...excludeElements],
          prices: options?.prices,
        })
      : [];

  const swappableMatches: FluxSwappableMatch[] = [];
  for (const spec of swappableSpecs) {
    const siblingTiers = tiers.filter((t) => !directTierIds.has(t.id) && matchesTargetMod(t, spec.siblingTarget));
    if (siblingTiers.length === 0) continue;
    swappableMatches.push({
      ...spec,
      tiers: siblingTiers,
      tierIds: new Set(siblingTiers.map((t) => t.id)),
    });
  }

  const seenTierIds = new Set<string>();
  const allMatchedTiers: ExpandedFluxMatchedTier[] = [];
  for (const tier of directTiers) {
    if (seenTierIds.has(tier.id)) continue;
    seenTierIds.add(tier.id);
    allMatchedTiers.push({
      tier,
      element: targetElement,
      swapCostEx: 0,
      flux: null,
      isDirect: true,
    });
  }
  for (const match of swappableMatches) {
    for (const tier of match.tiers) {
      if (seenTierIds.has(tier.id)) continue;
      seenTierIds.add(tier.id);
      allMatchedTiers.push({
        tier,
        element: match.fromElement,
        swapCostEx: match.swapCostEx,
        flux: match.flux,
        isDirect: false,
      });
    }
  }

  return {
    targetElement,
    blockedByDuplicate,
    directTiers,
    directTierIds,
    swappableMatches,
    allMatchedTiers,
  };
}
