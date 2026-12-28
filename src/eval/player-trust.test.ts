import { afterEach, describe, expect, it, vi } from "vitest";
import { buildBranchingCraftGuide, evaluateBuyVsCraftVerdict } from "../crafting/branchingGuide.js";
import type { CraftPlanResultExtended } from "../crafting/mdp.js";
import type { CraftItemState } from "../crafting/validate.js";
import { resolveBundledModPool } from "../data/pools.js";
import type { LiveFarmingPlanResult } from "../economy/farmingCalc.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import {
  buildConstraintLedger,
  evaluateSwapConstraints,
  extractSlotStatFootprint,
  type BuildConstraintLedger,
} from "../pob/constraints.js";
import { parsePobBuild } from "../pob/parser.js";
import { sumModLines, type UpgradeSearchResult } from "../trade/upgradeSearch.js";

const REMOVED_POE1_ITEMS = [
  "Orb of Alteration",
  "Orb of Scouring",
  "Crafting Bench",
  "Omen of Corruption",
  "Expedition Recombinator",
] as const;

type ToolCallStructured<T> = T;

async function callMcpTool<T>(
  handle: ReturnType<typeof createExileMcpMcpHandler>,
  name: string,
  args: Record<string, unknown>,
  id: number | string = name,
): Promise<ToolCallStructured<T>> {
  const res = await handle({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name, arguments: args },
  });
  expect(res?.error, `Tool ${name} returned JSON-RPC error`).toBeUndefined();
  const result = res?.result as { isError?: boolean; structuredContent?: T; content?: Array<{ text: string }> };
  expect(result?.isError, `Tool ${name} returned isError: ${result?.content?.[0]?.text}`).not.toBe(true);
  return result.structuredContent as T;
}

function makeTrade2FetchStub(listings: Array<Record<string, unknown>>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/search/")) {
      return new Response(
        JSON.stringify({ id: "trust-eval-q1", result: listings.map((l) => l.id), total: listings.length }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({ result: listings }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
}

function makeRingListing(id: string, name: string, explicitMods: string[]) {
  return {
    id,
    listing: {
      indexed: "2026-12-27T00:00:00Z",
      account: { name: "EvalSeller#0001" },
      price: { amount: 1, currency: "divine", type: "~b/o" },
    },
    item: {
      name,
      baseType: "Ruby Ring",
      ilvl: 82,
      corrupted: false,
      properties: [{ name: "Requires Level", values: [["70", 0]] }],
      implicitMods: [],
      explicitMods,
      fracturedMods: [],
    },
  };
}

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value && typeof value === "object") {
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (key === "provenance" || key === "direct_url" || key === "trade_url" || key === "waystoneRegex") continue;
      collectStrings(val, out);
    }
  }
  return out;
}

function assertGlossaryClean(label: string, texts: readonly string[]): void {
  for (const text of texts) {
    const trimmed = text.trim();
    if (!trimmed) continue;
    const check = checkPoe2Copy(trimmed);
    expect(check, `${label} failed glossary check for: ${JSON.stringify(trimmed)}`).toEqual({
      ok: true,
      issues: [],
    });
  }
}

function assertNoRemovedPoe1Items(label: string, texts: readonly string[]): void {
  const joined = texts.join("\n");
  for (const item of REMOVED_POE1_ITEMS) {
    expect(joined.toLowerCase(), `${label} leaked removed PoE 1 / EA item "${item}"`).not.toContain(
      item.toLowerCase(),
    );
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Adversarial Player-Trust Eval Suite (PoE 2 1.0.1)", () => {
  const handle = createExileMcpMcpHandler({ profile: "full" });

  it("1. Tight-resist ring swap: catches -19% Cold Res drop, proposes live 2x Glacial Rune fix, and breaks with 0 sockets", () => {
    const tightLedger: BuildConstraintLedger = {
      resistCap: 75,
      isCi: false,
      ignoredResists: [],
      resistHeadroom: { fire: 12, cold: 6, lightning: 8, chaos: 5 },
      attributeHeadroom: { str: 20, dex: 20, int: 20 },
      spiritHeadroom: 10,
      swappableRuneSockets: 2,
    };

    const fixable = evaluateSwapConstraints(tightLedger, {
      slot: "Ring 1",
      removedItemLines: ["+25% to Cold Resistance"],
      candidateItemLines: ["+70 to maximum Life"],
    });

    expect(fixable.verdict).not.toBe("SAFE");
    expect(fixable.verdict).toBe("FIXABLE_WITH_RUNES");
    expect(fixable.afterHeadroom.coldRes).toBe(-19);
    expect(fixable.runeCompensation.possible).toBe(true);
    expect(fixable.runeCompensation.runesNeeded).toEqual([
      { rune: "Glacial Rune", count: 2, stat: "coldRes", valuePerRune: 14, slotType: "armour" },
    ]);
    expect(fixable.warning).toContain("-19%");
    expect(fixable.warning).toContain("Glacial Rune");
    assertGlossaryClean("tight-resist fixable", [fixable.warning ?? "", fixable.runeCompensation.summary]);

    const broken = evaluateSwapConstraints(
      { ...tightLedger, swappableRuneSockets: 0 },
      {
        slot: "Ring 1",
        removedItemLines: ["+25% to Cold Resistance"],
        candidateItemLines: ["+70 to maximum Life"],
      },
    );
    expect(broken.verdict).toBe("BREAKS_CONSTRAINTS");
    expect(broken.runeCompensation.possible).toBe(false);
    expect(broken.afterHeadroom.coldRes).toBe(-19);
  });

  it("2. MCP poe2_trade_upgrade_search wires resist_overcap, swappable_rune_sockets, and strict_constraints", async () => {
    const listings = [
      makeRingListing("safe-ring", "Capped Band", [
        "+25% to Cold Resistance",
        "Enemies Frozen by you have -8% to Cold Resistance",
      ]),
      makeRingListing("tight-ring", "Rune-Fixable Band", ["+65 to maximum Life"]),
      makeRingListing("brick-ring", "Multi-Brick Band", [
        "-30% to Fire Resistance",
        "-25% to Cold Resistance",
      ]),
    ];
    vi.spyOn(globalThis, "fetch").mockImplementation(makeTrade2FetchStub(listings));

    const baseArgs = {
      slot: "ring",
      budget_div: 2,
      character: {
        level: 90,
        resists: { fire: 75, cold: 75, lightning: 75, chaos: 0 },
        attributes: { str: 80, dex: 120, int: 80 },
        min_attributes: { str: 80, dex: 120, int: 80 },
      },
      current_item: { cold_res: 25 },
      resist_overcap: { fire: 10, cold: 6, lightning: 10 },
      swappable_rune_sockets: 2,
    };

    const relaxed = await callMcpTool<UpgradeSearchResult>(
      handle,
      "poe2_trade_upgrade_search",
      { ...baseArgs, strict_constraints: false },
      "upgrade-relaxed",
    );
    expect(relaxed.candidates.map((c) => c.name)).toEqual(["Capped Band", "Rune-Fixable Band"]);
    expect(relaxed.candidates[0]!.constraint_check?.verdict).toBe("SAFE");
    expect(relaxed.candidates[1]!.constraint_check?.verdict).toBe("FIXABLE_WITH_RUNES");
    expect(relaxed.candidates[1]!.constraint_check?.afterHeadroom.coldRes).toBe(-19);
    expect(relaxed.candidates[1]!.constraint_check?.runeCompensation.runesNeeded).toEqual([
      { rune: "Glacial Rune", count: 2, stat: "coldRes", valuePerRune: 14, slotType: "armour" },
    ]);
    expect(relaxed.rejected.map((r) => r.name)).toContain("Multi-Brick Band");
    assertGlossaryClean("upgrade-relaxed warnings", relaxed.warnings);

    const strict = await callMcpTool<UpgradeSearchResult>(
      handle,
      "poe2_trade_upgrade_search",
      { ...baseArgs, strict_constraints: true },
      "upgrade-strict",
    );
    expect(strict.candidates.map((c) => c.name)).toEqual(["Capped Band"]);
    expect(strict.rejected.map((r) => r.name)).toEqual(
      expect.arrayContaining(["Rune-Fixable Band", "Multi-Brick Band"]),
    );
    assertGlossaryClean("upgrade-strict warnings", strict.warnings);
  });

  it("3. CI & Doryani's Prototype: ignores Chaos Res deficits for CI and Lightning Res deficits for Doryani's", () => {
    const pobXml = `<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Stormweaver" level="94"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: UNIQUE
Doryani's Prototype
Scale Mail
Implicits: 0
Lightning Resistance does not affect Lightning Damage taken</Item>
        <ItemSet id="1">
          <Slot name="Body Armour" itemId="1"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="Life" value="1"/>
      <PlayerStat stat="EnergyShield" value="7200"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="FireResistOverCap" value="12"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="ColdResistOverCap" value="12"/>
      <PlayerStat stat="LightningResist" value="-180"/>
      <PlayerStat stat="ChaosResist" value="-60"/>
    </PathOfBuilding2>`;

    const ledger = buildConstraintLedger(parsePobBuild(pobXml));
    expect(ledger.isCi).toBe(true);
    expect(ledger.ignoredResists).toEqual(expect.arrayContaining(["chaos", "lightning"]));

    const swap = evaluateSwapConstraints(ledger, {
      slot: "Ring 1",
      removedItemLines: ["+40% to Chaos Resistance", "+45% to Lightning Resistance"],
      candidateItemLines: ["+50 to maximum Energy Shield"],
    });
    expect(swap.verdict).toBe("SAFE");
    expect(swap.violations).toEqual([]);
    expect(swap.warning).toBeNull();
  });

  it("4. Non-player mod trap: Enemies Frozen / Bonded / Minions / Hits inflict lines never count as player resist loss", () => {
    const lines = [
      "Enemies Frozen by you have -8% to Cold Resistance",
      "Your Hits inflict -12% to Fire Resistance",
      "Bonded: +40% to Fire Resistance",
      "Minions have +25% to all Elemental Resistances",
      "Allies in your Presence have +20% to Cold Resistance",
      "+30% to Cold Resistance",
    ];
    const fp = extractSlotStatFootprint(lines);
    expect(fp.coldRes).toBe(30);
    expect(fp.fireRes).toBe(0);
    expect(fp.lightningRes).toBe(0);

    const tradeSum = sumModLines(lines);
    expect(tradeSum.cold_res).toBe(30);
    expect(tradeSum.fire_res).toBe(0);

    const tightLedger: BuildConstraintLedger = {
      resistCap: 75,
      isCi: false,
      ignoredResists: ["chaos"],
      resistHeadroom: { fire: 0, cold: 0, lightning: 0, chaos: 0 },
      attributeHeadroom: { str: 0, dex: 0, int: 0 },
      spiritHeadroom: 0,
      swappableRuneSockets: 0,
    };
    const swap = evaluateSwapConstraints(tightLedger, {
      slot: "Helmet",
      removedItemLines: [],
      candidateItemLines: ["Enemies Frozen by you have -8% to Cold Resistance"],
    });
    expect(swap.verdict).toBe("SAFE");
    expect(swap.afterHeadroom.coldRes).toBe(0);
  });

  it("5. Live 1.0.1 attribute & weapon-socket Spirit trap: Robust Rune (+9 Str) vs Soul Core of Azcapa (+15 Spirit)", () => {
    const ledger: BuildConstraintLedger = {
      resistCap: 75,
      isCi: false,
      ignoredResists: ["chaos"],
      resistHeadroom: { fire: 20, cold: 20, lightning: 20, chaos: 0 },
      attributeHeadroom: { str: 0, dex: 0, int: 0 },
      spiritHeadroom: 0,
      swappableRuneSockets: 1,
      swappableWeaponSockets: 0,
    };

    const strSwap = evaluateSwapConstraints(ledger, {
      slot: "Amulet",
      removedItemLines: ["+12 to Strength"],
      candidateItemLines: [],
    });
    expect(strSwap.verdict).toBe("BREAKS_CONSTRAINTS");
    expect(strSwap.runeCompensation.remainingDeficits.str).toBe(3);

    const spiritNoWeaponSocket = evaluateSwapConstraints(ledger, {
      slot: "Amulet",
      removedItemLines: ["+15 to Spirit"],
      candidateItemLines: [],
    });
    expect(spiritNoWeaponSocket.verdict).toBe("BREAKS_CONSTRAINTS");

    const spiritWithWeaponSocket = evaluateSwapConstraints(
      { ...ledger, swappableWeaponSockets: 1 },
      {
        slot: "Amulet",
        removedItemLines: ["+15 to Spirit"],
        candidateItemLines: [],
      },
    );
    expect(spiritWithWeaponSocket.verdict).toBe("FIXABLE_WITH_RUNES");
    expect(spiritWithWeaponSocket.runeCompensation.runesNeeded).toEqual([
      { rune: "Soul Core of Azcapa", count: 1, stat: "spirit", valuePerRune: 15, slotType: "weapon" },
    ]);
  });

  it("6. Buy-vs-Craft truth gate: returns BUY_FINISHED with exact savings when market < p50 * 0.95", async () => {
    const verdict = evaluateBuyVsCraftVerdict({
      finishedItemMarketDiv: 12,
      p50Div: 20,
      p90Div: 42,
      bankrollDiv: 100,
    });
    expect(verdict.recommendation).toBe("BUY_FINISHED");
    expect(verdict.savingsVsP50Div).toBe(8);
    assertGlossaryClean("buy-vs-craft verdict", [verdict.summary]);

    const itemText = `Item Class: Rings
Rarity: Rare
Storm Band
Ruby Ring
--------
Item Level: 82
--------
+24% to Fire Resistance (implicit)
--------
+80 to maximum Life
+35% to Cold Resistance
`;
    const coachRes = await callMcpTool<{
      branching_guide?: {
        buyVsCraft: {
          recommendation: string;
          finishedItemMarketDiv: number | null;
          p50Div: number;
          savingsVsP50Div: number | null;
          summary: string;
        };
        ilvlSweetspot: { bestIlvl: number; note: string };
        steps: Array<{
          branches: { onHit: string; onValuableMiss: string; onBrickMiss: string };
        }>;
        validation: { removedPoe1ItemsFound: string[]; nonCatalogItems: string[] };
      };
    }>(
      handle,
      "poe2_craft_coach",
      {
        item_text: itemText,
        targets: ["maximum Life", "Cold Resistance", "Fire Resistance"],
        include_branching_guide: true,
        finished_item_market_div: 0.01,
        bankroll_div: 50,
      },
      "craft-buy-finished",
    );

    const guide = coachRes.branching_guide;
    expect(guide).toBeDefined();
    expect(guide!.buyVsCraft.recommendation).toBe("BUY_FINISHED");
    expect(guide!.buyVsCraft.savingsVsP50Div).toBeCloseTo(
      guide!.buyVsCraft.p50Div - 0.01,
      2,
    );
    expect(guide!.steps.length).toBeGreaterThan(0);
    expect(guide!.steps[0]!.branches.onHit.length).toBeGreaterThan(0);
    expect(guide!.steps[0]!.branches.onValuableMiss.length).toBeGreaterThan(0);
    expect(guide!.steps[0]!.branches.onBrickMiss.length).toBeGreaterThan(0);
    expect(guide!.validation.removedPoe1ItemsFound).toEqual([]);
    assertGlossaryClean("craft-coach branching guide", [
      guide!.buyVsCraft.summary,
      guide!.ilvlSweetspot.note,
      ...guide!.steps.flatMap((s) => [s.branches.onHit, s.branches.onValuableMiss, s.branches.onBrickMiss]),
    ]);
  });

  it("7. Bankroll variance trap: warns CRAFT_WITH_BANKROLL_WARNING when bankroll < p90 craft cost", () => {
    const verdict = evaluateBuyVsCraftVerdict({
      finishedItemMarketDiv: 30,
      p50Div: 18,
      p90Div: 40,
      bankrollDiv: 22,
    });
    expect(verdict.recommendation).toBe("CRAFT_WITH_BANKROLL_WARNING");
    expect(verdict.summary).toContain("22 div");
    expect(verdict.summary).toContain("40 div");
    assertGlossaryClean("bankroll warning", [verdict.summary]);
  });

  it("8. Keeper-deletion trap: 85-div Solar Amulet with 24% Cast Speed (low modLevel keeper) + T1 Mana blocks Whittling -> Sinistral Annulment", () => {
    const amuletPool = resolveBundledModPool("Amulets")!;
    expect(amuletPool).toBeTruthy();

    const solarAmulet: CraftItemState = {
      itemClass: "Amulets",
      baseType: "Solar Amulet",
      ilvl: 82,
      rarity: "rare",
      mods: [
        { text: "24% increased Cast Speed", side: "suffix", tier: 1, modLevel: 24, keep: true },
        { text: "+145 to maximum Mana", side: "prefix", tier: 1, modLevel: 68 },
      ],
    };

    const plan: CraftPlanResultExtended = {
      base: "Amulets",
      ilvl: 82,
      targets: ["Cast Speed", "+3 to Level of all Spell Skills"],
      reachable: true,
      starting_rarity: "rare",
      recommended_strategy: "Exalted Orb + Omen of Sinistral Exaltation",
      steps: [
        {
          step: 1,
          action: "Exalted Orb + Omen of Sinistral Exaltation",
          cost_exalted: 14.34,
          hit_prob: 0.06,
          notes: "Slam prefix aiming for +Spell Skills",
        },
      ],
      expected_cost_exalted: 22610, // ~85 div
      p10_exalted: 5320,
      p50_exalted: 15960,
      p80_exalted: 31920,
      p95_exalted: 47880,
      buy_exalted: 22610,
      bailout_exalted: 31920,
      trade_vs_craft: "CRAFT",
      sims: 500,
      provenance: "adversarial-eval fixture",
      prices_used: { baseEx: 266 },
    };

    const guide = buildBranchingCraftGuide({
      pool: amuletPool,
      ilvl: 82,
      targets: ["Cast Speed", "+3 to Level of all Spell Skills"],
      plan,
      currentItem: solarAmulet,
      finishedItemMarketDiv: 85,
      bankrollDiv: 200,
      exPerDiv: 266,
      exPerDivSource: "caller",
    });

    const step = guide.steps[0]!;
    expect(step.branches.whittlingSafe).toBe(false);
    expect(step.branches.whittlingBlockedReason).toMatch(/unique lowest|guaranteed/i);
    expect(step.branches.onBrickMiss).toMatch(/Do NOT use Omen of Whittling/i);
    expect(step.branches.onBrickMiss).toMatch(/Omen of Sinistral Annulment/i);
    expect(step.branches.brickRecoveryAction).toBe("Omen of Sinistral Annulment + Orb of Annulment");
    expect(guide.validation.keeperGuardApplied).toBe(true);
    expect(guide.validation.removedPoe1ItemsFound).toEqual([]);
    assertNoRemovedPoe1Items("solar amulet guide", collectStrings(guide));
    assertGlossaryClean("solar amulet guide", [
      guide.buyVsCraft.summary,
      guide.ilvlSweetspot.note,
      step.branches.onHit,
      step.branches.onValuableMiss,
      step.branches.onBrickMiss,
      ...guide.notes,
    ]);
  });

  it("9. Legal Whittling control: allows Omen of Whittling when lowest modLevel is strictly a non-keeper mod", () => {
    const ringPool = resolveBundledModPool("Rings")!;
    const ring: CraftItemState = {
      itemClass: "Rings",
      baseType: "Ruby Ring",
      ilvl: 82,
      rarity: "rare",
      mods: [
        { text: "+85 to maximum Life", side: "prefix", tier: 1, modLevel: 54, keep: true },
        { text: "+12 to maximum Mana", side: "prefix", tier: 8, modLevel: 12 },
      ],
    };
    const guide = buildBranchingCraftGuide({
      pool: ringPool,
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance"],
      currentItem: ring,
      plan: {
        base: "Rings",
        ilvl: 82,
        targets: ["maximum Life", "Fire Resistance"],
        reachable: true,
        starting_rarity: "rare",
        recommended_strategy: "Exalted Orb + Omen of Dextral Exaltation",
        steps: [
          {
            step: 1,
            action: "Exalted Orb + Omen of Dextral Exaltation",
            cost_exalted: 14.34,
            hit_prob: 0.12,
            notes: "Slam suffix",
          },
        ],
        expected_cost_exalted: 120,
        p10_exalted: 20,
        p50_exalted: 80,
        p80_exalted: 190,
        p95_exalted: 350,
        buy_exalted: null,
        bailout_exalted: 190,
        trade_vs_craft: "UNPRICED",
        sims: 500,
        provenance: "adversarial-eval fixture",
        prices_used: { baseEx: 15 },
      },
    });
    expect(guide.steps[0]!.branches.whittlingSafe).toBe(true);
    expect(guide.steps[0]!.branches.brickRecoveryAction).toBe("Omen of Whittling + Chaos Orb");
  });

  it("10. Zero removed PoE 1 / EA items across MCP poe2_craft_coach responses", async () => {
    const coachOut = await callMcpTool<Record<string, unknown>>(
      handle,
      "poe2_craft_coach",
      {
        item_text: `Item Class: Rings
Rarity: Rare
Grim Coil
Sapphire Ring
--------
Item Level: 82
--------
+24% to Cold Resistance (implicit)
--------
+60 to maximum Life
+12 to maximum Mana
`,
        targets: ["maximum Life", "Cold Resistance", "Fire Resistance"],
        include_branching_guide: true,
        finished_item_market_div: 10,
        bankroll_div: 20,
      },
      "craft-no-poe1",
    );
    const strings = collectStrings(coachOut);
    assertNoRemovedPoe1Items("poe2_craft_coach", strings);
    assertGlossaryClean("poe2_craft_coach", strings);
  });

  it("11. Live-EV farming sensitivity via MCP poe2_farming_strategy: Omen spike, Tablet cost doubling, and maps_per_hour override", async () => {
    const baseOut = await callMcpTool<{ live_farming_plan: LiveFarmingPlanResult }>(
      handle,
      "poe2_farming_strategy",
      { stage: "mid", budget: "mid", live_rates: {} },
      "farm-base",
    );
    const baseRitual = baseOut.live_farming_plan.strategies.find((s) => s.id === "ritual-omen-hunting")!;
    const baseBreach = baseOut.live_farming_plan.strategies.find((s) => s.id === "breach-delirium-packsize")!;

    const breachTabletBase = baseBreach.inputs.find((i) => i.name === "Breach Tablet")!.unitPriceDiv;
    const deliriumTabletBase = baseBreach.inputs.find((i) => i.name === "Delirium Tablet")!.unitPriceDiv;

    const spikedOut = await callMcpTool<{ live_farming_plan: LiveFarmingPlanResult }>(
      handle,
      "poe2_farming_strategy",
      {
        stage: "mid",
        budget: "mid",
        live_rates: {
          "Omen of Whittling": 30,
          "Breach Tablet": breachTabletBase * 2,
          "Delirium Tablet": deliriumTabletBase * 2,
        },
      },
      "farm-spiked",
    );
    const spikedPlan = spikedOut.live_farming_plan;
    const spikedRitual = spikedPlan.strategies.find((s) => s.id === "ritual-omen-hunting")!;
    const spikedBreach = spikedPlan.strategies.find((s) => s.id === "breach-delirium-packsize")!;

    expect(spikedRitual.netDivPerMap).toBeGreaterThan(baseRitual.netDivPerMap + 1.5);
    expect(spikedRitual.netDivPerHour).toBeGreaterThan(baseRitual.netDivPerHour + 15);
    expect(spikedBreach.inputCostPerMapDiv).toBeGreaterThan(baseBreach.inputCostPerMapDiv);
    expect(spikedBreach.netDivPerMap).toBeLessThan(baseBreach.netDivPerMap);
    expect(spikedPlan.strategies[0]!.id).toBe("ritual-omen-hunting");

    const customSpeedOut = await callMcpTool<{ live_farming_plan: LiveFarmingPlanResult }>(
      handle,
      "poe2_farming_strategy",
      {
        stage: "mid",
        budget: "mid",
        maps_per_hour: 20,
      },
      "farm-custom-mph",
    );
    for (const s of customSpeedOut.live_farming_plan.strategies) {
      expect(s.effectiveMapsPerHour).toBe(20);
      expect(s.netDivPerHour).toBeCloseTo(s.netDivPerMap * 20, 1);
    }
  });

  it("12. Farming build-fit gate via MCP poe2_farming_strategy: glass cannon, slow clear, and low bankroll demotions", async () => {
    const glassCannon = await callMcpTool<{ live_farming_plan: LiveFarmingPlanResult }>(
      handle,
      "poe2_farming_strategy",
      {
        build_profile: {
          ehp: 4200,
          max_phys_hit: 1800,
          clear_speed: "medium",
          single_target_tier: "low",
        },
      },
      "farm-glass",
    );
    const demotedGlass = new Set(glassCannon.live_farming_plan.demoted.map((s) => s.id));
    expect(demotedGlass.has("breach-delirium-packsize")).toBe(true);
    expect(demotedGlass.has("conquerors-fortress-pinnacle")).toBe(true);
    expect(demotedGlass.has("pinnacle-boss-rush")).toBe(true);

    const slowBuild = await callMcpTool<{ live_farming_plan: LiveFarmingPlanResult }>(
      handle,
      "poe2_farming_strategy",
      {
        build_profile: {
          ehp: 15000,
          max_phys_hit: 6000,
          clear_speed: "slow",
          single_target_tier: "high",
        },
      },
      "farm-slow",
    );
    const slowBreach = slowBuild.live_farming_plan.strategies.find((s) => s.id === "breach-delirium-packsize")!;
    expect(["risky", "incompatible"]).toContain(slowBreach.fit);
    expect(slowBreach.fitReasons.some((r) => /slow clear/i.test(r))).toBe(true);

    const brokeBuild = await callMcpTool<{ live_farming_plan: LiveFarmingPlanResult }>(
      handle,
      "poe2_farming_strategy",
      { budget_div: 0.6 },
      "farm-broke",
    );
    const flaggedCount = brokeBuild.live_farming_plan.strategies.filter((s) => !s.withinBudget).length;
    expect(flaggedCount).toBeGreaterThan(0);
    for (const s of brokeBuild.live_farming_plan.strategies) {
      if (s.minBankrollDiv > 0.6) {
        expect(s.withinBudget).toBe(false);
        expect(["risky", "incompatible"]).toContain(s.fit);
      }
    }
  });

  it("13. Backward compatibility & Waystone regex validity: <=50 chars, '!...' inside quotes, never '/!\"/'", async () => {
    const legacy = await callMcpTool<Record<string, unknown>>(
      handle,
      "poe2_farming_strategy",
      { stage: "league_start", budget: "low" },
      "farm-legacy",
    );
    expect(Array.isArray(legacy.strategies)).toBe(true);
    expect((legacy.strategies as unknown[]).length).toBeGreaterThan(0);
    expect(Array.isArray(legacy.antiRecommendations)).toBe(true);
    expect(typeof legacy.databaseCount).toBe("number");
    expect(legacy.live_farming_plan).toBeUndefined();

    const full = await callMcpTool<{ live_farming_plan: LiveFarmingPlanResult }>(
      handle,
      "poe2_farming_strategy",
      {
        build_profile: {
          ci: true,
          regen_dependent: true,
          leech_dependent: true,
          clear_speed: "fast",
        },
      },
      "farm-regex",
    );

    const plan = full.live_farming_plan;
    expect(plan.waystoneRegex.length).toBeLessThanOrEqual(50);
    expect(plan.waystoneRegex).not.toMatch(/!"/);
    expect(plan.waystoneRegex).toMatch(/"![^"]+"/);

    for (const s of plan.strategies) {
      const rx = s.executionKit.waystoneRegex;
      expect(rx.length, `${s.id} waystone regex exceeds 50 chars`).toBeLessThanOrEqual(50);
      expect(s.executionKit.waystoneRegexChars).toBe(rx.length);
      expect(rx, `${s.id} waystone regex uses invalid outside-quote negation`).not.toMatch(/!"/);
      expect(rx, `${s.id} waystone regex missing quoted '!...' negation`).toMatch(/"![^"]+"/);
    }
  });

  it("14. Glossary compliance across all generated farming strategy summaries, reasons, and execution kits", async () => {
    const out = await callMcpTool<{ live_farming_plan: LiveFarmingPlanResult }>(
      handle,
      "poe2_farming_strategy",
      {
        build_profile: { ehp: 5000, max_phys_hit: 2000, clear_speed: "slow", single_target_tier: "low" },
        budget_div: 2,
      },
      "farm-glossary",
    );
    const plan = out.live_farming_plan;
    const texts: string[] = [];
    for (const s of plan.strategies) {
      texts.push(
        s.name,
        s.summary,
        ...s.fitReasons,
        ...s.executionKit.atlasPriorities,
        ...s.executionKit.tabletModsToBuy,
        ...s.executionKit.liquidationChecklist,
      );
    }
    assertGlossaryClean("live_farming_plan", texts);
  });
});
