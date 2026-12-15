import { loadBasesPack10, type BaseItemEntry10 } from "../data/gamedata.js";

/** Defence types an armour-slot base can carry, in canonical order. */
export type DefenceType = "armour" | "evasion" | "es";
/** Item-level defence profile, e.g. "evasion", "evasion_es", "armour_evasion_es". */
export type ItemDefenceProfile =
  | "armour"
  | "evasion"
  | "es"
  | "armour_evasion"
  | "armour_es"
  | "evasion_es"
  | "armour_evasion_es";
/** Caller override: a profile, or "any" to disable the defence-type restriction. */
export type DefenceOverride = ItemDefenceProfile | "any";

export interface BaseDefence {
  armour: number;
  evasion: number;
  energy_shield: number;
}

const SUBTYPE_TO_DEFENCE: Record<string, DefenceType> = {
  armour: "armour",
  evasion: "evasion",
  "energy shield": "es",
};
const DEFENCE_ORDER: DefenceType[] = ["armour", "evasion", "es"];

/** Base entry from bases-1.0.json by exact name, or undefined when the data does not know it. */
export function lookupBase(baseType: string | undefined, dataPath?: string): BaseItemEntry10 | undefined {
  if (!baseType?.trim()) return undefined;
  return loadBasesPack10(dataPath).bases[baseType.trim()];
}

/**
 * Defence profile of a base, from its subType ("Armour/Evasion", "Energy Shield", ...).
 * Falls back to the non-zero armour-table keys when subType is missing. Null for bases with no defence (jewellery, weapons).
 */
export function baseDefenceProfile(baseType: string | undefined, dataPath?: string): ItemDefenceProfile | null {
  const base = lookupBase(baseType, dataPath);
  if (!base) return null;
  let types = new Set<DefenceType>();
  const parts = (base.subType ?? "").split("/").map((p) => p.trim().toLowerCase());
  if (parts.length && parts.every((p) => p in SUBTYPE_TO_DEFENCE)) {
    types = new Set(parts.map((p) => SUBTYPE_TO_DEFENCE[p]!));
  } else if (base.armour) {
    if ((base.armour.Armour ?? 0) > 0) types.add("armour");
    if ((base.armour.Evasion ?? 0) > 0) types.add("evasion");
    if ((base.armour.EnergyShield ?? 0) > 0) types.add("es");
  }
  if (types.size === 0) return null;
  return DEFENCE_ORDER.filter((t) => types.has(t)).join("_") as ItemDefenceProfile;
}

/** Base's own defence values (0 when the base lacks that type). */
export function baseDefenceValues(baseType: string | undefined, dataPath?: string): BaseDefence | null {
  const base = lookupBase(baseType, dataPath);
  if (!base) return null;
  return {
    armour: base.armour?.Armour ?? 0,
    evasion: base.armour?.Evasion ?? 0,
    energy_shield: base.armour?.EnergyShield ?? 0,
  };
}

/** Trade2 equipment filters that exclude every defence type the profile does not carry (max 0). */
export function defenceExclusionFilters(profile: ItemDefenceProfile | null): {
  max_armour?: number;
  max_evasion?: number;
  max_es?: number;
} {
  if (!profile) return {};
  const has = profile.split("_");
  return {
    ...(has.includes("armour") ? {} : { max_armour: 0 }),
    ...(has.includes("evasion") ? {} : { max_evasion: 0 }),
    ...(has.includes("es") ? {} : { max_es: 0 }),
  };
}

export function describeDefenceProfile(profile: ItemDefenceProfile | null): string {
  if (!profile) return "unknown";
  const names: Record<DefenceType, string> = { armour: "Armour", evasion: "Evasion", es: "Energy Shield" };
  return profile.split("_").map((p) => names[p as DefenceType]).join(" + ");
}

/**
 * Why a listing's base is unsuitable for the required defence profile and attributes (empty = ok).
 * Unknown bases are rejected when a profile is enforced: their defence type cannot be verified.
 */
export function baseSuitabilityReasons(
  baseType: string,
  profile: ItemDefenceProfile | null,
  attributes?: { str?: number; dex?: number; int?: number },
  dataPath?: string,
): string[] {
  const reasons: string[] = [];
  const base = lookupBase(baseType, dataPath);
  if (profile) {
    const candidate = baseDefenceProfile(baseType, dataPath);
    if (!base) {
      reasons.push(`base "${baseType}" is not in bases data; defence type cannot be verified against ${describeDefenceProfile(profile)}`);
    } else if (candidate !== profile) {
      reasons.push(`defence type ${describeDefenceProfile(candidate)} does not match ${describeDefenceProfile(profile)}`);
    }
  }
  if (base && attributes) {
    for (const a of ["str", "dex", "int"] as const) {
      const need = base.req?.[a] ?? 0;
      const have = attributes[a];
      if (typeof have === "number" && need > have) reasons.push(`requires ${need} ${a.toUpperCase()}, character has ${have}`);
    }
  }
  return reasons;
}

/** Warning when a candidate base's defence type differs from the current item's. Null when they match or either is unknown. */
export function defenceWarning(candidateBase: string, currentProfile: ItemDefenceProfile | null, dataPath?: string): string | null {
  if (!currentProfile) return null;
  const candidate = baseDefenceProfile(candidateBase, dataPath);
  if (!candidate || candidate === currentProfile) return null;
  return `Defence type differs: ${candidateBase} is ${describeDefenceProfile(candidate)}, current item is ${describeDefenceProfile(currentProfile)}`;
}

/** Resolves the profile to enforce: explicit override first (or "any"), then the current item's base. */
export function resolveDefenceProfile(
  override: DefenceOverride | undefined,
  currentBase: string | undefined,
  dataPath?: string,
): { profile: ItemDefenceProfile | null; source: "override" | "current_item" | "none" } {
  if (override === "any") return { profile: null, source: "override" };
  if (override) return { profile: override, source: "override" };
  const profile = baseDefenceProfile(currentBase, dataPath);
  return profile ? { profile, source: "current_item" } : { profile: null, source: "none" };
}
