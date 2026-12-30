import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadCreatorsRegistry } from "../meta/creators.js";
import {
  TIMELESS_JEWEL_LEADERS,
  buildTimelessSeedTradeUrls,
  buildTrade2SearchUrl,
  type TimelessJewelKind,
} from "./url.js";

function decodeTradeQuery(url: string): {
  query: {
    name?: string;
    stats: Array<{
      type: string;
      value?: { min?: number; max?: number };
      filters: Array<{ id: string; value?: { min?: number; max?: number } }>;
    }>;
    filters?: {
      type_filters?: { filters?: { category?: { option?: string }; rarity?: { option?: string } } };
      trade_filters?: { filters?: { price?: { max?: number; option?: string } } };
    };
  };
} {
  const parsed = new URL(url);
  const raw = parsed.searchParams.get("q");
  expect(raw, `missing ?q payload in ${url}`).toBeTruthy();
  return JSON.parse(raw!);
}

describe("data/creators-1.0.json subtractem entry", () => {
  it("parses cleanly and contains subtractem with verified YouTube channel ID", () => {
    const filePath = resolve(process.cwd(), "data/creators-1.0.json");
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as {
      creators: Array<{ name: string; youtube?: string; youtube_channel_id?: string; language?: string; focus?: string }>;
    };
    const entry = parsed.creators.find((c) => c.name.toLowerCase() === "subtractem");
    expect(entry).toBeDefined();
    expect(entry!.youtube_channel_id).toBe("UCkjbN2BlTwm7XknNjLOj7Hg");
    expect(entry!.youtube).toBe("@subtractem");

    const reg = loadCreatorsRegistry({ dataPath: filePath });
    expect(reg.creators.some((c) => c.youtube_channel_id === "UCkjbN2BlTwm7XknNjLOj7Hg")).toBe(true);
  });
});

describe("buildTimelessSeedTradeUrls", () => {
  const expectedLeaders: Array<{ jewel: TimelessJewelKind; leader: string; statId: string; uniqueName: string }> = [
    { jewel: "heroic_tragedy", leader: "Vorana", statId: "explicit.stat_3418580811|21", uniqueName: "Heroic Tragedy" },
    { jewel: "heroic_tragedy", leader: "Medved", statId: "explicit.stat_3418580811|22", uniqueName: "Heroic Tragedy" },
    { jewel: "heroic_tragedy", leader: "Olroth", statId: "explicit.stat_3418580811|23", uniqueName: "Heroic Tragedy" },
    { jewel: "undying_hate", leader: "Amanamu", statId: "explicit.stat_3418580811|24", uniqueName: "Undying Hate" },
    { jewel: "undying_hate", leader: "Kulemak", statId: "explicit.stat_3418580811|25", uniqueName: "Undying Hate" },
    { jewel: "undying_hate", leader: "Kurgal", statId: "explicit.stat_3418580811|26", uniqueName: "Undying Hate" },
    { jewel: "undying_hate", leader: "Tecrod", statId: "explicit.stat_3418580811|27", uniqueName: "Undying Hate" },
    { jewel: "undying_hate", leader: "Ulaman", statId: "explicit.stat_3418580811|28", uniqueName: "Undying Hate" },
  ];

  it("maps every Heroic Tragedy and Undying Hate leader to the verified option-stat ID", () => {
    for (const { jewel, leader, statId, uniqueName } of expectedLeaders) {
      const spec = TIMELESS_JEWEL_LEADERS[jewel][leader.toLowerCase()];
      expect(spec).toEqual({ jewel, leader, statId, uniqueName });
    }
  });

  it("builds single-seed Trade2 URLs for every leader with exact min === max === seed in a count group", () => {
    for (const { jewel, leader, statId, uniqueName } of expectedLeaders) {
      const res = buildTimelessSeedTradeUrls({
        jewel,
        leader,
        seeds: [1337],
        league: "Conquerors of Wraeclast",
        max_price_div: 5,
      });
      expect(res.leader_stat_id).toBe(statId);
      expect(res.total_seeds).toBe(1);
      expect(res.chunk_size).toBe(30);
      expect(res.urls).toHaveLength(1);

      const chunk = res.urls[0]!;
      expect(chunk.chunk).toBe(1);
      expect(chunk.seed_range).toEqual([1337, 1337]);
      expect(chunk.seed_count).toBe(1);
      expect(chunk.seeds).toEqual([1337]);

      const payload = decodeTradeQuery(chunk.url);
      expect(payload.query.name).toBe(uniqueName);
      expect(payload.query.filters?.type_filters?.filters?.category?.option).toBe("jewel");
      expect(payload.query.filters?.type_filters?.filters?.rarity?.option).toBe("unique");
      expect(payload.query.filters?.trade_filters?.filters?.price).toEqual({ max: 5, option: "divine" });
      expect(payload.query.stats).toEqual([
        {
          type: "count",
          value: { min: 1 },
          filters: [{ id: statId, value: { min: 1337, max: 1337 } }],
        },
      ]);
    }
  });

  it("deduplicates and sorts multi-seed input within a single chunk", () => {
    const res = buildTimelessSeedTradeUrls({
      jewel: "heroic_tragedy",
      leader: "vorana",
      seeds: [400, 100, 250, 100, 400],
    });
    expect(res.total_seeds).toBe(3);
    expect(res.urls).toHaveLength(1);
    expect(res.urls[0]!.seeds).toEqual([100, 250, 400]);
    expect(res.urls[0]!.seed_range).toEqual([100, 400]);
    expect(res.urls[0]!.seed_count).toBe(3);

    const payload = decodeTradeQuery(res.urls[0]!.url);
    expect(payload.query.stats[0]).toEqual({
      type: "count",
      value: { min: 1 },
      filters: [
        { id: "explicit.stat_3418580811|21", value: { min: 100, max: 100 } },
        { id: "explicit.stat_3418580811|21", value: { min: 250, max: 250 } },
        { id: "explicit.stat_3418580811|21", value: { min: 400, max: 400 } },
      ],
    });
  });

  it("chunks 75 seeds into 3 chunks of 30 / 30 / 15 by default", () => {
    const seeds = Array.from({ length: 75 }, (_, i) => 1000 + i);
    const res = buildTimelessSeedTradeUrls({
      jewel: "undying_hate",
      leader: "Tecrod",
      seeds,
    });
    expect(res.leader_stat_id).toBe("explicit.stat_3418580811|27");
    expect(res.total_seeds).toBe(75);
    expect(res.chunk_size).toBe(30);
    expect(res.urls.map((u) => [u.chunk, u.seed_count, u.seed_range])).toEqual([
      [1, 30, [1000, 1029]],
      [2, 30, [1030, 1059]],
      [3, 15, [1060, 1074]],
    ]);

    for (const chunk of res.urls) {
      const payload = decodeTradeQuery(chunk.url);
      expect(payload.query.name).toBe("Undying Hate");
      expect(payload.query.stats).toHaveLength(1);
      expect(payload.query.stats[0]!.type).toBe("count");
      expect(payload.query.stats[0]!.value).toEqual({ min: 1 });
      expect(payload.query.stats[0]!.filters).toEqual(
        chunk.seeds.map((seed) => ({
          id: "explicit.stat_3418580811|27",
          value: { min: seed, max: seed },
        })),
      );
    }
  });

  it("supports custom chunk_size and timeless_seeds on buildTrade2SearchUrl", () => {
    const custom = buildTimelessSeedTradeUrls({
      jewel: "heroic_tragedy",
      leader: "Olroth",
      seeds: [1, 2, 3, 4, 5],
      chunk_size: 2,
    });
    expect(custom.chunk_size).toBe(2);
    expect(custom.urls.map((u) => u.seed_count)).toEqual([2, 2, 1]);

    const direct = buildTrade2SearchUrl({
      timeless_seeds: {
        jewel: "undying_hate",
        leader: "Amanamu",
        seeds: [500, 501, 502],
        chunk_size: 2,
      },
    });
    expect(direct.warnings?.some((w) => w.includes("buildTimelessSeedTradeUrls"))).toBe(true);
    const payload = decodeTradeQuery(direct.url);
    expect(payload.query.name).toBe("Undying Hate");
    expect(payload.query.stats).toEqual([
      {
        type: "count",
        value: { min: 1 },
        filters: [
          { id: "explicit.stat_3418580811|24", value: { min: 500, max: 500 } },
          { id: "explicit.stat_3418580811|24", value: { min: 501, max: 501 } },
        ],
      },
    ]);
  });

  it("rejects invalid jewel, leader, empty seeds, and invalid chunk_size", () => {
    expect(() =>
      buildTimelessSeedTradeUrls({ jewel: "heroic_tragedy", leader: "Amanamu", seeds: [100] }),
    ).toThrow(/Unknown leader/i);
    expect(() =>
      buildTimelessSeedTradeUrls({ jewel: "undying_hate", leader: "Kurgal", seeds: [] }),
    ).toThrow(/non-empty/i);
    expect(() =>
      buildTimelessSeedTradeUrls({ jewel: "heroic_tragedy", leader: "Medved", seeds: [100], chunk_size: 0 }),
    ).toThrow(/positive integer/i);
  });
});
