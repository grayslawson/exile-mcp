import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchPoe2ScoutPrices } from "../meta/fetchers.js";
import { normalizeTrade2Item, searchTrade2 } from "../trade/search.js";
import { buildTrade2SearchUrl } from "../trade/url.js";
import { scoutTablet } from "./tablets.js";

vi.mock("../meta/fetchers.js", () => ({ fetchPoe2ScoutPrices: vi.fn() }));
vi.mock("../trade/search.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../trade/search.js")>(),
  searchTrade2: vi.fn(),
}));

const item = [
  "Item Class: Tablets", "Rarity: Magic", "Abyss Tablet of the Test",
  "--------", "7 uses remaining", "--------",
  "Abysses in Map have 19% increased chance to lead to an Abyssal Depths",
  "Map has 30% increased number of Rare Monsters",
].join("\r\n");

describe("tablet scout", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(fetchPoe2ScoutPrices).mockRejectedValue(new Error("Exchange unavailable"));
  });

  it("puts pasted rolls and exact use count into the official pair query", async () => {
    const out = await scoutTablet({ item, saleEx: 4, craftCostEx: 2 });
    const url = new URL(out.rows.find((row) => row.label === "Pair")!.url);
    expect(JSON.parse(url.searchParams.get("q")!).query.stats[0].filters).toEqual([
      { id: "pseudo.pseudo_number_of_uses_remaining", value: { min: 7, max: 7 } },
      { id: "explicit.stat_2722831300", value: { min: 19 } },
      { id: "explicit.stat_3793155082", value: { min: 30 } },
    ]);
    expect(out.breakEven).toEqual({ saleEx: 4, craftFinishedValueEx: 6, reforgeOutputValueEx: 12 });
    expect(searchTrade2).not.toHaveBeenCalled();
  });

  it("deduplicates sellers, excludes mismatched uses, and measures the pair premium", async () => {
    vi.mocked(searchTrade2).mockImplementation(async (params) => {
      const price = (params.stats!.length - 1) * 10;
      const items = [
        ["sellerA", 1, 7], ["sellera", 2, 7], ["sellerB", 4, 7],
        ["sellerC", 7, 7], ["sellerD", 1, 6],
      ].map(([name, amount, uses], index) => normalizeTrade2Item({
        id: String(index),
        item: { baseType: "Abyss Tablet", typeLine: "Abyss Tablet",
          properties: [{ name: "Uses Remaining", values: [[String(uses), 0]] }] },
        listing: { account: { name }, price: { amount: Number(amount) + price, currency: "exalted" } },
      })!);
      return {
        items, total: items.length, resolved_stats: buildTrade2SearchUrl(params).resolved_stats!,
        unresolved_stats: [], warnings: [], sort: "price_asc", league: params.league!,
        trade_url: "https://www.pathofexile.com/trade2/search/poe2/test/id", live_url: null,
        provenance: { engine: "exile-mcp", source: "pathofexile.com/api/trade2", league: params.league!,
          fetchedAt: "2026-12-22T00:00:00Z", cached: false },
      };
    });
    const out = await scoutTablet({ item, live: true });
    expect(out.rows.at(-1)).toMatchObject({
      comparableSellers: 3, representativeAskEx: 24, premiumOverBaseEx: 20, premiumOverBestSingleEx: 10,
    });
  });

  it("stops live calls after a failure and retains every search link", async () => {
    vi.mocked(searchTrade2).mockRejectedValueOnce(new Error("Rate limited"));
    const out = await scoutTablet({ base: "abyss", live: true });
    expect(searchTrade2).toHaveBeenCalledTimes(1);
    expect(out.rows[0]?.error).toBe("Rate limited");
    expect(out.rows.every((row) => row.url.includes("?q=") && row.representativeAskEx === null)).toBe(true);
  });
});
