import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import { parsePobBuild } from "../pob/parser.js";
import { clearTrade2SearchCache, resetTrade2RateLimitState } from "./search.js";
import {
  detectGiantsBlood,
  detectSubterfugeMask,
  extractSlotItemMetrics,
  findCraftingBases,
  findCraftFixSnipes,
  findCraftSnipes,
  findPobUpgrades,
} from "./toolkit.js";

const DEADEYE_POB = resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-lightning-arrow.pob");
const STORMWEAVER_CI_POB = resolve(process.cwd(), "src/eval/fixtures/pobs/stormweaver-ci-orb-of-storms.pob");
const CHRONO_SWAP_POB = resolve(process.cwd(), "src/eval/fixtures/pobs/chronomancer-spark-weapon-swap.pob");

afterEach(() => {
  clearTrade2SearchCache();
  resetTrade2RateLimitState();
  vi.unstubAllGlobals();
});

describe("trade/toolkit PoE2 Trade2 power tools", () => {
  it("poe2_trade_bases derives T1/sweetspot ilvl, sets Exceptional rune sockets or >20% quality, and handles fractured bases", async () => {
    const offline = await findCraftingBases({
      base_type: "Warmonger Bow",
      target_mods: ["T1 % increased Physical Damage"],
      exceptional: true,
      execute: false,
    });

    expect(offline.executed).toBe(false);
    expect(offline.derived_ilvl).toBeGreaterThanOrEqual(75);
    expect(offline.trade_url).toContain("rune_sockets");
    const q = offline.query as {
      query: {
        filters: {
          equipment_filters?: { filters?: { rune_sockets?: { min?: number } } };
          misc_filters?: { filters?: { corrupted?: { option: string }; mirrored?: { option: string }; sanctified?: { option: string } } };
        };
      };
    };
    expect(q.query.filters.equipment_filters?.filters?.rune_sockets?.min).toBe(3);
    expect(q.query.filters.misc_filters?.filters?.corrupted?.option).toBe("false");
    expect(q.query.filters.misc_filters?.filters?.mirrored?.option).toBe("false");
    expect(q.query.filters.misc_filters?.filters?.sanctified?.option).toBe("false");

    // Non-socketable exceptional base (e.g. Ring) uses quality >= 21 instead of rune_sockets
    const ringExceptional = await findCraftingBases({
      base_type: "Breach Ring",
      exceptional: true,
      fractured_mod: "+# to maximum Life",
      execute: false,
    });
    const ringQuery = ringExceptional.query as {
      query: {
        stats: Array<{ filters: Array<{ id: string }> }>;
        filters: {
          type_filters?: { filters?: { quality?: { min?: number }; rarity?: { option: string } } };
          misc_filters?: { filters?: { fractured_item?: { option: string } } };
        };
      };
    };
    expect(ringQuery.query.filters.type_filters?.filters?.quality?.min).toBe(21);
    expect(ringQuery.query.filters.type_filters?.filters?.rarity?.option).toBe("nonunique");
    expect(ringQuery.query.filters.misc_filters?.filters?.fractured_item?.option).toBe("true");
    expect(ringQuery.query.stats[0]?.filters[0]?.id).toBe("fractured.stat_3299347043");

    // Live mocked execution
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "BASE1", total: 1, result: ["b1"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "b1",
              listing: { price: { amount: 40, currency: "exalted" }, account: { name: "BaseSeller#1" } },
              item: { baseType: "Breach Ring", ilvl: 82, quality: 24, explicitMods: [] },
            },
          ],
        }),
        { status: 200 },
      );
    };
    const live = await findCraftingBases({ base_type: "Breach Ring", exceptional: true }, { fetchImpl: mockFetch });
    expect(live.executed).toBe(true);
    expect(live.live_url).toBe("https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast/BASE1/live");
    expect(live.items).toHaveLength(1);
    for (const w of live.warnings) expect(checkPoe2Copy(w).ok).toBe(true);
  });

  it("poe2_trade_craft_snipe defaults open_affixes=1, injects open prefix/suffix filters, and computes rules-engine finish hints", async () => {
    const offline = await findCraftSnipes({
      category: "accessory.ring",
      keeper_mods: [{ text: "+# to maximum Life", min: 90 }],
      execute: false,
    });
    const q = offline.query as { query: { stats: Array<{ type: string; filters: Array<{ id: string; value?: { min?: number } }> }> } };
    expect(q.query.stats[0]?.filters).toEqual([
      { id: "explicit.stat_3299347043", value: { min: 90 } },
      { id: "pseudo.pseudo_number_of_empty_affix_mods", value: { min: 1 } },
    ]);

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "SNIPE1", total: 1, result: ["s1"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "s1",
              listing: { price: { amount: 2, currency: "divine" }, account: { name: "SnipeSeller#1" } },
              item: {
                name: "Miracle Loop",
                baseType: "Ruby Ring",
                ilvl: 82,
                fracturedMods: ["+42% to Fire Resistance"],
                explicitMods: ["+105 to maximum Life", "+38% to Cold Resistance"],
              },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const live = await findCraftSnipes(
      {
        base_type: "Ruby Ring",
        keeper_mods: [{ text: "+# to maximum Life", min: 90 }, { text: "+#% to Chaos Resistance", min: 20 }],
        open_suffixes: 1,
      },
      { fetchImpl: mockFetch },
    );

    expect(live.executed).toBe(true);
    expect(live.items).toHaveLength(1);
    expect(live.items[0]!.mod_counts).toMatchObject({ fractured: 1, explicit: 2, desecrated: 0 });
    expect(live.items[0]!.validated_finish).toBeDefined();
    expect(live.items[0]!.validated_finish!.open_suffixes).toBeGreaterThanOrEqual(1);
    expect(live.items[0]!.validated_finish!.recommended_action.length).toBeGreaterThan(0);
    for (const w of live.warnings) expect(checkPoe2Copy(w).ok).toBe(true);
  });

  it("poe2_trade_upgrade detects Subterfuge Mask via passiveNodeIds.includes(55193) and ignores inactive variant XML text", async () => {
    const deadeyeRaw = readFileSync(DEADEYE_POB, "utf8");
    const deadeyeBuild = parsePobBuild(deadeyeRaw);
    expect(detectSubterfugeMask(deadeyeBuild)).toBe(true);

    // Stormweaver CI & Chronomancer contain 'Variant: Subterfuge Mask' in inactive unique jewel text, NOT allocated
    const stormweaverRaw = readFileSync(STORMWEAVER_CI_POB, "utf8");
    const stormweaverBuild = parsePobBuild(stormweaverRaw);
    expect(detectSubterfugeMask(stormweaverBuild)).toBe(false);

    const chronoRaw = readFileSync(CHRONO_SWAP_POB, "utf8");
    const chronoBuild = parsePobBuild(chronoRaw);
    expect(detectSubterfugeMask(chronoBuild)).toBe(false);

    // Subterfuge Mask Helmet upgrade on Deadeye fixture (mocked live search)
    const sentBodies: Array<{ query: { stats: Array<{ type: string; filters: unknown[] }> } }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        sentBodies.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: "UPG1", total: 2, result: ["u1", "u2"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "u1",
              listing: { price: { amount: 2, currency: "divine" }, account: { name: "HelmLow#1" } },
              item: {
                name: "Brimstone Hood",
                baseType: "Kamasan Tiara",
                ilvl: 82,
                extended: { es: 280 },
                explicitMods: ["+50 to maximum Energy Shield", "60% increased Energy Shield", "+20% to Fire Resistance"],
              },
            },
            {
              id: "u2",
              listing: { price: { amount: 4, currency: "divine" }, account: { name: "HelmHigh#2" } },
              item: {
                name: "Aether Crown",
                baseType: "Kamasan Tiara",
                ilvl: 84,
                extended: { es: 460 },
                explicitMods: ["+115 to maximum Energy Shield", "120% increased Energy Shield", "+42% to Cold Resistance"],
              },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const helmUpgrade = await findPobUpgrades(
      { code_or_xml: deadeyeRaw, slot: "Helmet", budget_div: 5 },
      { fetchImpl: mockFetch },
    );

    expect(helmUpgrade.build_flags.subterfuge_mask).toBe(true);
    expect(helmUpgrade.category).toBe("armour.helmet");
    expect(
      (helmUpgrade.query as { query: { filters: { type_filters?: { filters?: { rarity?: { option: string } } } } } }).query
        .filters.type_filters?.filters?.rarity?.option,
    ).toBe("rare");
    expect(helmUpgrade.full_weighted_trade_url).toContain("statgroup.0");
    expect(helmUpgrade.live_url).toBeNull();
    expect(helmUpgrade.warnings.some((w) => /live_url omitted/i.test(w))).toBe(true);
    // Unauth POST must NOT send type: "weight"
    expect(sentBodies[0]!.query.stats.some((g) => g.type === "weight")).toBe(false);
    // Re-ranked locally: HelmHigh first
    expect(helmUpgrade.items[0]!.id).toBe("u2");
    expect(helmUpgrade.items[0]!.weighted_score).toBeGreaterThan(helmUpgrade.items[1]!.weighted_score!);

    // CI Stormweaver Helmet upgrade must NOT flag subterfuge_mask and must exclude Life / Chaos Res
    const ciHelm = await findPobUpgrades({
      code_or_xml: stormweaverRaw,
      slot: "Helmet",
      execute: false,
    });
    expect(ciHelm.build_flags.is_ci).toBe(true);
    expect(ciHelm.build_flags.subterfuge_mask).toBe(false);
    expect(
      (ciHelm.query as { query: { filters: { type_filters?: { filters?: { rarity?: { option: string } } } } } }).query
        .filters.type_filters?.filters?.rarity?.option,
    ).toBe("rare");
    const ciHelmCustomRarity = await findPobUpgrades({
      code_or_xml: stormweaverRaw,
      slot: "Helmet",
      rarity: "nonunique",
      execute: false,
    });
    expect(
      (ciHelmCustomRarity.query as { query: { filters: { type_filters?: { filters?: { rarity?: { option: string } } } } } })
        .query.filters.type_filters?.filters?.rarity?.option,
    ).toBe("nonunique");
    const weightFilterIds = (
      (ciHelm.query as { query: { stats: Array<{ filters: Array<{ id: string }> }> } }).query.stats[0]?.filters ?? []
    ).map((f) => f.id);
    expect(weightFilterIds).not.toContain("explicit.stat_3299347043"); // no Life
    expect(weightFilterIds).not.toContain("explicit.stat_2923486259"); // no Chaos Res
    for (const w of ciHelm.warnings) expect(checkPoe2Copy(w).ok).toBe(true);
  });

  it("exposes poe2_trade_bases, poe2_trade_craft_snipe, and poe2_trade_upgrade via MCP with glossary-clean descriptions", async () => {
    const handle = createExileMcpMcpHandler({ profile: "full" });
    const list = await handle({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const tools = (list?.result as { tools: Array<{ name: string; description: string }> }).tools;

    for (const toolName of ["poe2_trade_bases", "poe2_trade_craft_snipe", "poe2_trade_upgrade"]) {
      const found = tools.find((t) => t.name === toolName);
      expect(found, `Missing tool ${toolName}`).toBeDefined();
      expect(checkPoe2Copy(found!.description), `Glossary check failed on ${toolName}`).toEqual({ ok: true, issues: [] });
    }
  });

  it("resolves Quiver slot from Weapon 2 without exceeding +1 Projectile Skills cap and discounts 20% Q weapon baseline", async () => {
    const deadeyeRaw = readFileSync(DEADEYE_POB, "utf8");
    const sentBodies: Array<{ sort: Record<string, string>; query: { stats: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }> } }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        sentBodies.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: "QUIV1", total: 0, result: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    };

    const quiverRes = await findPobUpgrades(
      { code_or_xml: deadeyeRaw, slot: "Quiver", budget_div: 5 },
      { fetchImpl: mockFetch },
    );
    expect(quiverRes.category).toBe("armour.quiver");
    expect(quiverRes.current_slot_metrics).not.toBeNull();
    expect(sentBodies[0]!.sort).toEqual({ price: "desc" });
    const fullWeightFilters = (
      quiverRes.query as { query: { stats: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }> } }
    ).query.stats[0]!.filters;
    const projFilter = fullWeightFilters.find((f) => f.id === "explicit.stat_1202301673");
    expect(projFilter).toBeDefined();
    expect(projFilter?.value?.min).toBeUndefined();

    // Bow slot discounts 20% quality pDPS so 0% Q steals pass min_dps
    const bowXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
      <Items>
        <Item id="1">Rarity: RARE
Storm Bow
Warmonger Bow
Item Level: 82
Quality: +20%
Physical Dmg: 300-500
Elemental Dmg: 50-100
Attacks per Second: 1.5
Implicits: 0
+140% increased Physical Damage
        </Item>
        <Slot name="Weapon 1" itemId="1"/>
      </Items>
    </PathOfBuilding2>`;
    const bowUpgrade = await findPobUpgrades({ code_or_xml: bowXml, slot: "Bow", execute: false });
    const minDps = (
      bowUpgrade.query as { query: { filters?: { equipment_filters?: { filters?: { dps?: { min?: number } } } } } }
    ).query.filters?.equipment_filters?.filters?.dps?.min;
    // Equipped: physAvg=400*1.5=600 pDPS (at 20% Q -> 500 0%Q pDPS) + eleAvg=75*1.5=112.5 eDPS => 612.5 0%Q DPS -> 0.9*612.5 = 551 (well below 712.5*0.9=641)
    expect(minDps).toBe(551);
  });

  it("defaults plain poe2_trade_bases searches to white/normal rarity and supports poe2_trade_craft_fix_snipe", async () => {
    const plainWhite = await findCraftingBases({
      base_type: "Warmonger Bow",
      min_ilvl: 82,
      execute: false,
    });
    const plainQuery = plainWhite.query as {
      query: { filters?: { type_filters?: { filters?: { rarity?: { option?: string } } } } };
    };
    expect(plainQuery.query.filters?.type_filters?.filters?.rarity?.option).toBe("normal");

    const fixOffline = await findCraftFixSnipes({
      category: "weapon.bow",
      fix_method: "forgemark",
      keeper_mods: [{ text: "+# to Level of all Projectile Skills", min: 4 }],
      execute: false,
    });
    expect(fixOffline.executed).toBe(false);
    const fixQ = fixOffline.query as {
      query: {
        filters?: {
          type_filters?: { filters?: { rarity?: { option?: string } } };
          misc_filters?: { filters?: { fractured_item?: { option?: string } } };
        };
      };
    };
    expect(fixQ.query.filters?.type_filters?.filters?.rarity?.option).toBe("rare");
    expect(fixQ.query.filters?.misc_filters?.filters?.fractured_item?.option).toBe("false");

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "FIX1", total: 1, result: ["f1"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "f1",
              listing: { price: { amount: 2, currency: "divine" } },
              item: {
                name: "Brood Bow",
                baseType: "Warmonger Bow",
                ilvl: 82,
                explicitMods: [
                  "+4 to Level of all Projectile Skills",
                  "+140% increased Physical Damage",
                  "+12% increased Light Radius",
                ],
                desecratedMods: ["Adds 12 to 24 Fire Damage"],
              },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const liveFix = await findCraftFixSnipes(
      {
        base_type: "Warmonger Bow",
        fix_method: "forgemark",
        forgemark_tier: "perfect",
        keeper_mods: ["+# to Level of all Projectile Skills"],
        target_replacement_mods: ["Critical Hit Chance"],
      },
      { fetchImpl: mockFetch },
    );
    expect(liveFix.executed).toBe(true);
    expect(liveFix.items).toHaveLength(1);
    expect(liveFix.items[0]!.eligible_for_reforge).toBe(true);
    expect(liveFix.items[0]!.fix_plan.method).toBe("forgemark");
    expect(liveFix.items[0]!.fix_plan.recommended_currency).toBe("Sovereign Iron Forgemark");
    expect(liveFix.items[0]!.fix_plan.fixable_junk_mods).toEqual(["+12% increased Light Radius"]);
    expect(liveFix.items[0]!.fix_plan.desecrated_blocker_warning).toMatch(/Desecrated mods cannot be fractured/i);
    for (const g of liveFix.rules_engine_guidance) {
      expect(checkPoe2Copy(g).ok).toBe(true);
    }
    for (const step of liveFix.items[0]!.fix_plan.steps) {
      expect(checkPoe2Copy(step).ok).toBe(true);
    }
  });

  it("extractSlotItemMetrics parses multi-range elemental + chaos damage and dual resists/attributes", () => {
    const metrics = extractSlotItemMetrics({
      slot: "Weapon 1",
      name: "Chaos Storm",
      base: "Warmonger Bow",
      rarity: "RARE",
      quality: 20,
      implicits: ["+16% to Fire and Cold Resistances"],
      explicits: ["+20 to Strength and Dexterity"],
      isSwap: false,
      raw: [
        "Rarity: RARE",
        "Chaos Storm",
        "Warmonger Bow",
        "Quality: +20%",
        "Physical Damage: 100-200",
        "Elemental Damage: 20-40, 10-50",
        "Chaos Damage: 30-50",
        "Attacks per Second: 1.5",
      ].join("\n"),
    });
    expect(metrics).not.toBeNull();
    // physAvg=150 -> pdps=225; eleAvg=30+30=60; chaosAvg=40 -> totalAvg=250 -> dps=375
    expect(metrics!.pdps).toBe(225);
    expect(metrics!.dps).toBe(375);
    expect(metrics!.fireRes).toBe(16);
    expect(metrics!.coldRes).toBe(16);
    expect(metrics!.str).toBe(20);
    expect(metrics!.dex).toBe(20);
  });

  it("findPobUpgrades enforces hard andStats and post-filters listings violating resist/attribute/spirit deficits (including amulets)", async () => {
    const amuletPob = `<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Infernalist" level="90">
        <PlayerStat stat="FireResist" value="75"/>
        <PlayerStat stat="ColdResist" value="75"/>
        <PlayerStat stat="LightningResist" value="75"/>
        <PlayerStat stat="ChaosResist" value="0"/>
        <PlayerStat stat="Str" value="100"/>
        <PlayerStat stat="Dex" value="100"/>
        <PlayerStat stat="Int" value="160"/>
        <PlayerStat stat="ReqStr" value="100"/>
        <PlayerStat stat="ReqDex" value="80"/>
        <PlayerStat stat="ReqInt" value="150"/>
        <PlayerStat stat="Spirit" value="150"/>
        <PlayerStat stat="SpiritUnreserved" value="5"/>
      </Build>
      <Items>
        <Item id="1">Rarity: RARE
Soul Talisman
Solar Amulet
Item Level: 82
Implicits: 1
+15 to Spirit
+30 to Spirit
+35% to Fire Resistance
+25 to Intelligence
        </Item>
        <Slot name="Amulet" itemId="1"/>
      </Items>
    </PathOfBuilding2>`;

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "AMU1", total: 2, result: ["bad1", "good1"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "bad1",
              listing: { price: { amount: 2, currency: "divine" } },
              item: {
                name: "Brick Amulet",
                baseType: "Solar Amulet",
                ilvl: 82,
                explicitMods: ["+10% to Fire Resistance"],
              },
            },
            {
              id: "good1",
              listing: { price: { amount: 4, currency: "divine" } },
              item: {
                name: "Compliant Amulet",
                baseType: "Solar Amulet",
                ilvl: 82,
                explicitMods: ["+40 to Spirit", "+40% to Fire Resistance", "+25 to Intelligence"],
              },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const res = await findPobUpgrades(
      { code_or_xml: amuletPob, slot: "Amulet", budget_div: 5 },
      { fetchImpl: mockFetch },
    );

    const qStats = (res.query as { query: { stats: Array<{ type: string; filters: Array<{ id: string; value?: { min?: number } }> }> } }).query.stats;
    const andGroup = qStats.find((g) => g.type === "and");
    expect(andGroup).toBeDefined();
    const andIds = andGroup!.filters.map((f) => f.id);
    expect(andIds).toContain("pseudo.pseudo_total_fire_resistance");
    expect(andIds).toContain("pseudo.pseudo_total_intelligence");
    expect(andIds).toContain("explicit.stat_3981240776");
    // Post-filter drops Brick Amulet and keeps Compliant Amulet
    expect(res.items.map((i) => i.id)).toEqual(["good1"]);
    expect(res.warnings.join("|")).toMatch(/Dropped 1 listing/);
  });

  it("infers DoT archetypes without hit/crit weights, rejects unknown weapon slot, parses item.runes, and warns on unresolved_stats", async () => {
    const bleedXml = `<PathOfBuilding2>
      <Build className="Huntress" ascendClassName="Ritualist" level="90" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Rake" level="20" enabled="true"/></Skill>
      </Skills>
      <Items>
        <Item id="1">Rarity: RARE
Iron Band
Prismatic Ring
Implicits: 0
+20 to Strength</Item>
        <Slot name="Ring 1" itemId="1"/>
      </Items>
      <PlayerStat stat="CombinedDPS" value="500000"/>
      <PlayerStat stat="BleedDPS" value="460000"/>
      <PlayerStat stat="TotalDPS" value="40000"/>
      <PlayerStat stat="Spirit" value="100"/>
      <PlayerStat stat="SpiritUnreserved" value="10"/>
    </PathOfBuilding2>`;

    const bleedRing = await findPobUpgrades({ code_or_xml: bleedXml, slot: "Ring 1", execute: false });
    expect(bleedRing.build_flags.archetype).toBe("bleed");
    const bleedWeights = (
      (bleedRing.query as { query: { stats: Array<{ filters: Array<{ id: string }> }> } }).query.stats[0]?.filters ?? []
    ).map((f) => f.id);
    expect(bleedWeights).toContain("explicit.stat_3032590688"); // Flat Phys
    expect(bleedWeights).not.toContain("explicit.stat_1754445556"); // No Flat Lightning on pure bleed

    const bleedGloves = await findPobUpgrades({ code_or_xml: bleedXml, slot: "Gloves", execute: false });
    const gloveWeights = (
      (bleedGloves.query as { query: { stats: Array<{ filters: Array<{ id: string }> }> } }).query.stats[0]?.filters ?? []
    ).map((f) => f.id);
    expect(gloveWeights).not.toContain("explicit.stat_587431675"); // No Crit Chance on pure bleed

    // Unknown weapon base + skill must throw instead of silently defaulting to weapon.bow
    const unknownWeaponXml = `<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Titan" level="85"/>
    </PathOfBuilding2>`;
    await expect(findPobUpgrades({ code_or_xml: unknownWeaponXml, slot: "Weapon 1", execute: false })).rejects.toThrow(
      /Cannot infer Trade2 weapon category/i,
    );

    // extractSlotItemMetrics counts bare socketed rune stats
    const helmetWithRunes = extractSlotItemMetrics({
      slot: "Helmet",
      name: "Rune Crown",
      base: "Kamasan Tiara",
      rarity: "RARE",
      runes: ["Desert Rune", "Soul Core of Tacati"],
      implicits: [],
      explicits: [],
      isSwap: false,
      raw: "Rarity: RARE\nRune Crown\nKamasan Tiara",
    });
    expect(helmetWithRunes?.fireRes).toBe(14);
    expect(helmetWithRunes?.chaosRes).toBe(13);

    const citaqualotlHelm = extractSlotItemMetrics({
      slot: "Helmet",
      name: "Core Crown",
      base: "Kamasan Tiara",
      rarity: "RARE",
      runes: ["Soul Core of Citaqualotl", "Soul Core of Citaqualotl"],
      implicits: [],
      explicits: [],
      isSwap: false,
      raw: "Rarity: RARE\nCore Crown\nKamasan Tiara",
    });
    expect(citaqualotlHelm?.fireRes).toBe(12);
    expect(citaqualotlHelm?.coldRes).toBe(12);
    expect(citaqualotlHelm?.lightningRes).toBe(12);

    // unresolved_stats surfaced as warning
    const unresolvedBases = await findCraftingBases({
      base_type: "Breach Ring",
      fractured_mod: "totally nonexistent fake mod xyzzy",
      execute: false,
    });
    expect(unresolvedBases.unresolved_stats.length).toBeGreaterThan(0);
    expect(unresolvedBases.warnings.some((w) => /Unresolved trade stat filter/i.test(w))).toBe(true);
  });

  it("resolves Giant's Blood dual-wielded 2H weapons and 1H/2H bases via bases-1.0.json", async () => {
    const giantsBloodXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="96" mainSocketGroup="1"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="32349"/>
      </Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Cyclone" level="20" enabled="true"/></Skill>
      </Skills>
      <Items>
        <Item id="1">Rarity: RARE
Doom Cleaver
Greatsword
Quality: +20%
Physical Dmg: 260-520
Attacks per Second: 1.20
Implicits: 0
+140% increased Physical Damage</Item>
        <Item id="2">Rarity: RARE
Dawn Edge
Holy Longsword
Quality: +20%
Physical Dmg: 220-380
Attacks per Second: 1.35
Implicits: 0
+120% increased Physical Damage</Item>
        <Slot name="Weapon 1" itemId="1"/>
        <Slot name="Weapon 2" itemId="2"/>
      </Items>
      <PlayerStat stat="Str" value="380"/>
      <PlayerStat stat="Dex" value="220"/>
    </PathOfBuilding2>`;

    const w1 = await findPobUpgrades({ code_or_xml: giantsBloodXml, slot: "Weapon 1", execute: false });
    expect(w1.category).toBe("weapon.twosword");
    expect(w1.build_flags.giants_blood).toBe(true);
    expect(w1.warnings.some((w) => /Giant's Blood/i.test(w) && /weapon\.twosword/.test(w))).toBe(true);

    const w2 = await findPobUpgrades({ code_or_xml: giantsBloodXml, slot: "Weapon 2", execute: false });
    expect(w2.category).toBe("weapon.twosword");
    expect(w2.build_flags.giants_blood).toBe(true);
    expect(w2.warnings.some((w) => /Giant's Blood/i.test(w) && /weapon\.twosword/.test(w))).toBe(true);

    // Non-allocated build mentioning Giant's Blood only in a From Nothing jewel must not trigger detectGiantsBlood
    const fromNothingXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="90"/>
      <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="100"/></Tree>
      <Items>
        <Item id="1">Rarity: UNIQUE
From Nothing
Diamond
Implicits: 0
Passives in Radius of Giant's Blood can be Allocated without being connected to your tree</Item>
        <Item id="2">Rarity: RARE
Night Blade
Dark Blade
Implicits: 0</Item>
        <Slot name="Weapon 1" itemId="2"/>
      </Items>
    </PathOfBuilding2>`;
    expect(detectGiantsBlood(parsePobBuild(fromNothingXml))).toBe(false);
    const oneHandRes = await findPobUpgrades({ code_or_xml: fromNothingXml, slot: "Weapon 1", execute: false });
    expect(oneHandRes.category).toBe("weapon.onesword");
    expect(oneHandRes.build_flags.giants_blood).toBe(false);

    // Spot-check other 2H/1H base types resolved accurately via bases-1.0.json
    const makeWeaponXml = (base: string) => `<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Titan" level="90"/>
      <Items>
        <Item id="1">Rarity: RARE\nTest\n${base}\nImplicits: 0</Item>
        <Slot name="Weapon 1" itemId="1"/>
      </Items>
    </PathOfBuilding2>`;
    const cases: Array<[string, string]> = [
      ["Cursed Blade", "weapon.twosword"],
      ["Executioner Greataxe", "weapon.twoaxe"],
      ["Reaver Glaive", "weapon.twoaxe"],
      ["Oak Greathammer", "weapon.twomace"],
      ["Long Quarterstaff", "weapon.warstaff"],
      ["Ashen Staff", "weapon.staff"],
      ["Hook Axe", "weapon.oneaxe"],
      ["Spiked Club", "weapon.onemace"],
    ];
    for (const [base, expectedCategory] of cases) {
      const res = await findPobUpgrades({ code_or_xml: makeWeaponXml(base), slot: "Weapon 1", execute: false });
      expect(res.category, `Expected ${base} -> ${expectedCategory}`).toBe(expectedCategory);
    }
    // 2H Axe query must use attack-weapon weights (+Melee Skills), not caster weights
    const axeRes = await findPobUpgrades({ code_or_xml: makeWeaponXml("Executioner Greataxe"), slot: "Weapon 1", execute: false });
    const axeWeightIds = (
      (axeRes.query as { query: { stats: Array<{ filters: Array<{ id: string }> }> } }).query.stats[0]?.filters ?? []
    ).map((f) => f.id);
    expect(axeWeightIds).toContain("explicit.stat_9187492");
    expect(axeWeightIds).not.toContain("explicit.stat_124131830");
  });

  it("detects Kalandra's Touch across apostrophe encodings, Ring 1/Ring 2/generic Ring/non-ring slots, and applies 2x leverage", async () => {
    const mkKalandraXml = (kalandraSlot: "Ring 1" | "Ring 2", kalandraName: string, otherSlot: "Ring 1" | "Ring 2") => `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
      <Items>
        <Item id="1">Rarity: UNIQUE
${kalandraName}
Ring
Implicits: 0
Reflects your other Ring
        </Item>
        <Item id="2">Rarity: RARE
Eagle Loop
Ruby Ring
Implicits: 0
+20% to Fire Resistance
        </Item>
        <Item id="3">Rarity: RARE
Aether Crown
Kamasan Tiara
Implicits: 0
+10% to Cold Resistance
        </Item>
        <Slot name="${kalandraSlot}" itemId="1"/>
        <Slot name="${otherSlot}" itemId="2"/>
        <Slot name="Helmet" itemId="3"/>
      </Items>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="FireResistOverCap" value="7"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="ColdResistOverCap" value="35"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="LightningResistOverCap" value="4"/>
    </PathOfBuilding2>`;

    // Plain apostrophe in Ring 1 -> querying Ring 2 gets 2x leverage
    const r2 = await findPobUpgrades({
      code_or_xml: mkKalandraXml("Ring 1", "Kalandra's Touch", "Ring 2"),
      slot: "Ring 2",
      execute: false,
    });
    expect(r2.build_flags.kalandra_touch_mirrored).toBe(true);
    expect(r2.warnings.some((w) => /Kalandra's Touch detected in Ring 1.*2x stat leverage/i.test(w))).toBe(true);
    // Uncapped fire = 82%; removing Eagle Loop (20%) + Kalandra reflection (20%) leaves 42% -> build deficit 33%
    expect(r2.post_removal_deficits.fireRes).toBe(33);
    // Single-ring Trade2 filter asks for ceil(33/2) = 17% (not 33%!)
    const r2Stats = (
      r2.query as { query: { stats: Array<{ type: string; filters: Array<{ id: string; value?: { min?: number; weight?: number } }> }> } }
    ).query.stats;
    const r2And = r2Stats.find((g) => g.type === "and");
    expect(r2And?.filters.find((f) => f.id === "pseudo.pseudo_total_fire_resistance")?.value?.min).toBe(17);
    const r2Weight = r2Stats.find((g) => g.type === "weight");
    // Doubled fire weight (1.3 * 2 = 2.6)
    expect(r2Weight?.filters.find((f) => f.id === "explicit.stat_3372524247")?.value?.weight).toBeCloseTo(2.6);

    // XML-encoded &apos; in Ring 2 -> querying Ring 1
    const r1Apos = await findPobUpgrades({
      code_or_xml: mkKalandraXml("Ring 2", "Kalandra&apos;s Touch", "Ring 1"),
      slot: "Ring 1",
      execute: false,
    });
    expect(r1Apos.build_flags.kalandra_touch_mirrored).toBe(true);
    expect(r1Apos.warnings.some((w) => /Kalandra's Touch detected in Ring 2/i.test(w))).toBe(true);

    // XML-encoded &#39; in Ring 1 -> querying generic "Ring" resolves Eagle Loop on Ring 2
    const genericRing = await findPobUpgrades({
      code_or_xml: mkKalandraXml("Ring 1", "Kalandra&#39;s Touch", "Ring 2"),
      slot: "Ring",
      execute: false,
    });
    expect(genericRing.build_flags.kalandra_touch_mirrored).toBe(true);
    expect(genericRing.current_slot_metrics?.fireRes).toBe(20);
    expect(genericRing.post_removal_deficits.fireRes).toBe(33);

    // Non-ring slot (Helmet) reports build-level flag without doubling Helmet weights
    const helm = await findPobUpgrades({
      code_or_xml: mkKalandraXml("Ring 1", "Kalandra's Touch", "Ring 2"),
      slot: "Helmet",
      execute: false,
    });
    expect(helm.build_flags.kalandra_touch_mirrored).toBe(true);
    const helmWeight = (
      helm.query as { query: { stats: Array<{ type: string; filters: Array<{ id: string; value?: { weight?: number } }> }> } }
    ).query.stats.find((g) => g.type === "weight");
    expect(helmWeight?.filters.find((f) => f.id === "explicit.stat_3372524247")?.value?.weight).toBeCloseTo(0.8);

    // Querying the Kalandra slot itself reports the flag and warns about removing 2x leverage
    const kalandraSelf = await findPobUpgrades({
      code_or_xml: mkKalandraXml("Ring 1", "Kalandra's Touch", "Ring 2"),
      slot: "Ring 1",
      execute: false,
    });
    expect(kalandraSelf.build_flags.kalandra_touch_mirrored).toBe(true);
    expect(kalandraSelf.warnings.some((w) => /removes 2x mirror leverage/i.test(w))).toBe(true);

    // Dual Kalandra's Touch cannot reflect each other
    const dualKalandraXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
      <Items>
        <Item id="1">Rarity: UNIQUE
Kalandra's Touch
Ring
Implicits: 0</Item>
        <Item id="2">Rarity: UNIQUE
Kalandra's Touch
Ring
Implicits: 0</Item>
        <Slot name="Ring 1" itemId="1"/>
        <Slot name="Ring 2" itemId="2"/>
      </Items>
    </PathOfBuilding2>`;
    const dualRes = await findPobUpgrades({ code_or_xml: dualKalandraXml, slot: "Ring 2", execute: false });
    expect(dualRes.build_flags.kalandra_touch_mirrored).toBe(false);
  });

  it("computes PoE2 1.0 -30% Exposure overcap deficits (maxRes + 30%) and next_action when executed is false", async () => {
    const exposedXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
      <Items>
        <Item id="1">Rarity: RARE
Ember Loop
Ruby Ring
Implicits: 0
+35% to Fire Resistance
        </Item>
        <Slot name="Ring 1" itemId="1"/>
      </Items>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="FireResistOverCap" value="7"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="ColdResistOverCap" value="35"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="LightningResistOverCap" value="4"/>
      <PlayerStat stat="ChaosResist" value="57"/>
    </PathOfBuilding2>`;

    const offline = await findPobUpgrades({ code_or_xml: exposedXml, slot: "Ring 1", execute: false });
    // Base cap deficits match thread 947b0185
    expect(offline.post_removal_deficits.fireRes).toBe(28);
    expect(offline.post_removal_deficits.coldRes).toBe(0);
    expect(offline.post_removal_deficits.lightningRes).toBe(0);
    expect(offline.post_removal_deficits.chaosRes).toBe(18);
    // Exposure overcap deficits (against 75 + 30 = 105%)
    expect(offline.exposure_overcap_deficits).toEqual({
      fireRes: 58,
      coldRes: 0,
      lightningRes: 26,
    });
    expect(offline.exposure_warning).toMatch(/Exposure overcap gap/i);
    expect(offline.exposure_warning).toMatch(/Fire 47% uncapped \(17% post-Exposure, need \+58% for 105%\)/);
    expect(offline.exposure_warning).toMatch(/Lightning 79% uncapped \(49% post-Exposure, need \+26% for 105%\)/);
    expect(offline.warnings).toContain(offline.exposure_warning);
    expect(checkPoe2Copy(offline.exposure_warning!).ok).toBe(true);

    // Offline mode emits clear next_action
    expect(offline.executed).toBe(false);
    expect(offline.next_action).toMatch(/execute:\s*true/i);
    expect(offline.next_action).toMatch(/budget_div/i);
    expect(checkPoe2Copy(offline.next_action!).ok).toBe(true);

    // Respects elevated max resistances (80% cap -> 110% threshold)
    const elevatedXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
      <Items>
        <Item id="1">Rarity: RARE\nPlain Band\nIron Ring\nImplicits: 0</Item>
        <Slot name="Ring 1" itemId="1"/>
      </Items>
      <PlayerStat stat="FireResist" value="80"/>
      <PlayerStat stat="FireResistMax" value="80"/>
      <PlayerStat stat="FireResistOverCap" value="25"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="ColdResistOverCap" value="40"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="LightningResistOverCap" value="40"/>
    </PathOfBuilding2>`;
    const elevated = await findPobUpgrades({ code_or_xml: elevatedXml, slot: "Ring 1", execute: false });
    expect(elevated.exposure_overcap_deficits).toEqual({ fireRes: 5, coldRes: 0, lightningRes: 0 });
    expect(elevated.exposure_warning).toMatch(/for 110%/);

    // Fully overcapped build returns zero deficits and null warning
    const safeXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
      <Items>
        <Item id="1">Rarity: RARE\nPlain Band\nIron Ring\nImplicits: 0</Item>
        <Slot name="Ring 1" itemId="1"/>
      </Items>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="FireResistOverCap" value="35"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="ColdResistOverCap" value="35"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="LightningResistOverCap" value="35"/>
    </PathOfBuilding2>`;
    const safe = await findPobUpgrades({ code_or_xml: safeXml, slot: "Ring 1", execute: false });
    expect(safe.exposure_overcap_deficits).toEqual({ fireRes: 0, coldRes: 0, lightningRes: 0 });
    expect(safe.exposure_warning).toBeNull();

    // Live executed call omits next_action
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "EXP1", total: 0, result: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    };
    const live = await findPobUpgrades(
      { code_or_xml: safeXml, slot: "Ring 1", budget_div: 5, execute: true },
      { fetchImpl: mockFetch },
    );
    expect(live.executed).toBe(true);
    expect(live.next_action).toBeUndefined();
  });
});
