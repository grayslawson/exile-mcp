import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { createExileMcpMcpHandler, type JsonRpcResponse } from "../mcp/server.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(HERE, "../..");
const DATA_DIR = join(PKG_ROOT, "data");
const FIXTURES_DIR = join(HERE, "fixtures");

let rpcId = 1000;

async function callMcpTool<T = Record<string, unknown>>(
  handle: ReturnType<typeof createExileMcpMcpHandler>,
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  const res: JsonRpcResponse | null = await handle({
    jsonrpc: "2.0",
    id: rpcId++,
    method: "tools/call",
    params: { name, arguments: args },
  });
  expect(res, `${name} returned null JSON-RPC response`).not.toBeNull();
  expect(res?.error, `${name} returned JSON-RPC error: ${JSON.stringify(res?.error)}`).toBeUndefined();
  const result = res?.result as
    | {
        isError?: boolean;
        content?: Array<{ type: string; text: string }>;
        structuredContent?: T;
      }
    | undefined;
  expect(result, `${name} missing result`).toBeDefined();
  expect(result?.isError, `${name} returned isError=true: ${result?.content?.[0]?.text ?? ""}`).not.toBe(true);
  expect(result?.content?.[0]?.type).toBe("text");
  const parsedText = JSON.parse(result!.content![0]!.text) as Record<string, unknown>;
  expect(parsedText.provenance).toMatchObject({
    engine: "exile-mcp",
  });
  expect(typeof (parsedText.provenance as Record<string, unknown>).verifiedByRulesEngine).toBe("boolean");
  return (result?.structuredContent ?? parsedText) as T;
}

function collectStrings(
  value: unknown,
  path = "",
  out: Array<{ path: string; text: string }> = [],
  skipKeys: Set<string> = new Set(),
): Array<{ path: string; text: string }> {
  if (typeof value === "string") {
    out.push({ path, text: value });
  } else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      collectStrings(value[i], `${path}[${i}]`, out, skipKeys);
    }
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (skipKeys.has(k)) continue;
      collectStrings(v, path ? `${path}.${k}` : k, out, skipKeys);
    }
  }
  return out;
}

function assertGlossaryClean(value: unknown, contextLabel: string, skipKeys: Set<string> = new Set()): void {
  const strings = collectStrings(value, "", [], skipKeys);
  const violations: string[] = [];
  for (const { path, text } of strings) {
    const chk = checkPoe2Copy(text);
    if (!chk.ok) {
      violations.push(
        `${path || "<root>"}: "${text}" -> ${chk.issues.map((i) => `${i.rule} (${i.match})`).join(", ")}`,
      );
    }
  }
  expect(violations, `Glossary copy violations in ${contextLabel}:\n${violations.join("\n")}`).toEqual([]);
}

interface CraftOddsPayload {
  base: string;
  ilvl: number;
  lever: string;
  minModLevel: number;
  hitProbability: number;
  expectedAttempts: number | null;
  targetWeight: number;
  totalPoolWeight: number;
  eligibleTierCount: number;
  matchedTiers: Array<{ id: string; group: string; text: string; tier: number; ilvl: number; weight: number; side: string }>;
  warnings?: string[];
}

interface SweetspotPayload {
  base: string;
  targets: string[];
  lever: string;
  bestIlvl: number;
  bestHitProbability: number;
  ilvl82HitProbability: number;
  dilutionRatio: number;
  curve: Array<{ ilvl: number; hitProbability: number }>;
}

interface CraftPlanPayload {
  base: string;
  ilvl: number;
  targets: string[];
  recommended_strategy: string;
  steps: Array<{ step: number; action: string; cost_exalted: number; hit_prob: number; notes: string }>;
  expected_cost_exalted: number;
  p10_exalted: number;
  p50_exalted: number;
  p80_exalted: number;
  p95_exalted: number;
  buy_exalted: number | null;
  bailout_exalted: number | null;
  trade_vs_craft: string;
  mechanics_used?: string[];
  provisional_notes?: string[];
}

interface CraftNextPayload {
  item: {
    itemClass: string | null;
    rarity: string;
    baseType: string;
    ilvl: number;
    corrupted: boolean;
    sanctified?: boolean;
    mirrored: boolean;
    fractured: boolean;
    fracturedMods?: string[];
    explicits: string[];
    desecrated: string[];
  };
  open_prefixes: number;
  open_suffixes: number;
  matched_targets: string[];
  missing_targets: string[];
  recommended_action: string;
  collateral_risk: string;
  next_step_hit_prob: number;
  expected_remaining_exalted: number;
  bailout_exalted: number | null;
  whittling_target: { line: string; ilvl: number; side: string; is_keeper: boolean } | null;
  strategic_notes?: string[];
  alternatives: Array<{ action: string; hit_prob: number; cost_exalted: number; risk: string }>;
}

interface PriceItemPayload {
  item: {
    itemClass: string | null;
    rarity: string;
    baseType: string;
    ilvl: number;
    corrupted: boolean;
    fractured: boolean;
  };
  league: string;
  resolvedPool: string | null;
  leagueStage: string;
  tierBand: string;
  estimatedMinEx: number;
  estimatedMaxEx: number;
  estimatedMinDiv: number;
  estimatedMaxDiv: number;
  divineInExalted: number;
  recommendedListCurrency: string;
  recommendedStartPrice: string;
  defenseCeilingRatio: number | null;
  totalResistance: number;
  synergyScore: number;
  metaDemandMultiplier: number;
  metaDemandBuilds: string[];
  metaDemandReasons: string[];
  sellingTips: string[];
  tradeSearchUrl: string;
  caveat: string;
  legacyWarnings?: string[];
  pricing_confidence?: string;
  refused_reason?: string;
}

interface PricingFixture {
  id: string;
  label: string;
  category: "vendor" | "early_map" | "endgame_meta" | "gg_zero_comp";
  leagueStage: "day1_3" | "week1_2" | "mid_late";
  divineInExalted: number;
  metaContext?: {
    topAscendancies?: Array<{ name: string; sharePct: number }>;
    hotSkills?: string[];
    hotBases?: string[];
  };
  observedMinEx: number;
  observedMaxEx: number;
  observedMidEx: number;
  itemText: string;
}

interface ItemFixture {
  id: string;
  text: string;
}

interface ScenarioEntry {
  id: string;
  title?: string;
  category?: string;
  prompt: string;
  files?: string[];
  fixtures?: string[];
  expectedTools?: string[];
}

function loadPricingFixtures(): PricingFixture[] {
  const raw = JSON.parse(readFileSync(join(DATA_DIR, "pricing-fixtures-1.0.json"), "utf8")) as {
    fixtures: PricingFixture[];
  };
  return raw.fixtures;
}

function loadItemsById(): Map<string, ItemFixture> {
  const raw = JSON.parse(readFileSync(join(FIXTURES_DIR, "items.json"), "utf8")) as { items: ItemFixture[] };
  return new Map(raw.items.map((item) => [item.id, item]));
}

function resolveFixturePath(rawPath: string, baseDir: string): string {
  if (isAbsolute(rawPath)) return rawPath;
  const candidates = [
    join(baseDir, rawPath),
    join(FIXTURES_DIR, rawPath),
    join(PKG_ROOT, rawPath),
  ];
  return candidates.find((p) => existsSync(p)) ?? candidates[0]!;
}

describe("exile-mcp Real-World All-Slot Crafting, State Transitions, Pricing & PoE1-Trap E2E Suite", () => {
  describe("1. Full Item-Class Matrix (Odds, Sweetspot, Mid-Craft, Plan & Glossary)", () => {
    interface MatrixCase {
      label: string;
      base: string;
      expectedPoolClass: string | string[];
      ilvl: number;
      target: string;
      sweetspotTargets: string[];
      planTargets: string[];
      sampleRareItemText: string;
    }

    const matrix: MatrixCase[] = [
      {
        label: "Body Armours — Pure INT ES Robe (Hexer's Robe)",
        base: "Hexer's Robe",
        expectedPoolClass: "Body Armours (INT)",
        ilvl: 82,
        target: "T1 maximum Energy Shield",
        sweetspotTargets: ["T1 maximum Energy Shield"],
        planTargets: ["T1 maximum Energy Shield", "T1 Fire Resistance"],
        sampleRareItemText: `Item Class: Body Armours\nRarity: Rare\nVoid Mantle\nHexer's Robe\n--------\nEnergy Shield: 412\n--------\nItem Level: 82\n--------\n+92 to maximum Energy Shield\n+38% to Cold Resistance`,
      },
      {
        label: "Body Armours — Pure STR Armour (Vaal Cuirass)",
        base: "Vaal Cuirass",
        expectedPoolClass: "Body Armours (STR)",
        ilvl: 82,
        target: "T1 maximum Life",
        sweetspotTargets: ["T1 maximum Life"],
        planTargets: ["T1 maximum Life", "T1 Fire Resistance"],
        sampleRareItemText: `Item Class: Body Armours\nRarity: Rare\nTitan Shell\nVaal Cuirass\n--------\nArmour: 980\n--------\nItem Level: 82\n--------\n+155 to maximum Life\n+41% to Fire Resistance`,
      },
      {
        label: "Body Armours — Hybrid DEX/INT (Waxed Jacket)",
        base: "Waxed Jacket",
        expectedPoolClass: "Body Armours (DEX/INT)",
        ilvl: 82,
        target: "T1 Evasion and Energy Shield",
        sweetspotTargets: ["T1 Evasion and Energy Shield"],
        planTargets: ["T1 Evasion and Energy Shield", "T1 maximum Life"],
        sampleRareItemText: `Item Class: Body Armours\nRarity: Rare\nShadow Coat\nWaxed Jacket\n--------\nEvasion Rating: 640\nEnergy Shield: 210\n--------\nItem Level: 82\n--------\n+140 to maximum Life\n+35% to Lightning Resistance`,
      },
      {
        label: "Body Armours — Altar Robe (INT ES Base)",
        base: "Altar Robe",
        expectedPoolClass: "Body Armours (INT)",
        ilvl: 82,
        target: "T1 increased Energy Shield",
        sweetspotTargets: ["T1 increased Energy Shield"],
        planTargets: ["T1 increased Energy Shield", "T1 Cold Resistance"],
        sampleRareItemText: `Item Class: Body Armours\nRarity: Rare\nRift Vestment\nAltar Robe\n--------\nEnergy Shield: 510\n--------\nItem Level: 82\n--------\n+88 to maximum Energy Shield\n+36% to Fire Resistance`,
      },
      {
        label: "Body Armours — Hybrid STR/INT (Chain Vestments)",
        base: "Chain Vestments",
        expectedPoolClass: "Body Armours (STR/INT)",
        ilvl: 82,
        target: "T1 Armour and Energy Shield",
        sweetspotTargets: ["T1 Armour and Energy Shield"],
        planTargets: ["T1 Armour and Energy Shield", "T1 maximum Life"],
        sampleRareItemText: `Item Class: Body Armours\nRarity: Rare\nTemplar Garb\nChain Vestments\n--------\nArmour: 540\nEnergy Shield: 190\n--------\nItem Level: 82\n--------\n+132 to maximum Life\n+37% to Fire Resistance`,
      },
      {
        label: "Boots (T1 Movement Speed + T1 maximum Life)",
        base: "Sekhema Sandals",
        expectedPoolClass: "Boots (INT)",
        ilvl: 82,
        target: "T1 Movement Speed",
        sweetspotTargets: ["T1 Movement Speed"],
        planTargets: ["T1 Movement Speed", "T1 maximum Life"],
        sampleRareItemText: `Item Class: Boots\nRarity: Rare\nWind Stride\nSekhema Sandals\n--------\nEnergy Shield: 185\n--------\nItem Level: 82\n--------\n+92 to maximum Life\n+42% to Lightning Resistance`,
      },
      {
        label: "Gloves (T1 Attack Speed + T1 maximum Life)",
        base: "Gloves (STR)",
        expectedPoolClass: "Gloves (STR)",
        ilvl: 82,
        target: "T1 Attack Speed",
        sweetspotTargets: ["T1 Attack Speed"],
        planTargets: ["T1 Attack Speed", "T1 maximum Life"],
        sampleRareItemText: `Item Class: Gloves\nRarity: Rare\nIron Grip\nAncient Mitts\n--------\nArmour: 240\n--------\nItem Level: 82\n--------\n+88 to maximum Life\n+36% to Fire Resistance`,
      },
      {
        label: "Helmets (T1 maximum Energy Shield + T1 maximum Life)",
        base: "Kamasan Tiara",
        expectedPoolClass: "Helmets (INT)",
        ilvl: 82,
        target: "T1 maximum Energy Shield",
        sweetspotTargets: ["T1 maximum Energy Shield"],
        planTargets: ["T1 maximum Energy Shield", "T1 maximum Life"],
        sampleRareItemText: `Item Class: Helmets\nRarity: Rare\nMind Crown\nKamasan Tiara\n--------\nEnergy Shield: 320\n--------\nItem Level: 82\n--------\n+96 to maximum Life\n+38% to Cold Resistance`,
      },
      {
        label: "Tower Shields (T1 Block + T1 maximum Life)",
        base: "Tawhoan Tower Shield",
        expectedPoolClass: ["Tower Shields", "Shields (STR)"],
        ilvl: 82,
        target: "T1 Block",
        sweetspotTargets: ["T1 Block"],
        planTargets: ["T1 Block", "T1 maximum Life"],
        sampleRareItemText: `Item Class: Shields\nRarity: Rare\nBastion Wall\nTawhoan Tower Shield\n--------\nBlock chance: 26%\nArmour: 420\n--------\nItem Level: 82\n--------\n+115 to maximum Life\n+38% to Fire Resistance`,
      },
      {
        label: "Crest Shields (T1 Block + T1 maximum Life)",
        base: "Vaal Crest Shield",
        expectedPoolClass: ["Crest Shields", "Shields (STR/INT)"],
        ilvl: 82,
        target: "T1 Block",
        sweetspotTargets: ["T1 Block"],
        planTargets: ["T1 Block", "T1 maximum Life"],
        sampleRareItemText: `Item Class: Shields\nRarity: Rare\nAegis Crest\nVaal Crest Shield\n--------\nBlock chance: 24%\nArmour: 240\nEnergy Shield: 110\n--------\nItem Level: 82\n--------\n+105 to maximum Life\n+36% to Cold Resistance`,
      },
      {
        label: "Bucklers (T1 Block + T1 maximum Life)",
        base: "Aegis Buckler",
        expectedPoolClass: "Bucklers",
        ilvl: 82,
        target: "T1 Block",
        sweetspotTargets: ["T1 Block"],
        planTargets: ["T1 Block", "T1 maximum Life"],
        sampleRareItemText: `Item Class: Bucklers\nRarity: Rare\nGale Guard\nAegis Buckler\n--------\nBlock chance: 22%\nEvasion Rating: 245\n--------\nItem Level: 82\n--------\n94% increased Evasion Rating\n+42% to Lightning Resistance`,
      },
      {
        label: "Two Hand Swords (T1 % Physical Damage + T1 Attack Speed)",
        base: "Two Hand Swords",
        expectedPoolClass: "Two Hand Swords",
        ilvl: 82,
        target: "T1 % physical damage",
        sweetspotTargets: ["T1 % physical damage"],
        planTargets: ["T1 % physical damage", "T1 Attack Speed"],
        sampleRareItemText: `Item Class: Two Hand Swords\nRarity: Rare\nTitan Claymore\nBlessed Claymore\n--------\nItem Level: 82\n--------\nAdds 32 to 60 Physical Damage\n+22 to Strength`,
      },
      {
        label: "Spears (T1 % Physical Damage + T1 Attack Speed)",
        base: "Spears",
        expectedPoolClass: "Spears",
        ilvl: 82,
        target: "T1 % physical damage",
        sweetspotTargets: ["T1 % physical damage"],
        planTargets: ["T1 % physical damage", "T1 Attack Speed"],
        sampleRareItemText: `Item Class: Spears\nRarity: Rare\nBlood Pike\nAkoyan Spear\n--------\nItem Level: 82\n--------\nAdds 24 to 42 Physical Damage\n+22 to Dexterity`,
      },
      {
        label: "Crossbows (T1 % Physical Damage + T1 flat Physical Damage)",
        base: "Desolate Crossbow",
        expectedPoolClass: "Crossbows",
        ilvl: 82,
        target: "T1 % physical damage",
        sweetspotTargets: ["T1 % physical damage"],
        planTargets: ["T1 % physical damage", "T1 flat physical damage"],
        sampleRareItemText: `Item Class: Crossbows\nRarity: Rare\nDread Bolt\nDesolate Crossbow\n--------\nItem Level: 82\n--------\nAdds 32 to 64 Physical Damage\n14% increased Attack Speed`,
      },
      {
        label: "Quarterstaves (T1 % Physical Damage + T1 Attack Speed)",
        base: "Guardian Quarterstaff",
        expectedPoolClass: "Quarterstaves",
        ilvl: 82,
        target: "T1 % physical damage",
        sweetspotTargets: ["T1 % physical damage"],
        planTargets: ["T1 % physical damage", "T1 Attack Speed"],
        sampleRareItemText: `Item Class: Quarterstaves\nRarity: Rare\nStorm Pillar\nGuardian Quarterstaff\n--------\nItem Level: 82\n--------\nAdds 20 to 37 Physical Damage\n+16 to Dexterity`,
      },
      {
        label: "Bows (T1 % Physical Damage + T1 Attack Speed)",
        base: "Warmonger Bow",
        expectedPoolClass: "Bows",
        ilvl: 82,
        target: "T1 % physical damage",
        sweetspotTargets: ["T1 % physical damage"],
        planTargets: ["T1 % physical damage", "T1 Attack Speed"],
        sampleRareItemText: `Item Class: Bows\nRarity: Rare\nGale String\nWarmonger Bow\n--------\nItem Level: 82\n--------\nAdds 30 to 55 Physical Damage\n+4.50% to Critical Hit Chance`,
      },
      {
        label: "Wands (T1 Spell Damage + T1 Cast Speed)",
        base: "Siphoning Wand",
        expectedPoolClass: "Wands",
        ilvl: 82,
        target: "T1 Spell Damage",
        sweetspotTargets: ["T1 Spell Damage"],
        planTargets: ["T1 Spell Damage", "T1 Cast Speed"],
        sampleRareItemText: `Item Class: Wands\nRarity: Rare\nArcane Twig\nSiphoning Wand\n--------\nItem Level: 82\n--------\n+4 to Level of all Spell Skills\n+120 to maximum Mana`,
      },
      {
        label: "Sceptres (+Spirit + Minion Skills)",
        base: "Rattling Sceptre",
        expectedPoolClass: "Sceptres",
        ilvl: 82,
        target: "T1 increased Spirit",
        sweetspotTargets: ["T1 increased Spirit"],
        planTargets: ["T1 increased Spirit", "Minion Skills"],
        sampleRareItemText: `Item Class: Sceptres\nRarity: Rare\nBone Choir\nRattling Sceptre\n--------\nItem Level: 82\n--------\n+3 to Level of all Minion Skills\nAllies in your Presence deal 88% increased Damage`,
      },
      {
        label: "Foci (T1 maximum Energy Shield + T1 Cast Speed)",
        base: "Tasalian Focus",
        expectedPoolClass: "Foci",
        ilvl: 82,
        target: "T1 maximum Energy Shield",
        sweetspotTargets: ["T1 maximum Energy Shield"],
        planTargets: ["T1 maximum Energy Shield", "T1 Cast Speed"],
        sampleRareItemText: `Item Class: Foci\nRarity: Rare\nAstral Orb\nTasalian Focus\n--------\nEnergy Shield: 310\n--------\nItem Level: 82\n--------\n85% increased Spell Damage\n+2 to Level of all Spell Skills`,
      },
      {
        label: "Belts (T1 maximum Life + T1 Fire Resistance)",
        base: "Heavy Belt",
        expectedPoolClass: "Belts",
        ilvl: 82,
        target: "T1 maximum Life",
        sweetspotTargets: ["T1 maximum Life"],
        planTargets: ["T1 maximum Life", "T1 Fire Resistance"],
        sampleRareItemText: `Item Class: Belts\nRarity: Rare\nGoliath Sash\nHeavy Belt\n--------\nItem Level: 82\n--------\n+35 to Strength (implicit)\n--------\n+40% to Cold Resistance\n+140 to Armour`,
      },
      {
        label: "Emerald Jewel (Magnitude of Ailments / Attack Speed)",
        base: "Emerald",
        expectedPoolClass: "Emerald",
        ilvl: 82,
        target: "Magnitude of Ailments",
        sweetspotTargets: ["Magnitude of Ailments"],
        planTargets: ["Magnitude of Ailments", "Attack Speed"],
        sampleRareItemText: `Item Class: Jewels\nRarity: Rare\nEagle Shard\nEmerald\n--------\nItem Level: 82\n--------\n22% increased Attack Damage\n18% increased Damage with Spears`,
      },
      {
        label: "Sapphire Jewel (maximum Energy Shield / Spell Damage)",
        base: "Sapphire",
        expectedPoolClass: "Sapphire",
        ilvl: 82,
        target: "maximum Energy Shield",
        sweetspotTargets: ["maximum Energy Shield"],
        planTargets: ["maximum Energy Shield", "Spell Damage"],
        sampleRareItemText: `Item Class: Jewels\nRarity: Rare\nFrost Eye\nSapphire\n--------\nItem Level: 82\n--------\n14% increased Spell Damage\n8% increased Cast Speed`,
      },
      {
        label: "Ruby Jewel (Block chance / Magnitude of Bleeding)",
        base: "Ruby",
        expectedPoolClass: "Ruby",
        ilvl: 82,
        target: "Magnitude of Bleeding",
        sweetspotTargets: ["Magnitude of Bleeding"],
        planTargets: ["Magnitude of Bleeding", "Block chance"],
        sampleRareItemText: `Item Class: Jewels\nRarity: Rare\nCrimson Heart\nRuby\n--------\nItem Level: 82\n--------\n14% increased Attack Damage\n+1% to Maximum Fire Resistance`,
      },
    ];

    for (const tc of matrix) {
      it(`resolves pool, positive odds, exact sweetspot agreement, craft_next & craft_plan for ${tc.label}`, async () => {
        const handle = createExileMcpMcpHandler();
        const allowedPoolClasses = Array.isArray(tc.expectedPoolClass) ? tc.expectedPoolClass : [tc.expectedPoolClass];

        const odds82 = await callMcpTool<CraftOddsPayload>(handle, "poe2_craft_odds", {
          base: tc.base,
          ilvl: tc.ilvl,
          target: tc.target,
          lever: "exalt",
        });
        expect(allowedPoolClasses).toContain(odds82.base);
        expect(odds82.hitProbability).toBeGreaterThan(0);
        expect(odds82.matchedTiers.length).toBeGreaterThan(0);
        expect(odds82.targetWeight).toBeGreaterThan(0);
        expect(odds82.totalPoolWeight).toBeGreaterThanOrEqual(odds82.targetWeight);

        const sweet = await callMcpTool<SweetspotPayload>(handle, "poe2_craft_sweetspot", {
          base: tc.base,
          targets: tc.sweetspotTargets,
          lever: "exalt",
        });
        expect(allowedPoolClasses).toContain(sweet.base);
        expect(sweet.bestHitProbability).toBeGreaterThan(0);
        expect(sweet.ilvl82HitProbability).toBeGreaterThan(0);
        // Exact agreement between poe2_craft_sweetspot and poe2_craft_odds at both bestIlvl and ilvl 82
        expect(Math.abs(sweet.ilvl82HitProbability - odds82.hitProbability)).toBeLessThan(1e-9);

        const oddsBest = await callMcpTool<CraftOddsPayload>(handle, "poe2_craft_odds", {
          base: tc.base,
          ilvl: sweet.bestIlvl,
          target: tc.target,
          lever: "exalt",
        });
        expect(Math.abs(sweet.bestHitProbability - oddsBest.hitProbability)).toBeLessThan(1e-9);
        expect(sweet.bestHitProbability).toBeGreaterThanOrEqual(sweet.ilvl82HitProbability - 1e-9);

        const next = await callMcpTool<CraftNextPayload>(handle, "poe2_craft_next", {
          item_text: tc.sampleRareItemText,
          base: tc.base,
          targets: tc.planTargets,
        });
        expect(next.missing_targets.length).toBeGreaterThan(0);
        expect(next.recommended_action.length).toBeGreaterThan(0);
        expect(next.alternatives.length).toBeGreaterThan(0);
        assertGlossaryClean(next, `matrix:craft_next:${tc.base}`, new Set(["item", "raw"]));

        const plan = await callMcpTool<CraftPlanPayload>(handle, "poe2_craft_plan", {
          base: tc.base,
          ilvl: tc.ilvl,
          targets: tc.planTargets,
          sims: 200,
        });
        expect(allowedPoolClasses).toContain(plan.base);
        expect(plan.expected_cost_exalted).toBeGreaterThan(0);
        expect(plan.p10_exalted).toBeGreaterThan(0);
        expect(plan.p10_exalted).toBeLessThanOrEqual(plan.p50_exalted);
        expect(plan.p50_exalted).toBeLessThanOrEqual(plan.p80_exalted);
        expect(plan.p80_exalted).toBeLessThanOrEqual(plan.p95_exalted);
        assertGlossaryClean(plan, `matrix:craft_plan:${tc.base}`);
      });
    }

    it("also verifies T1 maximum Life on Boots, Gloves, Helmets, Shields, and Bucklers", async () => {
      const handle = createExileMcpMcpHandler();
      for (const base of ["Sekhema Sandals", "Gloves (STR)", "Kamasan Tiara", "Tawhoan Tower Shield", "Aegis Buckler"]) {
        const res = await callMcpTool<CraftOddsPayload>(handle, "poe2_craft_odds", {
          base,
          ilvl: 82,
          target: "T1 maximum Life",
          lever: "Perfect Exalted Orb",
        });
        expect(res.minModLevel).toBe(50);
        expect(res.hitProbability, `${base} T1 maximum Life hitProbability`).toBeGreaterThan(0);
        expect(res.matchedTiers.length).toBeGreaterThan(0);
      }
    });
  });

  describe("2. Normal (White) & Magic (Blue) Base Crafts + Forgemarks + SSF Mode", () => {
    it("recommends valid PoE2 progression (never PoE1 Alteration/Scouring) for Normal white Gold Amulet ilvl 81", async () => {
      const handle = createExileMcpMcpHandler();
      const normalAmulet = `Item Class: Amulets
Rarity: Normal
Gold Amulet
--------
Requires: Level 64
--------
Item Level: 81
--------
15% increased Rarity of Items found (implicit)`;

      const next = await callMcpTool<CraftNextPayload>(handle, "poe2_craft_next", {
        item_text: normalAmulet,
        targets: ["T1 maximum Life", "+3 to Level of all Projectile Skills"],
      });

      expect(next.item.rarity).toBe("normal");
      expect(next.open_prefixes).toBe(3);
      expect(next.open_suffixes).toBe(3);
      const actions = [next.recommended_action, ...next.alternatives.map((a) => a.action)].join(" | ");
      expect(actions).toMatch(/Orb of Transmutation|Orb of Alchemy|Essence/i);
      expect(actions).not.toMatch(/Alteration|Scouring|Crafting Bench|Fossil|Harvest/i);
      assertGlossaryClean(next, "normal_gold_amulet_next", new Set(["item", "raw"]));
    });

    it("recommends valid PoE2 progression (never PoE1 Alteration/Scouring) for Magic blue Warmonger Bow ilvl 82", async () => {
      const handle = createExileMcpMcpHandler();
      const magicBow = `Item Class: Bows
Rarity: Magic
Heavy Warmonger Bow
--------
Quality: +20% (augmented)
Physical Damage: 120-210 (augmented)
--------
Requires: Level 78, 212 Dex
--------
Item Level: 82
--------
165% increased Physical Damage`;

      const next = await callMcpTool<CraftNextPayload>(handle, "poe2_craft_next", {
        item_text: magicBow,
        targets: ["T1 % physical damage", "T1 flat physical damage", "T1 Attack Speed"],
      });

      expect(next.item.rarity).toBe("magic");
      expect(next.open_prefixes).toBe(0);
      expect(next.open_suffixes).toBe(1);
      const actions = [next.recommended_action, ...next.alternatives.map((a) => a.action)].join(" | ");
      expect(actions).toMatch(/Orb of Augmentation|Regal Orb|Greater Regal Orb|Essence/i);
      expect(actions).not.toMatch(/Alteration|Scouring|Crafting Bench|Fossil|Harvest/i);
      assertGlossaryClean(next, "magic_warmonger_bow_next", new Set(["item", "raw"]));
    });

    it("supports include_forgemarks: true on poe2_craft_plan with provisional notes & valid quantiles", async () => {
      const handle = createExileMcpMcpHandler();
      const plan = await callMcpTool<CraftPlanPayload>(handle, "poe2_craft_plan", {
        base: "Warmonger Bow",
        ilvl: 82,
        targets: ["T1 % physical damage", "T1 flat physical damage", "T1 Attack Speed"],
        include_forgemarks: true,
        include_essences: true,
        buy_div: 25,
        divine_in_exalted: 200,
        sims: 250,
        prices: { forgemarkEx: 40, bloodvialEx: 20, whittlingEx: 400 },
      });

      expect(plan.expected_cost_exalted).toBeGreaterThan(0);
      expect(plan.p10_exalted).toBeGreaterThan(0);
      expect(plan.p10_exalted).toBeLessThanOrEqual(plan.p50_exalted);
      expect(plan.p50_exalted).toBeLessThanOrEqual(plan.p80_exalted);
      expect(plan.p80_exalted).toBeLessThanOrEqual(plan.p95_exalted);
      expect(Array.isArray(plan.provisional_notes)).toBe(true);
      expect(plan.provisional_notes!.some((n) => /Forgemark/i.test(n))).toBe(true);
      expect(
        plan.mechanics_used?.includes("forgemark_reforge") || plan.mechanics_used?.includes("bloodvial_reforge"),
      ).toBe(true);
      assertGlossaryClean(plan, "craft_plan_forgemarks");
    });

    it("supports ssf: true on poe2_craft_next (bailout_exalted === null and SSF guidance)", async () => {
      const handle = createExileMcpMcpHandler();
      const rareAmulet = `Item Class: Amulets
Rarity: Rare
Doom Clasp
Gold Amulet
--------
Item Level: 81
--------
15% increased Rarity of Items found (implicit)
--------
+48 to Spirit (fractured)
+3 to Level of all Projectile Skills`;

      const next = await callMcpTool<CraftNextPayload>(handle, "poe2_craft_next", {
        item_text: rareAmulet,
        targets: ["T1 all elemental resistances", "T1 maximum Life"],
        buy_div: 5,
        divine_in_exalted: 200,
        ssf: true,
      });

      expect(next.bailout_exalted).toBeNull();
      expect(next.recommended_action).not.toMatch(/^BAIL OUT/i);
      expect(next.strategic_notes?.some((n) => /SSF Mode/i.test(n))).toBe(true);
      assertGlossaryClean(next, "craft_next_ssf", new Set(["item", "raw"]));
    });
  });

  describe("3. Hard Refusals & Impossible ilvl Cutoffs", () => {
    it("cleanly refuses modification on Corrupted, Sanctified, and Mirrored items", async () => {
      const handle = createExileMcpMcpHandler();
      const itemsById = loadItemsById();

      const lockedFixtures = [
        {
          label: "Corrupted Desolate Crossbow",
          text: itemsById.get("witchhunter-carrion-desolate-crossbow")!.text,
          targets: ["T1 Attack Speed"],
          expectedPhrase: /Corrupted.*cannot modify/i,
        },
        {
          label: "Sanctified Gothic Quarterstaff",
          text: itemsById.get("sanctified-gothic-quarterstaff-locked")!.text,
          targets: ["T1 Attack Speed"],
          expectedPhrase: /Sanctified.*cannot modify/i,
        },
        {
          label: "Mirrored Crossblade Spear",
          text: itemsById.get("mirrored-crossblade-spear-edge-case")!.text,
          targets: ["T1 Critical Hit Chance"],
          expectedPhrase: /Mirrored.*cannot modify/i,
        },
      ];

      for (const tc of lockedFixtures) {
        const res = await callMcpTool<CraftNextPayload>(handle, "poe2_craft_next", {
          item_text: tc.text,
          targets: tc.targets,
        });
        expect(res.recommended_action, `${tc.label} action`).toMatch(tc.expectedPhrase);
        expect(res.recommended_action, `${tc.label} must not recommend slamming`).not.toMatch(/Exalt|Whittling|Annul|Chaos|Regal/i);
        expect(res.alternatives, `${tc.label} alternatives`).toEqual([]);
        expect(res.next_step_hit_prob, `${tc.label} hit prob`).toBe(0);
        expect(res.expected_remaining_exalted, `${tc.label} expected remaining`).toBe(0);
        expect(res.collateral_risk, `${tc.label} collateral risk`).toContain("locked");
        assertGlossaryClean(res, `locked:${tc.label}`, new Set(["item", "raw"]));
      }
    });

    it("enforces impossible ilvl cutoff: T1 all elemental resistances on ilvl 72 Gold Amulet (requires ilvl 80) returns 0 odds", async () => {
      const handle = createExileMcpMcpHandler();
      const at72 = await callMcpTool<CraftOddsPayload>(handle, "poe2_craft_odds", {
        base: "Gold Amulet",
        ilvl: 72,
        target: "T1 all elemental resistances",
        lever: "Perfect Exalted Orb",
      });
      expect(at72.hitProbability).toBe(0);
      expect(at72.expectedAttempts).toBeNull();
      expect(at72.targetWeight).toBe(0);
      expect(at72.matchedTiers).toEqual([]);

      const at80 = await callMcpTool<CraftOddsPayload>(handle, "poe2_craft_odds", {
        base: "Gold Amulet",
        ilvl: 80,
        target: "T1 all elemental resistances",
        lever: "Perfect Exalted Orb",
      });
      expect(at80.hitProbability).toBeGreaterThan(0);
      expect(at80.matchedTiers.length).toBe(1);
      expect(at80.matchedTiers[0]!.ilvl).toBe(80);
    });
  });

  describe("4. Multi-Turn Mid-Craft State Transitions (Gold Amulet Follow-Up)", () => {
    const turn1Text = `Item Class: Amulets
Rarity: Rare
Doom Clasp
Gold Amulet
--------
Quality: +20% (augmented)
--------
Requires: Level 74
--------
Item Level: 81
--------
15% increased Rarity of Items found (implicit)
--------
+48 to Spirit (fractured)
+3 to Level of all Projectile Skills`;

    it("Turn 1 -> Turn 2A (low-ilvl miss) -> Turn 2B (high-ilvl miss) accurately updates Whittling target & trap warnings", async () => {
      const handle = createExileMcpMcpHandler();
      const targets = ["T1 all elemental resistances", "T1 maximum Life"];
      const keep = ["+48 to Spirit", "+3 to Level of all Projectile Skills"];

      // Turn 1: only fractured +48 Spirit and +3 Proj Skills (ilvl 75)
      const turn1 = await callMcpTool<CraftNextPayload>(handle, "poe2_craft_next", {
        item_text: turn1Text,
        targets,
        keep,
        catalyst: "xoph",
        quality: 20,
      });
      expect(turn1.open_prefixes).toBe(2);
      expect(turn1.open_suffixes).toBe(2);
      expect(turn1.whittling_target).not.toBeNull();
      expect(turn1.whittling_target!.is_keeper).toBe(true);
      expect(turn1.whittling_target!.ilvl).toBe(75);
      expect(turn1.whittling_target!.line).toContain("+3 to Level of all Projectile Skills");
      expect(turn1.recommended_action.toLowerCase()).not.toContain("whittling");
      expect(turn1.alternatives.some((a) => a.action.toLowerCase().includes("whittling"))).toBe(false);

      // Turn 2A (low-ilvl miss): add T6 Mana Regeneration (12%, mod ilvl 1 < 75) on suffix + fill remaining slots so Whittling applies
      const turn2aOpen = await callMcpTool<CraftNextPayload>(handle, "poe2_craft_next", {
        item_text: `${turn1Text}\n12% increased Mana Regeneration Rate`,
        targets,
        keep,
      });
      expect(turn2aOpen.open_prefixes).toBe(2);
      expect(turn2aOpen.open_suffixes).toBe(1);
      expect(turn2aOpen.whittling_target).not.toBeNull();
      expect(turn2aOpen.whittling_target!.is_keeper).toBe(false);
      expect(turn2aOpen.whittling_target!.ilvl).toBeLessThan(75);
      expect(turn2aOpen.whittling_target!.line).toBe("12% increased Mana Regeneration Rate");

      // Turn 2A full 6-mod with low-ilvl miss -> Whittling becomes safe and targets the low-ilvl junk mod
      const turn2aFull = await callMcpTool<CraftNextPayload>(handle, "poe2_craft_next", {
        item_text: `${turn1Text}\n+85 to maximum Energy Shield\n+185 to maximum Mana\n12% increased Mana Regeneration Rate\n+42% to Fire Resistance`,
        targets: ["T1 all elemental resistances"],
        keep: [...keep, "maximum Energy Shield", "maximum Mana", "Fire Resistance"],
      });
      expect(turn2aFull.open_prefixes).toBe(0);
      expect(turn2aFull.open_suffixes).toBe(0);
      expect(turn2aFull.whittling_target).not.toBeNull();
      expect(turn2aFull.whittling_target!.is_keeper).toBe(false);
      expect(turn2aFull.whittling_target!.line).toBe("12% increased Mana Regeneration Rate");
      expect(turn2aFull.alternatives.some((a) => a.action.toLowerCase().includes("omen of whittling"))).toBe(true);

      // Turn 2B (high-ilvl miss): add T1 Mana Regeneration (65%, mod ilvl 79 >= 75) -> Whittling STILL targets +3 Proj (ilvl 75) and warns!
      const turn2b = await callMcpTool<CraftNextPayload>(handle, "poe2_craft_next", {
        item_text: `${turn1Text}\n65% increased Mana Regeneration Rate`,
        targets,
        keep,
      });
      expect(turn2b.open_prefixes).toBe(2);
      expect(turn2b.open_suffixes).toBe(1);
      expect(turn2b.whittling_target).not.toBeNull();
      expect(turn2b.whittling_target!.is_keeper).toBe(true);
      expect(turn2b.whittling_target!.ilvl).toBe(75);
      expect(turn2b.whittling_target!.line).toContain("+3 to Level of all Projectile Skills");
      expect(turn2b.strategic_notes?.some((n) => /Whittling Trap/i.test(n))).toBe(true);
      expect(turn2b.recommended_action.toLowerCase()).not.toContain("whittling");

      // Turn 2B full 6-mod with high-ilvl miss -> Whittling MUST NOT be offered!
      const turn2bFull = await callMcpTool<CraftNextPayload>(handle, "poe2_craft_next", {
        item_text: `${turn1Text}\n+85 to maximum Energy Shield\n+185 to maximum Mana\n65% increased Mana Regeneration Rate\n+42% to Fire Resistance`,
        targets: ["T1 all elemental resistances"],
        keep: [...keep, "maximum Energy Shield", "maximum Mana", "Fire Resistance"],
      });
      expect(turn2bFull.whittling_target!.is_keeper).toBe(true);
      expect(turn2bFull.whittling_target!.line).toContain("+3 to Level of all Projectile Skills");
      expect(turn2bFull.recommended_action.toLowerCase()).not.toContain("omen of whittling");
      expect(turn2bFull.alternatives.some((a) => a.action.toLowerCase().startsWith("omen of whittling"))).toBe(false);
      expect(turn2bFull.strategic_notes?.some((n) => /Whittling Trap/i.test(n))).toBe(true);

      assertGlossaryClean(turn1, "turn1", new Set(["item", "raw"]));
      assertGlossaryClean(turn2aFull, "turn2aFull", new Set(["item", "raw"]));
      assertGlossaryClean(turn2bFull, "turn2bFull", new Set(["item", "raw"]));
    });
  });

  describe("5. Item Pricing Reality Check (poe2_price_item)", () => {
    const pricingFixtures = loadPricingFixtures();

    it("enforces strict monotonic valuation across vendor < early_map < endgame_meta / gg_zero_comp", async () => {
      const handle = createExileMcpMcpHandler();
      const resultsByCategory = new Map<string, PriceItemPayload[]>();

      for (const fx of pricingFixtures) {
        const priced = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
          item_text: fx.itemText,
          league: "Conquerors of Wraeclast",
          league_stage: fx.leagueStage,
          divine_in_exalted: fx.divineInExalted,
          allow_heuristic_guess: true,
          ...(fx.metaContext ? { meta_context: fx.metaContext } : {}),
        });

        expect(priced.estimatedMinEx).toBeLessThanOrEqual(priced.estimatedMaxEx);
        expect(priced.estimatedMinDiv).toBeLessThanOrEqual(priced.estimatedMaxDiv);
        expect(priced.tradeSearchUrl).toContain("https://www.pathofexile.com/trade2/search/poe2/");
        expect(priced.tradeSearchUrl).toContain(encodeURIComponent("Conquerors of Wraeclast"));

        if (fx.category === "vendor") {
          expect(priced.tierBand, `${fx.id} tierBand`).toBe("vendor");
          expect(priced.estimatedMaxEx, `${fx.id} estimatedMaxEx`).toBeLessThanOrEqual(10);
        } else if (fx.category === "early_map") {
          expect(priced.estimatedMaxEx, `${fx.id} early_map > 10 ex`).toBeGreaterThan(10);
          expect(priced.estimatedMaxDiv, `${fx.id} early_map < 5 div`).toBeLessThan(5);
        } else if (fx.category === "gg_zero_comp") {
          expect(priced.estimatedMaxDiv, `${fx.id} gg estimatedMaxDiv >= 5`).toBeGreaterThanOrEqual(5);
          expect(priced.estimatedMinDiv, `${fx.id} gg estimatedMinDiv >= 5`).toBeGreaterThanOrEqual(5);
        }

        assertGlossaryClean(priced, `price_item:${fx.id}`, new Set(["item", "raw", "tradeSearchUrl"]));

        const bucket = resultsByCategory.get(fx.category) ?? [];
        bucket.push(priced);
        resultsByCategory.set(fx.category, bucket);
      }

      const maxVendorEx = Math.max(...resultsByCategory.get("vendor")!.map((p) => p.estimatedMaxEx));
      const minEarlyEx = Math.min(...resultsByCategory.get("early_map")!.map((p) => p.estimatedMaxEx));
      const maxEarlyDiv = Math.max(...resultsByCategory.get("early_map")!.map((p) => p.estimatedMaxDiv));
      const minGgDiv = Math.min(...resultsByCategory.get("gg_zero_comp")!.map((p) => p.estimatedMinDiv));

      expect(maxVendorEx).toBeLessThan(minEarlyEx);
      expect(maxEarlyDiv).toBeLessThan(minGgDiv);
    });

    it("handles PoB-format Carrion Core Desolate Crossbow, Ctrl+Alt+C Tempest Coil Breach Ring, and Corrupted Vitalic Ring", async () => {
      const handle = createExileMcpMcpHandler();
      const itemsById = loadItemsById();

      // PoB-format single-section item for Carrion Core Desolate Crossbow
      const pobCarrionCore = `Rarity: RARE
Carrion Core
Desolate Crossbow
Quality: 23
Sockets: S S
LevelReq: 77
Item Level: 82
Implicits: 0
{fractured}14% increased Attack Speed
Adds 49 to 94 Physical Damage
Adds 9 to 197 Lightning Damage
+4.92% to Critical Hit Chance
+5 to Level of all Attack Skills
{desecrated}168% increased Physical Damage
Corrupted`;

      const pricedCrossbow = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: pobCarrionCore,
        league: "HC Conquerors of Wraeclast",
        league_stage: "mid_late",
        allow_heuristic_guess: true,
      });
      expect(pricedCrossbow.item.corrupted).toBe(true);
      expect(pricedCrossbow.item.fractured).toBe(true);
      expect(pricedCrossbow.resolvedPool).toBe("Crossbows");
      expect(pricedCrossbow.estimatedMaxDiv).toBeGreaterThanOrEqual(5);
      expect(pricedCrossbow.tradeSearchUrl).toContain(encodeURIComponent("HC Conquerors of Wraeclast"));
      const crossbowQ = JSON.parse(decodeURIComponent(pricedCrossbow.tradeSearchUrl.split("?q=")[1]!)) as {
        query: { filters?: { misc_filters?: { filters?: { corrupted?: { option?: string }; fractured_item?: { option?: string } } } } };
      };
      expect(crossbowQ.query.filters?.misc_filters?.filters?.corrupted?.option).toBe("true");
      expect(crossbowQ.query.filters?.misc_filters?.filters?.fractured_item?.option).toBe("true");

      // Ctrl+Alt+C Tempest Coil Breach Ring
      const tempestCoil = itemsById.get("breach-ring-ctrl-alt-c-defence-catalyst")!.text;
      const pricedBreach = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: tempestCoil,
        league: "Conquerors of Wraeclast",
        league_stage: "week1_2",
        allow_heuristic_guess: true,
      });
      expect(pricedBreach.resolvedPool).toBe("Rings");
      expect(pricedBreach.item.corrupted).toBe(false);
      // 3x T1 Breach Ring with 3 open affixes refuses a lowball <2 div heuristic quote without live comps.
      expect(pricedBreach.estimatedMaxEx).toBeNull();
      expect(pricedBreach.pricing_confidence).toBe("refused_insufficient_comps");
      expect(pricedBreach.refused_reason).toMatch(/multi-T1\/T2|Breach Ring/i);

      // Corrupted Vitalic Ring
      const vitalicRing = itemsById.get("rakurimosa-grim-band-vitalic-ring")!.text;
      const pricedVitalic = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: vitalicRing,
        league: "Standard",
        league_stage: "mid_late",
        allow_heuristic_guess: true,
      });
      expect(pricedVitalic.item.corrupted).toBe(true);
      expect(pricedVitalic.resolvedPool).toBe("Rings");
      expect(pricedVitalic.tradeSearchUrl).toContain("https://www.pathofexile.com/trade2/search/poe2/Standard?q=");
    });

    it("reflects league_stage (day1_3 vs mid_late) and meta_context demand multiplier sensibly", async () => {
      const handle = createExileMcpMcpHandler();
      const wand = pricingFixtures.find((f) => f.id === "meta-wand-plus5-cold-caster")!;

      const day1 = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: wand.itemText,
        league_stage: "day1_3",
        allow_heuristic_guess: true,
      });
      const midLate = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: wand.itemText,
        league_stage: "mid_late",
        allow_heuristic_guess: true,
      });
      expect(day1.estimatedMaxDiv).toBeLessThan(midLate.estimatedMaxDiv);
      expect(day1.divineInExalted).toBe(45);
      expect(midLate.divineInExalted).toBe(320);

      const noMeta = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: wand.itemText,
        league_stage: "week1_2",
        allow_heuristic_guess: true,
      });
      const hotMeta = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: wand.itemText,
        league_stage: "week1_2",
        allow_heuristic_guess: true,
        meta_context: {
          topAscendancies: [
            { name: "Stormweaver", sharePct: 30 },
            { name: "Chronomancer", sharePct: 12 },
          ],
          hotBases: ["Siphoning Wand"],
        },
      });
      expect(hotMeta.metaDemandMultiplier).toBeGreaterThan(noMeta.metaDemandMultiplier);
      expect(hotMeta.estimatedMaxDiv).toBeGreaterThan(noMeta.estimatedMaxDiv);
    });

    it("recognizes 1.0.0 item classes (Targe, Tower/Crest Shield, Dagger, 1H/2H Sword, Trap, Bladed Spear) and flags legacy pre-1.0 impossible rolls", async () => {
      const handle = createExileMcpMcpHandler();

      const targeItem = `Item Class: Targes
Rarity: Rare
Gale Bastion
Stratified Targe
--------
Block chance: 24%
Armour: 280
Evasion Rating: 310
--------
Item Level: 82
--------
38% increased Block chance
+105 to maximum Life
+41% to Fire Resistance
+39% to Cold Resistance`;
      const pricedTarge = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: targeItem,
        league_stage: "week1_2",
        allow_heuristic_guess: true,
      });
      expect(["Targes", "Shields (STR/DEX)"]).toContain(pricedTarge.resolvedPool);
      expect(pricedTarge.estimatedMaxEx).toBeNull();
      expect(pricedTarge.pricing_confidence).toBe("refused_insufficient_comps");
      expect(pricedTarge.legacyWarnings).toBeUndefined();
      assertGlossaryClean(pricedTarge, "price_item:targe", new Set(["item", "raw", "tradeSearchUrl"]));

      const towerShieldItem = `Item Class: Tower Shields
Rarity: Rare
Iron Bulwark
Tawhoan Tower Shield
--------
Block chance: 26%
Armour: 620
--------
Item Level: 82
--------
38% increased Block chance
+115 to maximum Life
+42% to Fire Resistance
+40% to Cold Resistance`;
      const pricedTowerShield = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: towerShieldItem,
        league_stage: "week1_2",
        allow_heuristic_guess: true,
      });
      expect(["Tower Shields", "Shields (STR)"]).toContain(pricedTowerShield.resolvedPool);
      expect(pricedTowerShield.estimatedMaxEx).toBeNull();
      expect(pricedTowerShield.pricing_confidence).toBe("refused_insufficient_comps");
      expect(pricedTowerShield.legacyWarnings).toBeUndefined();
      assertGlossaryClean(pricedTowerShield, "price_item:tower_shield", new Set(["item", "raw", "tradeSearchUrl"]));

      const crestShieldItem = `Item Class: Crest Shields
Rarity: Rare
Runic Ward
Vaal Crest Shield
--------
Block chance: 24%
Armour: 280
Energy Shield: 120
--------
Item Level: 82
--------
36% increased Block chance
+105 to maximum Life
+40% to Fire Resistance
+38% to Lightning Resistance`;
      const pricedCrestShield = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: crestShieldItem,
        league_stage: "week1_2",
        allow_heuristic_guess: true,
      });
      expect(["Crest Shields", "Shields (STR/INT)"]).toContain(pricedCrestShield.resolvedPool);
      expect(pricedCrestShield.estimatedMaxEx).toBeNull();
      expect(pricedCrestShield.pricing_confidence).toBe("refused_insufficient_comps");
      expect(pricedCrestShield.legacyWarnings).toBeUndefined();
      assertGlossaryClean(pricedCrestShield, "price_item:crest_shield", new Set(["item", "raw", "tradeSearchUrl"]));

      const daggerItem = `Item Class: Daggers
Rarity: Rare
Night Fang
Bloodletting Dagger
--------
Item Level: 82
--------
165% increased Physical Damage
Adds 24 to 42 Physical Damage
22% increased Attack Speed
62% increased Critical Hit Chance
+32% to Critical Damage Bonus`;
      const pricedDagger = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: daggerItem,
        league_stage: "week1_2",
        allow_heuristic_guess: true,
      });
      expect(pricedDagger.resolvedPool).toBe("Daggers");
      expect(pricedDagger.estimatedMaxEx).toBeGreaterThan(20);
      expect(pricedDagger.legacyWarnings).toBeUndefined();
      assertGlossaryClean(pricedDagger, "price_item:dagger", new Set(["item", "raw", "tradeSearchUrl"]));

      const swordItem = `Item Class: One Hand Swords
Rarity: Rare
Arena Edge
Commander Sword
--------
Item Level: 82
--------
168% increased Physical Damage
Adds 26 to 48 Physical Damage
20% increased Attack Speed
60% increased Critical Hit Chance
+4 to Level of all Melee Skills`;
      const pricedSword = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: swordItem,
        league_stage: "week1_2",
        allow_heuristic_guess: true,
      });
      expect(pricedSword.resolvedPool).toBe("One Hand Swords");
      expect(pricedSword.estimatedMaxEx).toBeGreaterThan(20);
      expect(pricedSword.legacyWarnings).toBeUndefined();
      assertGlossaryClean(pricedSword, "price_item:1h_sword", new Set(["item", "raw", "tradeSearchUrl"]));

      const twoHandSwordItem = `Item Class: Two Hand Swords
Rarity: Rare
Titan Edge
Blessed Claymore
--------
Item Level: 82
--------
170% increased Physical Damage
Adds 32 to 60 Physical Damage
20% increased Attack Speed
62% increased Critical Hit Chance
+4 to Level of all Melee Skills`;
      const pricedTwoHandSword = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: twoHandSwordItem,
        league_stage: "week1_2",
        allow_heuristic_guess: true,
      });
      expect(pricedTwoHandSword.resolvedPool).toBe("Two Hand Swords");
      expect(pricedTwoHandSword.estimatedMaxEx).toBeGreaterThan(20);
      expect(pricedTwoHandSword.legacyWarnings).toBeUndefined();
      assertGlossaryClean(pricedTwoHandSword, "price_item:2h_sword", new Set(["item", "raw", "tradeSearchUrl"]));

      const bladedSpearItem = `Item Class: Spears
Rarity: Rare
Ridge Spike
Bladed Spear
--------
Item Level: 82
--------
155% increased Physical Damage
18% increased Attack Speed
58% increased Critical Hit Chance`;
      const pricedBladedSpear = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: bladedSpearItem,
        league_stage: "week1_2",
        allow_heuristic_guess: true,
      });
      expect(pricedBladedSpear.resolvedPool).toBe("Spears");
      assertGlossaryClean(pricedBladedSpear, "price_item:bladed_spear", new Set(["item", "raw", "tradeSearchUrl"]));

      const legacyWand = `Item Class: Wands
Rarity: Rare
Echo Rod
Siphoning Wand
--------
Item Level: 82
--------
+5 to Level of all Cold Spell Skills
95% increased Spell Damage
28% increased Cast Speed`;
      const pricedLegacyWand = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: legacyWand,
        league_stage: "week1_2",
        allow_heuristic_guess: true,
      });
      expect(pricedLegacyWand.caveat).toMatch(/Wand \+3 all \/ \+4 specific/i);
      expect(pricedLegacyWand.caveat).toMatch(/Focus \+1/i);
      expect(pricedLegacyWand.caveat).toMatch(/Staff \+4\/\+?5/i);
      expect(pricedLegacyWand.caveat).toMatch(/suffixes to prefixes/i);
      expect(pricedLegacyWand.legacyWarnings?.length).toBeGreaterThan(0);
      assertGlossaryClean(pricedLegacyWand, "price_item:legacy_wand", new Set(["item", "raw", "tradeSearchUrl"]));

      const legacyFocus = `Item Class: Foci
Rarity: Rare
Old Ward
Tasalian Focus
--------
Energy Shield: 360
--------
Item Level: 82
--------
+2 to Level of all Spell Skills
78% increased Spell Damage`;
      const pricedLegacyFocus = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: legacyFocus,
        league_stage: "week1_2",
        allow_heuristic_guess: true,
      });
      expect(pricedLegacyFocus.caveat).toMatch(/Focus \+1 all/i);
      expect(pricedLegacyFocus.caveat).toMatch(/suffixes to prefixes/i);
      assertGlossaryClean(pricedLegacyFocus, "price_item:legacy_focus", new Set(["item", "raw", "tradeSearchUrl"]));

      const legacyStaff = `Item Class: Staves
Rarity: Rare
Old Spire
Gelid Staff
--------
Item Level: 82
--------
+7 to Level of all Cold Spell Skills
110% increased Spell Damage`;
      const pricedLegacyStaff = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: legacyStaff,
        league_stage: "week1_2",
        allow_heuristic_guess: true,
      });
      expect(pricedLegacyStaff.caveat).toMatch(/Staff \+4 all \/ \+5 specific/i);
      expect(pricedLegacyStaff.caveat).toMatch(/suffixes to prefixes/i);
      assertGlossaryClean(pricedLegacyStaff, "price_item:legacy_staff", new Set(["item", "raw", "tradeSearchUrl"]));

      const legacyJewel = `Item Class: Jewels
Rarity: Rare
Viper Eye
Emerald
--------
Item Level: 82
--------
14% increased Critical Hit Chance
18% increased Critical Damage Bonus`;
      const pricedLegacyJewel = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: legacyJewel,
        league_stage: "week1_2",
        allow_heuristic_guess: true,
      });
      expect(pricedLegacyJewel.caveat).toMatch(/Critical Hit Chance.*removed from Jewels in PoE2 1\.0\.0/i);
      assertGlossaryClean(pricedLegacyJewel, "price_item:legacy_jewel", new Set(["item", "raw", "tradeSearchUrl"]));

      const legacyGloves = `Item Class: Gloves
Rarity: Rare
Spite Grips
Ornate Gauntlets
--------
Armour: 240
--------
Item Level: 82
--------
24% increased Critical Damage Bonus
+88 to maximum Life
+36% to Fire Resistance`;
      const pricedLegacyGloves = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: legacyGloves,
        league_stage: "week1_2",
        allow_heuristic_guess: true,
      });
      expect(pricedLegacyGloves.caveat).toMatch(/Critical Damage Bonus.*removed from Gloves in PoE2 1\.0\.0/i);
      assertGlossaryClean(pricedLegacyGloves, "price_item:legacy_gloves", new Set(["item", "raw", "tradeSearchUrl"]));

      const legacyWeaponCritBow = `Item Class: Bows
Rarity: Rare
Old Volley
Warmonger Bow
--------
Item Level: 82
--------
168% increased Physical Damage
+4.50% to Critical Hit Chance
20% increased Attack Speed`;
      const pricedLegacyWeaponCrit = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: legacyWeaponCritBow,
        league_stage: "week1_2",
        allow_heuristic_guess: true,
      });
      expect(
        pricedLegacyWeaponCrit.legacyWarnings?.some((w) => /local #% increased Critical Hit Chance/i.test(w)),
      ).toBe(true);
      expect(pricedLegacyWeaponCrit.caveat).toMatch(/local #% increased Critical Hit Chance/i);
      assertGlossaryClean(pricedLegacyWeaponCrit, "price_item:legacy_weapon_crit", new Set(["item", "raw", "tradeSearchUrl"]));

      const legacySwordSpear = `Item Class: Spears
Rarity: Rare
Old Pike
Sword Spear
--------
Item Level: 82
--------
155% increased Physical Damage
18% increased Attack Speed`;
      const pricedLegacySwordSpear = await callMcpTool<PriceItemPayload>(handle, "poe2_price_item", {
        item_text: legacySwordSpear,
        league_stage: "week1_2",
        allow_heuristic_guess: true,
      });
      expect(
        pricedLegacySwordSpear.legacyWarnings?.some((w) => /Sword Spear.*Bladed Spear/i.test(w)),
      ).toBe(true);
      expect(pricedLegacySwordSpear.caveat).toMatch(/Sword Spear.*Bladed Spear/i);
      assertGlossaryClean(pricedLegacySwordSpear, "price_item:legacy_sword_spear", new Set(["item", "raw", "tradeSearchUrl"]));
    });
  });

  describe("6. PoE1-Trap Anti-Hallucination Gauntlet (poe2_explain_mechanic + poe2_search_knowledge)", () => {
    interface TrapCase {
      name: string;
      query: string;
      expectedEntryId: string;
      mustContainRegex: RegExp;
    }

    const traps: TrapCase[] = [
      {
        name: "Orb of Scouring",
        query: "Orb of Scouring",
        expectedEntryId: "crafting-removed-levers-tiers",
        mustContainRegex: /NO Orb of Scouring/i,
      },
      {
        name: "Orb of Alteration",
        query: "Orb of Alteration",
        expectedEntryId: "crafting-removed-levers-tiers",
        mustContainRegex: /NO Orb of Alteration/i,
      },
      {
        name: "Crafting Bench (Prefixes Cannot Be Changed)",
        query: "Crafting Bench Prefixes Cannot Be Changed",
        expectedEntryId: "crafting-removed-levers-tiers",
        mustContainRegex: /NO Crafting Bench|Prefixes Cannot Be Changed/i,
      },
      {
        name: "Fossils / Resonators",
        query: "Fossils Resonators",
        expectedEntryId: "crafting-removed-levers-tiers",
        mustContainRegex: /Fossils\/Resonators/i,
      },
      {
        name: "Harvest Reforge",
        query: "Harvest Reforge",
        expectedEntryId: "crafting-removed-levers-tiers",
        mustContainRegex: /Harvest Reforge/i,
      },
      {
        name: "Veiled Orbs",
        query: "Veiled Orbs",
        expectedEntryId: "crafting-removed-levers-tiers",
        mustContainRegex: /Veiled Orbs/i,
      },
      {
        name: "Chaos damage bypassing ES (2x to ES)",
        query: "Chaos damage Energy Shield bypass",
        expectedEntryId: "energy-shield-chaos-ci",
        mustContainRegex: /2x damage to Energy Shield/i,
      },
      {
        name: "75% Block cap (50% in PoE2)",
        query: "75% Block cap",
        expectedEntryId: "block-glancing-deflection",
        mustContainRegex: /50%/i,
      },
      {
        name: "6-link body armour sockets",
        query: "6-link body armour sockets",
        expectedEntryId: "skill-gem-sockets-jewellers-orbs",
        mustContainRegex: /6-link|Jeweller|socket/i,
      },
      {
        name: "T1 = worst vs T1 = best",
        query: "T1 tier worst best",
        expectedEntryId: "crafting-removed-levers-tiers",
        mustContainRegex: /T1 is ALWAYS|Tier 1 \(T1\) is ALWAYS the highest\/best/i,
      },
    ];

    for (const trap of traps) {
      it(`flags PoE1 trap accurately in poe2_explain_mechanic & poe2_search_knowledge: ${trap.name}`, async () => {
        const handle = createExileMcpMcpHandler();

        const explained = await callMcpTool<{
          matched: { id: string; topic: string; summary: string; rules: string[]; poe1Traps: string[] } | null;
          matches: Array<{ id: string; topic: string; summary: string; rules: string[]; poe1Traps: string[] }>;
          coverage_gap?: string;
        }>(handle, "poe2_explain_mechanic", { topic: trap.query });

        expect(explained.matched, `${trap.name} explain matched`).not.toBeNull();
        expect(explained.matched!.id, `${trap.name} explain id`).toBe(trap.expectedEntryId);
        const explainText = [
          explained.matched!.summary,
          ...explained.matched!.rules,
          ...explained.matched!.poe1Traps,
        ].join(" ");
        expect(explainText, `${trap.name} explain text`).toMatch(trap.mustContainRegex);
        assertGlossaryClean(explained, `explain_trap:${trap.name}`);

        const searched = await callMcpTool<{
          results: Array<{ id: string; topic: string; summary: string; rules: string[]; poe1Traps: string[] }>;
          coverage_gap?: string;
        }>(handle, "poe2_search_knowledge", { query: trap.query });

        expect(searched.results.length, `${trap.name} search results`).toBeGreaterThan(0);
        const searchAllText = searched.results
          .map((r) => [r.summary, ...r.rules, ...r.poe1Traps].join(" "))
          .join(" ");
        expect(searchAllText, `${trap.name} search text`).toMatch(trap.mustContainRegex);
        assertGlossaryClean(searched, `search_trap:${trap.name}`);
      });
    }
  });

  describe("7. Scenarios Fixture Integrity (scenarios-crafting-pricing.json)", () => {
    it("loads 10-12 valid crafting/pricing scenarios matching scenarios.json schema", () => {
      const scenariosPath = join(FIXTURES_DIR, "scenarios-crafting-pricing.json");
      expect(existsSync(scenariosPath)).toBe(true);
      const raw = JSON.parse(readFileSync(scenariosPath, "utf8")) as {
        version: number;
        scenarios: ScenarioEntry[];
      };
      expect(raw.version).toBe(1);
      expect(raw.scenarios.length).toBeGreaterThanOrEqual(10);
      expect(raw.scenarios.length).toBeLessThanOrEqual(12);

      const seenIds = new Set<string>();
      for (const sc of raw.scenarios) {
        expect(sc.id.length).toBeGreaterThan(3);
        expect(seenIds.has(sc.id)).toBe(false);
        seenIds.add(sc.id);
        expect((sc.title ?? "").length).toBeGreaterThan(5);
        expect((sc.category ?? "").length).toBeGreaterThan(3);
        expect(sc.prompt.trim().length).toBeGreaterThan(20);
        expect(Array.isArray(sc.expectedTools)).toBe(true);
        expect(sc.expectedTools!.length).toBeGreaterThan(0);
        for (const rel of [...(sc.files ?? []), ...(sc.fixtures ?? [])]) {
          const resolved = resolveFixturePath(rel, FIXTURES_DIR);
          expect(existsSync(resolved), `Missing scenario fixture file: ${rel} (${resolved})`).toBe(true);
        }
      }
    });
  });
});
