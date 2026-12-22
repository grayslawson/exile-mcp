import { fetchPoe2ScoutPrices } from "../meta/fetchers.js";
import { searchTrade2, type Trade2SearchItem } from "../trade/search.js";
import { buildTrade2SearchUrl, type Trade2SearchParams } from "../trade/url.js";

interface TabletMod {
  id: string;
  label: string;
  minimum: number;
  text: RegExp;
}

const extraMap = { id: "588512487", label: "extra map modifier", minimum: 1, text: /map has (\d+) additional random modifier/i };
const effectiveness = { id: "2065500219", label: "monster effectiveness", minimum: 10, text: /monsters have (\d+)% increased effectiveness/i };
const rares = { id: "3793155082", label: "rare monsters", minimum: 25, text: /map has (\d+)% increased number of rare monsters/i };
const monsterRarity = { id: "4142653832", label: "monster rarity", minimum: 15, text: /map has (\d+)% increased monster rarity/i };
const exile = { id: "3550168289", label: "extra Rogue Exile", minimum: 1, text: /map is inhabited by (\d+) additional rogue exile/i };

const TABLET_SIGNALS = {
  "Abyss Tablet": [
    { id: "2722831300", label: "Depths chance", minimum: 16, text: /abysses in map have (\d+)% increased chance to lead to an abyssal depths/i },
    rares, monsterRarity,
    { id: "664606484", label: "effectiveness per closed pit", minimum: 8, text: /abyssal monsters have (\d+)% increased effectiveness for each closed pit/i },
  ],
  "Breach Tablet": [
    { id: "3762913035", label: "rare monsters on stabilisation", minimum: 2, text: /unstable breaches in map spawn (\d+|an) additional rare monster/i },
    effectiveness,
    { id: "2778285247", label: "Hiveblood quantity", minimum: 50, text: /(\d+)% increased quantity of hiveblood found/i },
    { id: "472809816", label: "Wombgift quantity", minimum: 50, text: /(\d+)% increased quantity of wombgifts found/i },
  ],
  "Delirium Tablet": [
    { id: "3836551197", label: "splinter stack size", minimum: 25, text: /(\d+)% increased stack size of simulacrum splinters/i },
    { id: "3962960008", label: "unique boss chance", minimum: 25, text: /delirium encounters in map are (\d+)% more likely to spawn unique bosses/i },
    effectiveness,
  ],
  "Expedition Tablet": [
    { id: "3653794255", label: "additional Verisium Remnant chance", minimum: 1, text: /expeditions have \+?(\d+)% surpassing chance to contain an additional verisium remnant/i },
    effectiveness, extraMap,
  ],
  "Irradiated Tablet": [
    { id: "2777224821", label: "waystone quantity", minimum: 35, text: /(\d+)% increased quantity of waystones found/i },
    effectiveness, extraMap, rares,
  ],
  "Overseer Tablet": [extraMap, effectiveness, exile,
    { id: "3119172063", label: "map boss item quantity", minimum: 15, text: /(\d+)% increased quantity of items dropped by map bosses/i },
  ],
  "Ritual Tablet": [
    { id: "120737942", label: "additional favour rerolls", minimum: 2, text: /ritual altars in map allow rerolling favours (\d+|an) additional time/i },
    { id: "4219853180", label: "omen favour chance", minimum: 1, text: /ritual favours in map have (\d+)% increased chance to be omens/i },
    { id: "937291386", label: "free rerolled favours chance", minimum: 3, text: /favours rerolled at ritual altars in map have (\d+)% chance to cost no tribute/i },
  ],
  "Temple Tablet": [
    { id: "1940774881", label: "extra Vaal Beacon crystal chance", minimum: 9, text: /(\d+)% chance to gain an additional crystal from vaal beacons/i },
    extraMap, effectiveness,
  ],
} satisfies Record<string, TabletMod[]>;

type TabletBase = keyof typeof TABLET_SIGNALS;

function resolveBase(input: string | undefined, item: string): TabletBase {
  const options = Object.keys(TABLET_SIGNALS) as TabletBase[];
  const lines = item.split(/\r?\n/).slice(0, 6).map((line) => line.trim());
  const base = options.find((name) => input
    ? [name, name.replace(/ Tablet$/, "")].some((alias) => alias.toLowerCase() === input.trim().toLowerCase())
    : lines.some((line) => line === name || (line.startsWith(name + " of ") || line.endsWith(" " + name) || line.includes(" " + name + " of "))));
  if (!base) throw new Error("Provide --base <Abyss|Breach|Delirium|Expedition|Irradiated|Overseer|Ritual|Temple> or a supported copied tablet.");
  return base;
}

export async function scoutTablet(options: {
  base?: string;
  item?: string;
  league?: string;
  live?: boolean;
  saleEx?: number;
  craftCostEx?: number;
}) {
  const item = options.item?.trim() ?? "";
  for (const amount of [options.saleEx, options.craftCostEx]) {
    if (amount !== undefined && (!Number.isFinite(amount) || amount < 0)) {
      throw new Error("Sale value and craft cost must be finite, nonnegative amounts in exalted orbs.");
    }
  }
  if (item && !/^Item Class: (?:Precursor )?Tablets\s*$/im.test(item)) throw new Error("Paste a complete Ctrl+C tablet tooltip.");
  if (/^Rarity:\s*Unique\s*$/im.test(item)) throw new Error("Unique tablets should be priced by name and rolls through Trade2.");
  const base = resolveBase(options.base, item);
  if (item && resolveBase(undefined, item) !== base) throw new Error("--base and the pasted tablet name disagree.");
  const signals = [...new Map([...TABLET_SIGNALS[base], extraMap, exile].map((mod) => [mod.id, mod])).values()];
  const found = signals.flatMap((mod) => {
    const value = mod.text.exec(item)?.[1];
    return value === undefined ? [] : [{ ...mod, roll: value.toLowerCase() === "an" ? 1 : Number(value) }];
  });
  const strong = found.filter((mod) => mod.roll >= mod.minimum);
  const target = item ? [...strong, ...found.filter((mod) => mod.roll < mod.minimum)] : TABLET_SIGNALS[base].map((mod) => ({ ...mod, roll: mod.minimum }));
  const group = target.slice(0, 2);
  const searches: Array<{ label: string; mods: typeof group; normal?: boolean }> = [
    { label: "Unrolled base", mods: [], normal: true },
    ...group.map((mod) => ({ label: mod.label, mods: [mod] })),
    ...(group.length === 2 ? [{ label: "Pair", mods: group }] : []),
    ...(target.length > 2 ? [{ label: item && target.length >= 4 ? "Four-mod combination" : "Three-mod combination",
      mods: target.slice(0, item ? 4 : 3) }] : []),
  ];
  const league = options.league ?? "Conquerors of Wraeclast";
  const usesText = item.match(/\b(\d+) uses? remaining\b/i)?.[1] ??
    item.match(/^Uses? remaining:\s*(\d+)\s*$/im)?.[1];
  const uses = usesText === undefined ? null : Number(usesText);
  const fullUses = uses ?? 10;
  const corrupted = /^Corrupted\s*$/im.test(item);
  const tradeOptions = { maxRetries: 0, maxWaitMs: 2500 };
  let exchangeWarning: string | null = null;
  const rates = new Map<string, number>([["exalted", 1]]);
  if (options.live) {
    try {
      const prices = await fetchPoe2ScoutPrices({ league, category: "currency" });
      for (const [name, key] of [["Chaos Orb", "chaos"], ["Divine Orb", "divine"]]) {
        const rate = prices.items.find((entry) => entry.name === name)?.priceEx;
        if (rate && Number.isFinite(rate) && rate > 0) rates.set(key!, rate);
      }
      if (rates.size < 3) exchangeWarning = "Some exchange rates are unavailable. Unconvertible asks stay in their original currency.";
    } catch {
      exchangeWarning = "Exchange rates unavailable. Unconvertible asks stay in their original currency.";
    }
  }
  let liveError: string | null = null;
  const rows = [];
  for (const row of searches) {
    const stats: Array<{ id: string; min: number; max?: number }> = [
      { id: "pseudo.pseudo_number_of_uses_remaining", min: fullUses, max: fullUses },
      ...row.mods.map(({ id, roll }) => ({ id: `explicit.stat_${id}`, min: roll })),
    ];
    const params: Trade2SearchParams = {
      league, base_type: base, rarity: row.normal ? "normal" : "nonunique",
      stats,
      sort: "price_asc", status: "securable", corrupted: row.normal ? false : corrupted,
    };
    const offline = buildTrade2SearchUrl(params);
    let items: Trade2SearchItem[] = [];
    let total: number | null = null;
    let fetchedAt: string | null = null;
    let url = offline.url;
    let error: string | null = null;
    if (options.live && !liveError) {
      try {
        const result = await searchTrade2({ ...params, limit: 8 }, tradeOptions);
        if (stats.some((stat) => !result.resolved_stats.some((resolved) =>
          resolved.id === stat.id && resolved.min === stat.min && resolved.max === stat.max))) {
          throw new Error("Trade2 did not retain all tablet filters. No asks were sampled.");
        }
        items = result.items;
        total = result.total;
        fetchedAt = result.provenance.fetchedAt;
        url = result.trade_url;
      } catch (cause) {
        error = (cause instanceof Error ? cause.message : String(cause)).split(" Open search directly")[0]!;
        liveError = error;
      }
    } else if (liveError) {
      error = "Skipped after an earlier Trade2 request failed.";
    }
    const sellers = new Set<string>();
    const asks = items.filter((listing) => {
      if (!listing.price || listing.price.amount <= 0 || !listing.account || listing.baseType !== base) return false;
      if (listing.usesRemaining !== undefined && listing.usesRemaining !== fullUses) return false;
      const seller = listing.account.toLowerCase();
      if (sellers.has(seller)) return false;
      sellers.add(seller);
      return true;
    }).map((listing) => {
      const price = listing.price!;
      const rate = rates.get(price.currency);
      return { price: price.formatted, ex: rate === undefined ? null : price.amount * rate, uses: listing.usesRemaining ?? fullUses };
    });
    const comparable = asks.filter((ask) => ask.uses === fullUses && ask.ex !== null).map((ask) => ask.ex!).sort((a, b) => a - b);
    const representativeAskEx = comparable.length >= 3 ? comparable[1]! : null;
    rows.push({ label: row.label, filters: row.mods.map((mod) => ({ label: mod.label, min: mod.roll })), url, total, fetchedAt, asks, comparableSellers: comparable.length, representativeAskEx, error });
  }
  const plain = rows[0]?.representativeAskEx ?? null;
  const singles = rows.filter((row) => row.filters.length === 1)
    .flatMap((row) => row.representativeAskEx === null ? [] : [row.representativeAskEx]);
  const bestSingle = group.length > 1 && singles.length === group.length ? Math.max(...singles) : null;
  const premium = rows.map((row) => ({
    ...row,
    premiumOverBaseEx: !corrupted && plain !== null && row.representativeAskEx !== null && row.filters.length > 0
      ? row.representativeAskEx - plain : null,
    premiumOverBestSingleEx: bestSingle !== null && row.representativeAskEx !== null && row.filters.length > 1
      ? row.representativeAskEx - bestSingle : null,
  }));
  const saleEx = options.saleEx ?? null;
  return {
    base, league, uses: fullUses,
    signals: signals.map(({ label, minimum }) => ({ label, minimum })),
    matches: found.map(({ label, roll, minimum }) => ({ label, roll, minimum })),
    triage: !item ? "scout" : !corrupted && fullUses === 10 && /^Rarity:\s*Normal\s*$/im.test(item)
      ? "base-review" : "price-check",
    breakEven: {
      saleEx,
      craftFinishedValueEx: !corrupted && saleEx !== null && options.craftCostEx !== undefined
        ? saleEx + options.craftCostEx : null,
      reforgeOutputValueEx: saleEx !== null && !corrupted ? 3 * saleEx : null,
    },
    guidance: [
      "Sell: compare same-use listings from different sellers. Treat asks as offers, not completed sales.",
      corrupted ? "Craft: corrupted tablet. Use a compatible Trade2 search to price it as-is." : "Craft: compare expected finished value minus currency costs with what the tablet can sell for now.",
      "3-to-1: for three eligible same-base magic tablets, compare expected output value with their combined sale value.",
    ],
    rows: premium, exchangeWarning,
  };
}
