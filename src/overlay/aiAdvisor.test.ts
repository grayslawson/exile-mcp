import { describe, expect, it, vi } from "vitest";
import {
  AiAdvisor,
  AI_ADVISOR_SYSTEM_PROMPT,
  buildAiContextPacket,
  computeAiCacheKey,
  parseAiVerdictJson,
  shouldAutoAdvise,
  type AiAdvisorInspectLike,
} from "./aiAdvisor.js";

const BASE_INSPECTION: AiAdvisorInspectLike = {
  item: {
    name: "Storm Stride",
    baseType: "Sekhema Sandals",
    itemClass: "Boots",
    rarity: "rare",
    ilvl: 82,
    quality: 20,
    sockets: 1,
    explicits: [
      "35% increased Movement Speed",
      "+92 to maximum Life",
      "+42% to Cold Resistance",
    ],
  },
  slots: { openPrefixes: 1, openSuffixes: 2 },
  price: {
    estimatedMinEx: 240,
    estimatedMaxEx: 420,
    estimatedMinDiv: 1.33,
    estimatedMaxDiv: 2.33,
    estimatedMinChaos: 80,
    estimatedMaxChaos: 140,
    tierBand: "great",
    pricingMethod: "heuristic_fallback",
  },
  midcraft: {
    recommended_action: "Exalted Slam prefix",
    next_step_hit_prob: 0.25,
    expected_remaining_exalted: 18,
  },
  pobCompare: {
    buildName: "Invoker_92",
    slot: "Boots",
    dps: { pct: 4.5 },
    ehp: { pct: 8.2 },
  },
};

describe("aiAdvisor helpers", () => {
  it("builds a compact context packet with no raw PoB XML and keeps token budget tight", () => {
    const packet = buildAiContextPacket(BASE_INSPECTION, {
      currentZone: "Sandspit",
      areaLevel: 82,
      mapTimerSec: 185,
      deathsPerMap: 0,
      divPerHour: 3.4,
      liquidDiv: 12.5,
    });
    const json = JSON.stringify(packet);
    expect(json).not.toContain("<PathOfBuilding");
    expect(json.length).toBeLessThan(1200);
    expect(packet.item.base).toBe("Sekhema Sandals");
    expect(packet.build?.dpsPct).toBe(4.5);
    expect(packet.session?.divPerHour).toBe(3.4);
  });

  it("enforces player-natural currency phrasing in the system prompt", () => {
    expect(AI_ADVISOR_SYSTEM_PROMPT).not.toMatch(/the Divine/i);
    expect(AI_ADVISOR_SYSTEM_PROMPT).not.toMatch(/against the Divine/i);
  });

  it("evaluates trigger policies accurately", () => {
    const cheap: AiAdvisorInspectLike = {
      ...BASE_INSPECTION,
      price: { ...BASE_INSPECTION.price, estimatedMinDiv: 0.05, estimatedMaxDiv: 0.2 },
      pobCompare: null,
      mapClear: null,
    };
    expect(shouldAutoAdvise("manual", BASE_INSPECTION)).toBe(false);
    expect(shouldAutoAdvise("auto_all", cheap)).toBe(true);
    expect(shouldAutoAdvise("auto_high_value", cheap)).toBe(false);
    expect(shouldAutoAdvise("auto_high_value", BASE_INSPECTION)).toBe(true);

    // PoB DPS upgrade triggers even if cheap
    expect(
      shouldAutoAdvise("auto_high_value", {
        ...cheap,
        pobCompare: { buildName: "Test", slot: "Boots", dps: { pct: 1.2 }, ehp: { pct: 0 } },
      }),
    ).toBe(true);

    // Bricked Waystone triggers even if cheap
    expect(
      shouldAutoAdvise("auto_high_value", {
        ...cheap,
        mapClear: { tier: 15, verdict: "brick", revives_available: 1, dangers: [] },
      }),
    ).toBe(true);

    // Explicit no_live_comps with null range must NOT trigger auto_high_value from stale heuristic price
    const noLive: AiAdvisorInspectLike = {
      ...BASE_INSPECTION,
      pobCompare: null,
      mapClear: null,
      liveComps: {
        estimatedMinEx: null,
        estimatedMaxEx: null,
        estimatedMinDiv: null,
        estimatedMaxDiv: null,
        tierBand: null,
        pricingMethod: "heuristic_fallback",
        priceStatus: "no_live_comps",
      },
    };
    expect(shouldAutoAdvise("auto_high_value", noLive)).toBe(false);
    const nullPacket = buildAiContextPacket(noLive);
    expect(nullPacket.pricing.minDiv).toBeNull();
    expect(nullPacket.pricing.maxDiv).toBeNull();
    expect(nullPacket.pricing.band).toBeNull();
    expect(nullPacket.pricing.priceStatus).toBe("no_live_comps");
  });

  it("parses strict JSON verdicts (including fenced JSON) and rejects invalid actions", () => {
    const meta = { provider: "ollama" as const, model: "llama3.2:3b", cached: false, generatedAt: "2026-01-01T00:00:00Z" };
    const good = parseAiVerdictJson(
      '```json\n{"action":"SELL","confidence":"high","headline":"List at 2 div","reasoning":"Strong 35% MS and Life roll.","nextStep":"Price in div"}\n```',
      meta,
    );
    expect(good?.action).toBe("SELL");
    expect(good?.confidence).toBe("high");
    expect(good?.headline).toBe("List at 2 div");

    expect(parseAiVerdictJson('{"action":"HACK","confidence":"high","headline":"x","reasoning":"y"}', meta)).toBeNull();
    expect(parseAiVerdictJson("not json at all", meta)).toBeNull();
  });

  it("computes deterministic cache keys insensitive to mod order", () => {
    const p1 = buildAiContextPacket(BASE_INSPECTION);
    const p2 = buildAiContextPacket({
      ...BASE_INSPECTION,
      item: { ...BASE_INSPECTION.item, explicits: [...BASE_INSPECTION.item.explicits].reverse() },
    });
    expect(computeAiCacheKey(p1, "m1")).toBe(computeAiCacheKey(p2, "m1"));
    expect(computeAiCacheKey(p1, "m1")).not.toBe(computeAiCacheKey(p1, "m2"));
  });
});

describe("AiAdvisor router & LRU cache", () => {
  it("routes MCP Sampling bridge first and caches verdicts for 10 minutes", async () => {
    let now = 1_000_000;
    const samplingBridge = vi.fn(async () =>
      JSON.stringify({
        action: "KEEP",
        confidence: "high",
        headline: "Equip for +4.5% DPS",
        reasoning: "Clear upgrade over current Boots.",
      }),
    );
    const fetchMock = vi.fn();

    const advisor = new AiAdvisor({
      samplingBridge,
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowImpl: () => now,
      config: { enabled: true },
    });

    const first = await advisor.advise(BASE_INSPECTION);
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.verdict.provider).toBe("sampling");
      expect(first.verdict.action).toBe("KEEP");
      expect(first.verdict.cached).toBe(false);
    }
    expect(fetchMock).not.toHaveBeenCalled();

    // Cached hit within 10 minutes
    now += 60_000;
    const second = await advisor.advise(BASE_INSPECTION);
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.verdict.cached).toBe(true);
    }
    expect(samplingBridge).toHaveBeenCalledTimes(1);

    // Expired after 10 minutes
    now += 11 * 60_000;
    const third = await advisor.advise(BASE_INSPECTION);
    expect(third.ok).toBe(true);
    if (third.ok) {
      expect(third.verdict.cached).toBe(false);
    }
    expect(samplingBridge).toHaveBeenCalledTimes(2);
  });

  it("falls through Ollama -> OpenAI-compat -> Anthropic and never leaks API keys", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      calls.push(url);
      if (url.includes("11434")) {
        return new Response("down", { status: 503 });
      }
      if (url.includes("openai.example")) {
        return new Response(JSON.stringify({ choices: [{ message: { content: "bad" } }] }), { status: 200 });
      }
      if (url.includes("anthropic")) {
        return new Response(
          JSON.stringify({
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  action: "CRAFT",
                  confidence: "medium",
                  headline: "Slam open prefix",
                  reasoning: "Open prefix offers strong upside.",
                }),
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("nope", { status: 404 });
    });

    const advisor = new AiAdvisor({
      fetchImpl: fetchMock as unknown as typeof fetch,
      config: {
        enabled: true,
        ollamaUrl: "http://127.0.0.1:11434/api/chat",
        openAiUrl: "https://openai.example/v1/chat/completions",
        openAiApiKey: "sk-secret-openai",
        anthropicApiKey: "sk-ant-secret",
      },
    });

    const pub = advisor.getPublicConfig();
    expect(pub.hasOpenAiKey).toBe(true);
    expect(pub.hasAnthropicKey).toBe(true);
    expect(JSON.stringify(pub)).not.toContain("sk-secret-openai");
    expect(JSON.stringify(pub)).not.toContain("sk-ant-secret");

    const res = await advisor.advise(BASE_INSPECTION);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.verdict.provider).toBe("anthropic");
      expect(res.verdict.action).toBe("CRAFT");
    }
    expect(calls).toHaveLength(3);
  });

  it("refuses non-loopback Ollama URLs in updateConfig", () => {
    const advisor = new AiAdvisor({ config: { ollamaUrl: "http://127.0.0.1:11434/api/chat" } });
    const updated = advisor.updateConfig({ ollamaUrl: "https://evil.example/api/chat" });
    expect(updated.ollamaUrl).toBe("http://127.0.0.1:11434/api/chat");
  });
});
