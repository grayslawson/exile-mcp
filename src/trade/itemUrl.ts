import {
  DEFAULT_POE2_LEAGUE,
  type Trade2SearchParams,
  applyContextStatDisambiguation,
  buildTrade2SearchUrl,
  extractStatValueFromTemplate,
  resolveTrade2Category,
  resolveTrade2StatId,
} from "./url.js";

export interface DirectLinkItem {
  name?: string;
  baseType: string;
  itemClass?: string;
  account: string | null;
  explicitMods: string[];
  implicits: string[];
  fracturedMods?: string[];
  desecratedMods?: string[];
  rarity?: string;
}

/**
 * Stat IDs with local-vs-global ambiguity (e.g., % increased ES/Armour/Evasion on armour pieces,
 * % increased Physical Damage / Attack Speed on weapons). Emitting the wrong scope causes Trade2
 * to return "No results found" even when the seller's item is actively listed.
 */
const RISKY_LOCAL_GLOBAL_STAT_IDS = new Set([
  "explicit.stat_2482852589", // #% increased Energy Shield (global) / #% increased maximum Energy Shield
  "explicit.stat_4015621042", // #% increased Energy Shield (local)
  "explicit.stat_3489782002", // # to maximum Energy Shield (global)
  "explicit.stat_4052037485", // # to maximum Energy Shield (local)
  "explicit.stat_809229260",  // # to Armour (global)
  "explicit.stat_3484657501", // # to Armour (local)
  "explicit.stat_2866361420", // #% increased Armour (global)
  "explicit.stat_1062208444", // #% increased Armour (local)
  "explicit.stat_2144192055", // # to Evasion Rating (global)
  "explicit.stat_53045048",   // # to Evasion Rating (local)
  "explicit.stat_2106365538", // #% increased Evasion Rating (global)
  "explicit.stat_124859000",  // #% increased Evasion Rating (local)
  "explicit.stat_2451402625", // #% increased Armour and Evasion
  "explicit.stat_3321629045", // #% increased Armour and Energy Shield
  "explicit.stat_1999113824", // #% increased Evasion and Energy Shield
  "explicit.stat_3523867985", // #% increased Armour, Evasion and Energy Shield
  "explicit.stat_1310194496", // #% increased Physical Damage (global)
  "explicit.stat_1509134228", // #% increased Physical Damage (local)
  "explicit.stat_681332047",  // #% increased Attack Speed (global)
  "explicit.stat_210067635",  // #% increased Attack Speed (local)
  "explicit.stat_1416406066", // #% increased Spirit (global)
  "explicit.stat_3984865854", // #% increased Spirit (local)
  "explicit.stat_4147897060", // #% increased Block chance (global)
  "explicit.stat_2481353198", // #% increased Block chance (local)
  "explicit.stat_803737631",  // # to Accuracy Rating (global)
  "explicit.stat_691932474",  // # to Accuracy Rating (local)
  "explicit.stat_587431675",  // #% increased Critical Hit Chance (local/global)
]);

function baseStatId(id: string): string {
  return id.replace(/^[a-z]+\./i, "explicit.");
}

/** Trade2 URL that returns a specific listing: seller account + base type + up to 2 safe stat discriminators. */
export function buildDirectItemTradeUrl(
  item: DirectLinkItem,
  league: string = DEFAULT_POE2_LEAGUE,
  status: NonNullable<Trade2SearchParams["status"]> = "securable",
): string {
  const trimmedName = item.name?.trim() ?? "";
  const trimmedBase = item.baseType.trim();
  const rarityLower = item.rarity?.toLowerCase();
  const includeUniqueName =
    Boolean(trimmedName && trimmedName !== trimmedBase) &&
    (rarityLower === undefined || rarityLower === "unique");
  const resolvedCategory = item.itemClass ? resolveTrade2Category(item.itemClass) : undefined;
  const discriminators: Array<{ id: string; min: number }> = [];
  const candidates: Array<{ line: string; domain?: "implicit" | "fractured" | "desecrated" }> = [
    ...(item.fracturedMods ?? []).map((line) => ({ line, domain: "fractured" as const })),
    ...item.explicitMods.map((line) => ({ line })),
    ...(item.desecratedMods ?? []).map((line) => ({ line, domain: "desecrated" as const })),
    ...item.implicits.map((line) => ({ line, domain: "implicit" as const })),
  ];
  for (const { line, domain } of candidates) {
    const hit = resolveTrade2StatId(line, {
      base_type: item.baseType,
      ...(resolvedCategory ? { category: resolvedCategory } : {}),
      ...(domain ? { domain } : {}),
    });
    if (!hit || hit.matchType === "fuzzy" || hit.scope !== undefined) continue;
    const disambiguatedId = applyContextStatDisambiguation(hit.id, {
      ...(resolvedCategory ? { category: resolvedCategory } : {}),
      ...(item.itemClass ? { itemClass: item.itemClass } : {}),
      baseType: item.baseType,
      ...(includeUniqueName ? { uniqueName: trimmedName } : {}),
      ...(domain ? { domain } : {}),
    });
    if (RISKY_LOCAL_GLOBAL_STAT_IDS.has(baseStatId(disambiguatedId))) continue;
    const value = extractStatValueFromTemplate(line, hit.text);
    if (value === undefined || !Number.isFinite(value)) continue;
    if (!discriminators.some((d) => d.id === disambiguatedId)) {
      discriminators.push({ id: disambiguatedId, min: value });
    }
    if (discriminators.length === 2) break;
  }

  return buildTrade2SearchUrl(
    {
      league,
      ...(includeUniqueName ? { unique_name: trimmedName } : {}),
      base_type: item.baseType,
      status,
      indexed: "any",
      stats: discriminators,
      ...(item.account ? { seller_account: item.account } : {}),
    },
    league,
  ).url;
}
