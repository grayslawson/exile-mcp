import {
  DEFAULT_POE2_LEAGUE,
  buildTrade2SearchUrl,
  resolveTrade2StatId,
} from "./url.js";

export interface DirectLinkItem {
  baseType: string;
  account: string | null;
  explicitMods: string[];
  implicits: string[];
}

/** Trade2 URL that returns exactly one listing: seller account + base type + 1-2 exact stat discriminators. */
export function buildDirectItemTradeUrl(
  item: DirectLinkItem,
  league: string = DEFAULT_POE2_LEAGUE,
): string {
  const discriminators: Array<{ id: string; min: number }> = [];
  for (const line of [...item.explicitMods, ...item.implicits]) {
    const value = Number(line.match(/-?\d+(?:\.\d+)?/)?.[0] ?? NaN);
    const hit = Number.isFinite(value) ? resolveTrade2StatId(line) : null;
    if (hit && !discriminators.some((d) => d.id === hit.id)) discriminators.push({ id: hit.id, min: value });
    if (discriminators.length === 2) break;
  }
  return buildTrade2SearchUrl(
    {
      league,
      base_type: item.baseType,
      status: "securable",
      indexed: "any",
      stats: discriminators,
      ...(item.account ? { seller_account: item.account } : {}),
    },
    league,
  ).url;
}
