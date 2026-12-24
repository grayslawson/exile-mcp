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

export interface BaseSuitabilityOptions {
  /** Reject known bases whose req.level is below this tier floor. */
  minBaseLevel?: number;
}

export interface EndgameBaseSummary {
  name: string;
  req_level: number;
  base_pdps?: number;
  armour?: BaseDefence;
}

/** Default minimum base req.level considered endgame-tier for armour slots (Lv 70+: Commander/Cultist/Blacksteel tier). */
export const ENDGAME_ARMOUR_BASE_LEVEL = 70;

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

/** Trade2 equipment filters requiring every defence type the profile carries (min 1, keeping Runeforged Ward variants legal). */
export function defenceRequiredFilters(profile: ItemDefenceProfile | null): {
  min_armour?: number;
  min_evasion?: number;
  min_es?: number;
} {
  if (!profile) return {};
  const has = profile.split("_");
  return {
    ...(has.includes("armour") ? { min_armour: 1 } : {}),
    ...(has.includes("evasion") ? { min_evasion: 1 } : {}),
    ...(has.includes("es") ? { min_es: 1 } : {}),
  };
}

/** Computes base physical DPS for a weapon entry (0 for non-weapons or missing weapon stats). */
export function baseWeaponPdps(base: BaseItemEntry10 | undefined): number {
  const w = base?.weapon;
  if (!w || w.PhysicalMin == null || w.PhysicalMax == null || w.AttackRateBase == null) return 0;
  return Math.round((((w.PhysicalMin + w.PhysicalMax) / 2) * w.AttackRateBase) * 10) / 10;
}

/**
 * Top endgame bases of the same item type and defence profile (for armour) or weapon type (ranked by base pDPS),
 * excluding Runeforged/Runemastered Ward-swap variants.
 */
export function topEndgameBasesFor(
  itemType: string,
  profile: ItemDefenceProfile | null,
  limit = 3,
  dataPath?: string,
): EndgameBaseSummary[] {
  const pack = loadBasesPack10(dataPath);
  const entries = Object.entries(pack.bases).filter(([name, b]) => {
    if (b.type !== itemType) return false;
    if (/^Rune(forged|mastered)\s/i.test(name)) return false;
    if (b.armour && profile) {
      return baseDefenceProfile(name, dataPath) === profile;
    }
    return true;
  });
  if (entries.some(([, b]) => Boolean(b.weapon))) {
    return entries
      .map(([name, b]) => ({ name, req_level: b.req?.level ?? 0, base_pdps: baseWeaponPdps(b) }))
      .filter((x) => x.base_pdps > 0)
      .sort((a, b) => b.base_pdps - a.base_pdps || b.req_level - a.req_level)
      .slice(0, limit);
  }
  return entries
    .map(([name, b]) => ({
      name,
      req_level: b.req?.level ?? 0,
      armour: {
        armour: b.armour?.Armour ?? 0,
        evasion: b.armour?.Evasion ?? 0,
        energy_shield: b.armour?.EnergyShield ?? 0,
      },
    }))
    .sort(
      (a, b) =>
        b.req_level - a.req_level ||
        b.armour.armour + b.armour.evasion + b.armour.energy_shield - (a.armour.armour + a.armour.evasion + a.armour.energy_shield),
    )
    .slice(0, limit);
}

/**
 * Warns when a candidate or equipped base is low-tier for an endgame character (level >= 80):
 * - Armour bases with req.level < 70 (lists top endgame bases of the target/current profile).
 * - Weapon bases whose base pDPS trails the top base of that class by > 10% (e.g. Lithe Blade 118.3 vs Greatsword 135.5).
 */
export function baseTierWarning(
  baseType: string | undefined,
  characterLevel: number | undefined,
  profile: ItemDefenceProfile | null,
  dataPath?: string,
): string | null {
  if (!baseType?.trim() || characterLevel === undefined || characterLevel < 80) return null;
  const base = lookupBase(baseType, dataPath);
  if (!base) return null;
  if (base.armour) {
    const reqLvl = base.req?.level ?? 0;
    if (reqLvl > 0 && reqLvl < ENDGAME_ARMOUR_BASE_LEVEL) {
      const targetProfile = profile ?? baseDefenceProfile(baseType, dataPath);
      const top = topEndgameBasesFor(base.type, targetProfile, 3, dataPath);
      const rec = top.length ? ` Endgame bases: ${top.map((t) => `${t.name} (L${t.req_level})`).join(", ")}.` : "";
      return `Low-tier base for Lv ${characterLevel}: ${baseType} is req level ${reqLvl} (< ${ENDGAME_ARMOUR_BASE_LEVEL}).${rec}`;
    }
  }
  if (base.weapon) {
    const pdps = baseWeaponPdps(base);
    if (pdps <= 0) return null;
    const top = topEndgameBasesFor(base.type, null, 3, dataPath);
    const best = top[0]?.base_pdps ?? 0;
    if (best > 0 && pdps < best * 0.9) {
      const rec = top.map((t) => `${t.name} (${t.base_pdps} pDPS)`).join(", ");
      return `Suboptimal weapon base for Lv ${characterLevel}: ${baseType} has ${pdps} base pDPS (< 90% of top ${best}). Top bases: ${rec}.`;
    }
  }
  return null;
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
  options?: BaseSuitabilityOptions,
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
  if (base && options?.minBaseLevel !== undefined && options.minBaseLevel > 0) {
    const reqLvl = base.req?.level ?? 0;
    if (reqLvl < options.minBaseLevel) {
      reasons.push(`base "${baseType}" requires level ${reqLvl} < minimum base tier ${options.minBaseLevel}`);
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
