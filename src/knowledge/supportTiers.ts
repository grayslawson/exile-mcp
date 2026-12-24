/**
 * PoE2 1.0 support gem tier guardrails.
 *
 * PoB2's `Data/Gems.lua` still retains legacy/unobtainable support gems marked
 * `Tier = 0` that do NOT exist in the PoE2 1.0 Uncut Support Gem pool. Because
 * static entity exports include those names without tier metadata, callers
 * must check support names against this module before recommending them.
 */

export type SupportTierStatus = "legacy_tier_zero" | "live_obtainable" | "unknown";

export interface LegacyTierZeroSupportEntry {
  readonly name: string;
  readonly tier: 0;
  readonly obtainable: false;
  readonly reason: string;
}

export interface LiveSupportTierEntry {
  readonly name: string;
  readonly tier: 1 | 2 | 3 | 4 | 5;
  readonly obtainable: true;
}

export interface SupportTierCheckResult {
  readonly input: string;
  readonly normalizedName: string;
  readonly status: SupportTierStatus;
  readonly tier: number | null;
  readonly obtainable: boolean | null;
  readonly warning?: string;
}

const LEGACY_REASON =
  "Marked Tier = 0 in PoB2 Data/Gems.lua; does not exist in the PoE2 1.0 Uncut Support Gem pool and must NOT be recommended as an obtainable 1.0 gem.";

export const LEGACY_TIER_ZERO_SUPPORTS: readonly LegacyTierZeroSupportEntry[] = [
  { name: "Armour Break", tier: 0, obtainable: false, reason: LEGACY_REASON },
  { name: "Armour Break II", tier: 0, obtainable: false, reason: LEGACY_REASON },
  { name: "Armour Break III", tier: 0, obtainable: false, reason: LEGACY_REASON },
  { name: "Blindside", tier: 0, obtainable: false, reason: LEGACY_REASON },
];

export const LIVE_SUPPORT_TIERS: readonly LiveSupportTierEntry[] = [
  { name: "Short Fuse II", tier: 4, obtainable: true },
  { name: "Multishot II", tier: 2, obtainable: true },
  { name: "Magnified Area II", tier: 3, obtainable: true },
  { name: "Maim", tier: 2, obtainable: true },
  { name: "Life Leech III", tier: 5, obtainable: true },
  { name: "Brutality II", tier: 2, obtainable: true },
  { name: "Heft", tier: 5, obtainable: true },
  { name: "Cooldown Recovery II", tier: 4, obtainable: true },
  { name: "Second Wind III", tier: 5, obtainable: true },
  { name: "Rapid Attacks II", tier: 4, obtainable: true },
  { name: "Efficiency II", tier: 4, obtainable: true },
];

/**
 * Normalizes a support gem name for case-insensitive lookup.
 * Accepts both US ("armor") and game-canonical ("armour") spelling and strips
 * a trailing "support" / "support gem" suffix when present.
 */
export function normalizeSupportName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\barmor\b/g, "armour")
    .replace(/\s+support(?:\s+gem)?$/i, "")
    .trim();
}

const LEGACY_BY_NAME = new Map<string, LegacyTierZeroSupportEntry>(
  LEGACY_TIER_ZERO_SUPPORTS.map((entry) => [normalizeSupportName(entry.name), entry]),
);

const LIVE_BY_NAME = new Map<string, LiveSupportTierEntry>(
  LIVE_SUPPORT_TIERS.map((entry) => [normalizeSupportName(entry.name), entry]),
);

export function getLegacyTierZeroSupport(name: string): LegacyTierZeroSupportEntry | null {
  return LEGACY_BY_NAME.get(normalizeSupportName(name)) ?? null;
}

export function isLegacyTierZeroSupport(name: string): boolean {
  return getLegacyTierZeroSupport(name) !== null;
}

export function getLiveSupportTier(name: string): LiveSupportTierEntry | null {
  return LIVE_BY_NAME.get(normalizeSupportName(name)) ?? null;
}

export function validateSupportGemTier(name: string): SupportTierCheckResult {
  const normalizedName = normalizeSupportName(name);
  const legacy = LEGACY_BY_NAME.get(normalizedName);
  if (legacy) {
    return {
      input: name,
      normalizedName,
      status: "legacy_tier_zero",
      tier: 0,
      obtainable: false,
      warning: `${legacy.name} is a legacy Tier = 0 support gem in PoB2 Data/Gems.lua. It does NOT exist in the PoE2 1.0 Uncut Support Gem pool and must NOT be recommended as obtainable.`,
    };
  }
  const live = LIVE_BY_NAME.get(normalizedName);
  if (live) {
    return {
      input: name,
      normalizedName,
      status: "live_obtainable",
      tier: live.tier,
      obtainable: true,
    };
  }
  return {
    input: name,
    normalizedName,
    status: "unknown",
    tier: null,
    obtainable: null,
  };
}

export function filterObtainableSupports(names: readonly string[]): {
  allowed: string[];
  blocked: LegacyTierZeroSupportEntry[];
} {
  const allowed: string[] = [];
  const blocked: LegacyTierZeroSupportEntry[] = [];
  for (const name of names) {
    const legacy = getLegacyTierZeroSupport(name);
    if (legacy) {
      blocked.push(legacy);
    } else {
      allowed.push(name);
    }
  }
  return { allowed, blocked };
}
