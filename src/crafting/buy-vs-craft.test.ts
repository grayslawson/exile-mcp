import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import { computeCraftPlan } from "./mdp.js";

async function callCraftPlan(args: Record<string, unknown>) {
  const handle = createExileMcpMcpHandler();
  const res = await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "poe2_craft_plan", arguments: args },
  });
  return (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
}

const BANNED_GLOSSARY_RE = /\bthe Divine\b|\bagainst the Divine\b|(?<!\w)Divines\b/;
const REMOVED_POE1_RE =
  /Omen of Corruption|Omen of Recombination|Expedition Recombinator|Orb of Alteration|Orb of Scouring|Orb of Regret|Chromatic Orb|Blessed Orb|Crafting Bench/i;

describe("Sanguar Thread ilvl <= 35 35% MS boots path (calibration #6)", () => {
  it("plans a valid Sanguar Thread + Essence of Hysteria path for ilvl 35 boots seeking 35% MS + Fire Resistance", async () => {
    const plan = await callCraftPlan({
      base: "Boots (INT)",
      ilvl: 35,
      targets: ["35% increased Movement Speed", "Fire Resistance"],
      include_forgemarks: true,
    });

    expect(plan.reachable).toBe(true);
    expect(plan.validation).toMatchObject({ verdict: "valid", blocked: 0, unrecognized: 0 });
    expect(plan.mechanics_used).toEqual(
      expect.arrayContaining(["sanguar_upgrade", "essence_rare_replace", "omen_crystallisation"]),
    );

    const steps = plan.steps as Array<{ action: string; target?: string; notes?: string }>;
    expect(steps.some((s) => /Sanguar Thread/i.test(s.action) && /35% increased Movement Speed/i.test(s.target ?? ""))).toBe(true);
    expect(steps.some((s) => /Essence of Hysteria/i.test(s.action) && /Omen of Sinistral Crystallisation/i.test(s.action))).toBe(true);

    const raw = JSON.stringify(plan);
    expect(raw).toMatch(/sanguar\s+thread/i);
    expect(raw).toMatch(/Varric's Reforging Bench/i);
    expect(raw).toMatch(/Greater Essence of Insulation/i);
    expect(raw).not.toMatch(BANNED_GLOSSARY_RE);
    expect(raw).not.toMatch(REMOVED_POE1_RE);
    expect(typeof plan.expected_cost_exalted).toBe("number");
    expect(plan.expected_cost_exalted as number).toBeGreaterThan(0);
  });

  it("picks Omen of Dextral Crystallisation to protect a prefix target on ilvl 35 boots", () => {
    const pool = resolveBundledModPool("Boots (INT)")!;
    const plan = computeCraftPlan({
      pool,
      ilvl: 35,
      targets: ["35% increased Movement Speed", "maximum Life"],
      includeForgemarks: true,
      includeEssences: true,
    });

    expect(plan.reachable).toBe(true);
    expect(plan.steps.some((s) => /Omen of Dextral Crystallisation \+ Essence of Hysteria/i.test(s.action))).toBe(true);
    expect(plan.steps.some((s) => /Sanguar Thread/i.test(s.action))).toBe(true);
  });

  it("respects include_forgemarks: false while hinting at the Sanguar Thread budget path", () => {
    const pool = resolveBundledModPool("Boots (INT)")!;
    const plan = computeCraftPlan({
      pool,
      ilvl: 35,
      targets: ["35% increased Movement Speed", "Fire Resistance"],
      includeForgemarks: false,
    });

    expect(plan.reachable).toBe(false);
    expect(plan.expected_cost_exalted).toBeNull();
    expect(plan.unreachable_targets?.[0]?.reason).toMatch(/Sanguar Thread/i);
    expect(plan.unreachable_targets?.[0]?.reason).toMatch(/include_forgemarks:\s*true/i);
  });

  it("does not apply Sanguar Thread above ilvl 35", () => {
    const pool = resolveBundledModPool("Boots (INT)")!;
    const plan = computeCraftPlan({
      pool,
      ilvl: 50,
      targets: ["35% increased Movement Speed", "Fire Resistance"],
      includeForgemarks: true,
    });

    expect(plan.reachable).toBe(false);
    expect(plan.expected_cost_exalted).toBeNull();
  });

  it("propagates caller upgradingForgemarkEx price override into the Sanguar Thread step", () => {
    const pool = resolveBundledModPool("Boots (INT)")!;
    const plan = computeCraftPlan({
      pool,
      ilvl: 35,
      targets: ["35% increased Movement Speed", "Fire Resistance"],
      includeForgemarks: true,
      prices: { upgradingForgemarkEx: 90, baseEx: 1 } as never,
    });

    const sanguarStep = plan.steps.find((s) => /Sanguar Thread/i.test(s.action));
    expect(sanguarStep?.cost_exalted).toBe(90);
    expect(plan.prices_used?.upgradingForgemarkEx).toBe(90);
  });
});

describe("Buy-vs-craft verdict (calibration #7 & #8)", () => {
  it("recommends buy_instead_of_craft for mid-tier 40 ex boots (calibration #7)", async () => {
    const plan = await callCraftPlan({
      base: "Boots (DEX/INT)",
      ilvl: 82,
      targets: ["30% increased Movement Speed", "T2 Life", "T2 Fire Resistance"],
      buy_exalted: 40,
    });

    expect(plan.reachable).toBe(true);
    expect(plan.trade_vs_craft).toBe("BUY");
    expect(plan.recommendation).toBe("buy");
    expect(plan.shouldBuy).toBe(true);

    const verdict = plan.buy_instead_of_craft as Record<string, unknown>;
    expect(verdict.verdict).toBe("buy_instead_of_craft");
    expect(verdict.recommendation).toBe("buy");
    expect(verdict.shouldBuy).toBe(true);
    expect(verdict.buy_exalted).toBe(40);
    expect(verdict.craft_ev_exalted).toBe(plan.expected_cost_exalted);
    expect(verdict.cost_ratio as number).toBeGreaterThan(1.15);
    expect(verdict.savings_exalted as number).toBeGreaterThan(0);
    expect(String(verdict.note)).toMatch(/mid-tier items are usually cheaper to buy outright/i);

    expect(String(plan.recommended_strategy)).toMatch(/^BUY INSTEAD OF CRAFT/i);
    const raw = JSON.stringify(plan);
    expect(raw).not.toMatch(BANNED_GLOSSARY_RE);
    expect(raw).not.toMatch(REMOVED_POE1_RE);
  });

  it("recommends buy_instead_of_craft for mid-tier 60 ex ring (calibration #8)", async () => {
    const plan = await callCraftPlan({
      base: "Rings",
      ilvl: 82,
      targets: ["T1 Life", "T2 Fire Resistance", "T2 Cold Resistance"],
      buy_exalted: 60,
    });

    expect(plan.reachable).toBe(true);
    expect(plan.trade_vs_craft).toBe("BUY");
    expect(plan.recommendation).toBe("buy");
    expect(plan.shouldBuy).toBe(true);

    const verdict = plan.buy_instead_of_craft as Record<string, unknown>;
    expect(verdict.verdict).toBe("buy_instead_of_craft");
    expect(verdict.buy_exalted).toBe(60);
    expect(verdict.cost_ratio as number).toBeGreaterThan(5);
    expect(verdict.savings_exalted as number).toBeGreaterThan(0);

    expect(String(plan.recommended_strategy)).toMatch(/^BUY INSTEAD OF CRAFT/i);
    const raw = JSON.stringify(plan);
    expect(raw).not.toMatch(BANNED_GLOSSARY_RE);
    expect(raw).not.toMatch(REMOVED_POE1_RE);
  });

  it("still recommends craft when expensive/mirror-tier buy price far exceeds craft EV", () => {
    const pool = resolveBundledModPool("Rings")!;
    const plan = computeCraftPlan({
      pool,
      ilvl: 82,
      targets: ["T1 Life", "T2 Fire Resistance", "T2 Cold Resistance"],
      buy_exalted: 50_000,
      sims: 400,
    });

    expect(plan.reachable).toBe(true);
    expect(plan.trade_vs_craft).toBe("CRAFT");
    expect(plan.recommendation).toBe("craft");
    expect(plan.shouldBuy).toBe(false);
    expect(plan.buy_instead_of_craft?.verdict).toBe("craft");
    expect(plan.buy_instead_of_craft?.recommendation).toBe("craft");
    expect(plan.buy_instead_of_craft?.shouldBuy).toBe(false);
    expect(plan.buy_instead_of_craft?.savings_exalted).toBeGreaterThan(0);
    expect(plan.recommended_strategy).not.toMatch(/^BUY INSTEAD OF CRAFT/i);
  });

  it("marks borderline when buy price is within 15% of craft EV", () => {
    const pool = resolveBundledModPool("Boots (DEX/INT)")!;
    const baseline = computeCraftPlan({
      pool,
      ilvl: 82,
      targets: ["30% increased Movement Speed", "T2 Life", "T2 Fire Resistance"],
      sims: 400,
    });
    const plan = computeCraftPlan({
      pool,
      ilvl: 82,
      targets: ["30% increased Movement Speed", "T2 Life", "T2 Fire Resistance"],
      buy_exalted: baseline.expected_cost_exalted,
      sims: 400,
    });

    expect(plan.trade_vs_craft).toBe("BORDERLINE");
    expect(plan.recommendation).toBe("borderline");
    expect(plan.shouldBuy).toBe(false);
    expect(plan.buy_instead_of_craft?.verdict).toBe("borderline");
  });

  it("omits buy_instead_of_craft when no buy price is supplied", () => {
    const pool = resolveBundledModPool("Rings")!;
    const plan = computeCraftPlan({
      pool,
      ilvl: 82,
      targets: ["T1 Life", "T2 Fire Resistance"],
      sims: 300,
    });

    expect(plan.trade_vs_craft).toBe("UNPRICED");
    expect(plan.buy_instead_of_craft).toBeUndefined();
    expect(plan.recommendation).toBeUndefined();
  });

  it("returns buy_instead_of_craft on unreachable targets when buy_exalted is provided", () => {
    const pool = resolveBundledModPool("Rings")!;
    const plan = computeCraftPlan({
      pool,
      ilvl: 10,
      targets: ["T1 maximum Life"],
      buy_exalted: 50,
    });

    expect(plan.reachable).toBe(false);
    expect(plan.trade_vs_craft).toBe("BUY");
    expect(plan.recommendation).toBe("buy");
    expect(plan.shouldBuy).toBe(true);
    expect(plan.buy_instead_of_craft?.verdict).toBe("buy_instead_of_craft");
    expect(plan.buy_instead_of_craft?.craft_ev_exalted).toBeNull();
  });
});
