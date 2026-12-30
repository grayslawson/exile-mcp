import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import { encodeXmlToPobCode } from "../pob/parser.js";
import { resetTrade2RateLimitState } from "./search.js";
import { findPobUpgrades } from "./toolkit.js";
import {
  buildDirectItemTradeUrl,
  candidateStats,
  computeSlotConstraints,
  evaluateCandidateConstraints,
  resolveCurrentItem,
  searchUpgrades,
  simulateDps,
  sumModLines,
  verifySwap,
  type UpgradeCharacter,
} from "./upgradeSearch.js";

const character: UpgradeCharacter = {
  level: 85,
  resists: { fire: 60, cold: 75, lightning: 70, chaos: 10 },
  attributes: { str: 50, dex: 200, int: 100 },
  min_attributes: { str: 0, dex: 180, int: 90 },
  spirit: { total: 100, used: 95 },
  defence_profile: "evasion",
};
const current = { fire_res: 30, cold_res: 10, light_res: 20, dex: 40, spirit: 0, charm_slots: 2 };

describe("computeSlotConstraints", () => {
  const c = computeSlotConstraints(character, current, "belt");
  it("computes per-element min resist, attribute minimum and spirit minimum", () => {
    expect(c.min_res).toEqual({ fire: 45, cold: 10, lightning: 25, chaos: 0 });
    expect(c.min_attributes).toEqual({ str: 0, dex: 20, int: 0 });
    expect(c.min_spirit).toBe(0);
    expect(computeSlotConstraints(character, { ...current, spirit: 10 }, "ring").min_spirit).toBe(5);
    expect(computeSlotConstraints({ ...character, spirit: { total: 100, used: 100 } }, current, "ring").min_spirit).toBe(0);
    expect(computeSlotConstraints({ ...character, spirit: { total: 100, used: 100 } }, { spirit: 30 }, "ring").min_spirit).toBe(30);
  });
  it("adds +10% to elemental resists for poe.ninja sources (PoE2 1.0)", () => {
    const n = computeSlotConstraints({ ...character, poe_ninja_source: true }, current, "ring");
    expect(n.min_res).toEqual({ fire: 35, cold: 0, lightning: 15, chaos: 0 });
  });
  it("guards Strength requirement only when character has no Str, plus level and 2-charm belts", () => {
    expect(c.str_req_max).toBeNull(); // character has str: 50
    expect(computeSlotConstraints({ ...character, attributes: { str: 0, dex: 200, int: 100 } }, current, "belt").str_req_max).toBe(0);
    expect(computeSlotConstraints({ ...character, defence_profile: "armour", attributes: { str: 0 } }, current, "belt").str_req_max).toBeNull();
    expect(c.max_req_level).toBe(85);
    expect(c.min_charm_slots).toBe(2);
    expect(computeSlotConstraints(character, current, "ring").min_charm_slots).toBeNull();
  });
  it("handles min_chaos_res and attribute bonus preferences", () => {
    const p = computeSlotConstraints(character, current, "ring", { min_chaos_res: 20, want_attributes: ["dex"], min_attribute_bonus: 50 });
    expect(p.min_res.chaos).toBe(10);
    expect(p.min_attributes.dex).toBe(50);
  });
  it("accounts for resist_overcap in computeSlotConstraints and verifySwap", () => {
    const overcappedChar: UpgradeCharacter = {
      level: 90,
      resists: { fire: 75, cold: 75, lightning: 75 },
      resist_overcap: { fire: 30 },
    };
    const curr = { fire_res: 30 };
    const overcappedConstraints = computeSlotConstraints(overcappedChar, curr, "ring");
    expect(overcappedConstraints.min_res.fire).toBe(0);
    expect(verifySwap(overcappedChar, curr, { fire_res: 0 }, overcappedConstraints, 80)).toEqual([]);
  });
});

describe("verifySwap", () => {
  const c = computeSlotConstraints(character, current, "belt", { exclude_flat_elements: ["fire"] });
  it("rejects hard-constraint violations with reasons", () => {
    const reasons = verifySwap(character, current, { fire_res: 10, cold_res: 20, light_res: 30, dex: 10, charm_slots: 1, flat_fire: 5 }, c, 90);
    expect(reasons.join("|")).toMatch(/level 90/);
    expect(reasons.join("|")).toMatch(/fire resist/);
    expect(reasons.join("|")).toMatch(/dex 10/);
    expect(reasons.join("|")).toMatch(/charm slots 1/);
    expect(reasons.join("|")).toMatch(/excluded flat fire/);
  });
  it("accepts a compliant candidate", () => {
    expect(verifySwap(character, current, { fire_res: 45, cold_res: 10, light_res: 25, dex: 20, charm_slots: 2 }, c, 80)).toEqual([]);
  });
});

describe("simulateDps", () => {
  const profile = { base_phys: 100, inc_generic_pct: 100, inc_cold_pct: 50, inc_as_pct: 20, cold_pen_mult: 1.2 };
  it("scores more attack speed and cold damage higher and scales baseline DPS", () => {
    const same = simulateDps(profile, { attack_speed_pct: 10 }, { attack_speed_pct: 10 }, 1000);
    expect(same.delta_pct).toBe(0);
    expect(same.projected_dps).toBe(1000);
    const better = simulateDps(profile, { attack_speed_pct: 10 }, { attack_speed_pct: 20, inc_cold_pct: 30 }, 1000);
    expect(better.delta_pct).toBeGreaterThan(10);
    expect(better.projected_dps).toBeGreaterThan(1100);
  });
  it("converts 80% of physical to cold and labels output as heuristic_cold_attack_estimate", () => {
    const r = simulateDps({ base_phys: 0 }, {}, { flat_phys: 100 });
    expect(r.baseline).toBe(0);
    expect(r.projected).toBe(100);
    expect(r.calculation).toBe("heuristic_cold_attack_estimate");
  });

  it("supports min_rarity and min_move_speed in constraints, verifySwap, and Trade2 queries", async () => {
    const c = computeSlotConstraints(character, current, "boots", { min_rarity: 25, min_move_speed: 30 });
    expect(c.min_rarity).toBe(25);
    expect(c.min_move_speed).toBe(30);

    const bad = verifySwap(character, current, { fire_res: 45, cold_res: 10, light_res: 25, dex: 20, rarity: 10, move_speed: 20 }, c, 80);
    expect(bad.join("|")).toMatch(/rarity 10% < 25%/);
    expect(bad.join("|")).toMatch(/movement speed 20% < 30%/);

    const good = verifySwap(character, current, { fire_res: 45, cold_res: 10, light_res: 25, dex: 20, rarity: 30, move_speed: 35 }, c, 80);
    expect(good).toEqual([]);

    const res = await searchUpgrades(
      {
        slot: "boots",
        budget_div: 5,
        character: { ...character, skill: "Ice Shot", damage_profile: profile },
        current_item: current,
        preferences: { dry_run: true, min_rarity: 25, min_move_speed: 30 },
      },
      {},
    );
    expect(res.dps_calculation).toBe("heuristic_cold_attack_estimate");
    expect(res.warnings.some((w) => /heuristic_cold_attack_estimate/i.test(w))).toBe(true);
    const nonIceShot = await searchUpgrades(
      {
        slot: "boots",
        budget_div: 5,
        character: { ...character, skill: "Spark", damage_profile: profile },
        current_item: current,
        preferences: { dry_run: true },
      },
      {},
    );
    expect(nonIceShot.dps_calculation).toBeUndefined();
    expect(nonIceShot.warnings.some((w) => /Skipped Ice Shot/i.test(w))).toBe(true);
    const q = res.query as { query: { stats: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }> } };
    const filters = q.query.stats[0]!.filters;
    expect(filters.find((f) => f.id === "explicit.stat_3917489142")?.value?.min).toBe(25);
    expect(filters.find((f) => f.id === "pseudo.pseudo_increased_movement_speed")?.value?.min).toBe(30);
  });
});

describe("direct URL and dry_run query", () => {
  it("builds a one-item URL with securable (Instant Buyout) default status, base type, seller and safe stat discriminators", () => {
    const url = buildDirectItemTradeUrl(
      { baseType: "Sekhema Sandals", account: "Seller#1234", explicitMods: ["+27% to Fire Resistance", "+80 to maximum Life"], implicits: [] },
      "Conquerors of Wraeclast",
    );
    const q = JSON.parse(decodeURIComponent(url.split("?q=")[1]!)) as { query: Record<string, any> };
    expect(q.query.status).toEqual({ option: "securable" });
    expect(q.query.type).toBe("Sekhema Sandals");
    expect(q.query.filters.trade_filters.filters.account).toEqual({ input: "Seller#1234" });
    expect(q.query.stats[0].filters).toHaveLength(2);
    expect(q.query.stats[0].filters[0].value.min).toBe(27);
  });
  it("supports an explicit status override on buildDirectItemTradeUrl", () => {
    const url = buildDirectItemTradeUrl(
      { baseType: "Sekhema Sandals", account: "Seller#1234", explicitMods: ["+27% to Fire Resistance"], implicits: [] },
      "Conquerors of Wraeclast",
      "available",
    );
    const q = JSON.parse(decodeURIComponent(url.split("?q=")[1]!)) as { query: Record<string, any> };
    expect(q.query.status).toEqual({ option: "available" });
  });
  it("does not emit broken global % increased Energy Shield or local defence discriminators on helmets/gloves", () => {
    const helmetUrl = buildDirectItemTradeUrl(
      {
        baseType: "Ancestral Tiara",
        account: "Seller#1234",
        explicitMods: ["94% increased Energy Shield", "+42 to maximum Energy Shield", "+35% to Cold Resistance"],
        implicits: [],
      },
      "Conquerors of Wraeclast",
    );
    const helmetQuery = JSON.parse(decodeURIComponent(helmetUrl.split("?q=")[1]!)) as { query: Record<string, any> };
    expect(helmetQuery.query.status).toEqual({ option: "securable" });
    const helmetStatIds = (helmetQuery.query.stats?.[0]?.filters ?? []).map((f: { id: string }) => f.id);
    expect(helmetStatIds).not.toContain("explicit.stat_2482852589");
    expect(helmetStatIds).not.toContain("explicit.stat_3489782002");
    expect(helmetStatIds).toEqual(["explicit.stat_4220027924"]);

    const glovesUrl = buildDirectItemTradeUrl(
      {
        baseType: "Intricate Gloves",
        account: "Seller#5678",
        explicitMods: ["85% increased Energy Shield", "60% increased Evasion Rating"],
        implicits: [],
      },
      "Conquerors of Wraeclast",
    );
    const glovesQuery = JSON.parse(decodeURIComponent(glovesUrl.split("?q=")[1]!)) as { query: Record<string, any> };
    expect(glovesQuery.query.status).toEqual({ option: "securable" });
    expect(glovesQuery.query.stats).toEqual([{ type: "and", filters: [] }]);
  });
  it("dry_run returns the exact Trade2 query without network", async () => {
    const res = await searchUpgrades(
      {
        slot: "belt",
        budget_div: 5,
        character,
        current_item: current,
        preferences: { dry_run: true, exclude_flat_elements: ["fire"] },
      },
      { fetchImpl: (() => { throw new Error("network used"); }) as unknown as typeof fetch },
    );
    expect(res.executed).toBe(false);
    const q = res.query as { query: Record<string, any> };
    expect(q.query.filters.req_filters.filters).toEqual({ lvl: { max: 85 } });
    expect(q.query.filters.trade_filters.filters.price).toEqual({ max: 5, option: "divine" });
    expect(q.query.filters.type_filters.filters.category).toEqual({ option: "accessory.belt" });
    const groups = q.query.stats as Array<{ type: string; filters: Array<{ id: string }> }>;
    const ids = groups.flatMap((g) => g.filters.map((f) => f.id));
    expect(ids).toContain("pseudo.pseudo_total_fire_resistance");
    expect(ids).toContain("implicit.stat_1416292992");
    expect(groups.find((g) => g.type === "not")!.filters.map((f) => f.id)).toContain("explicit.stat_709508406");
  });
  it("is exposed as an MCP tool with glossary-clean copy", async () => {
    const handle = createExileMcpMcpHandler();
    const res = await handle({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "poe2_trade_upgrade_search", arguments: { slot: "ring", budget_div: 3, character, preferences: { dry_run: true } } },
    });
    expect((res?.result as { isError?: boolean }).isError).toBeUndefined();
    const list = await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    for (const t of (list?.result as { tools: Array<{ name: string; description: string }> }).tools) {
      if (t.name === "poe2_trade_upgrade_search" || t.name === "poe2_meta_snapshot") {
        expect(checkPoe2Copy(t.description)).toEqual({ ok: true, issues: [] });
      }
    }
  });

  it("does not double-count local explicit ES on top of item.es and parses dual resists/attributes", () => {
    const dual = sumModLines([
      "+18% to Fire and Cold Resistances",
      "+16% to Cold and Lightning Resistances",
      "+20 to Strength and Intelligence",
      "+14 to Dexterity and Intelligence",
    ]);
    expect(dual.fire_res).toBe(18);
    expect(dual.cold_res).toBe(34);
    expect(dual.light_res).toBe(16);
    expect(dual.str).toBe(20);
    expect(dual.dex).toBe(14);
    expect(dual.int).toBe(34);

    const helm = candidateStats({
      id: "h1",
      price: null,
      name: "Aether Crown",
      baseType: "Twilight Tiara",
      ilvl: 82,
      levelReq: 75,
      dps: null,
      pdps: null,
      edps: null,
      es: 448,
      evasion: null,
      armour: null,
      sockets: 1,
      quality: 20,
      corrupted: false,
      implicits: [],
      fracturedMods: [],
      explicitMods: ["+80 to maximum Energy Shield", "110% increased Energy Shield"],
      desecratedMods: [],
      indexed: null,
      account: null,
    });
    expect(helm.es).toBe(448);

    const helmFromText = resolveCurrentItem(
      [
        "Item Class: Helmets",
        "Rarity: Rare",
        "Aether Crown",
        "Twilight Tiara",
        "--------",
        "Energy Shield: 448 (augmented)",
        "--------",
        "Item Level: 82",
        "--------",
        "+80 to maximum Energy Shield",
      ].join("\n"),
    );
    expect(helmFromText.es).toBe(448);

    // Jewellery (no header ES) still sums global explicit ES
    const ring = candidateStats({
      id: "r1",
      price: null,
      name: "Mind Loop",
      baseType: "Sapphire Ring",
      ilvl: 82,
      levelReq: 60,
      dps: null,
      pdps: null,
      edps: null,
      es: null,
      evasion: null,
      armour: null,
      sockets: 0,
      quality: 0,
      corrupted: false,
      implicits: [],
      fracturedMods: [],
      explicitMods: ["+45 to maximum Energy Shield"],
      desecratedMods: [],
      indexed: null,
      account: null,
    });
    expect(ring.es).toBe(45);

    const richStats = sumModLines([
      "+120 to Armour",
      "+8% to Block Chance",
      "24% increased Critical Hit Chance",
      "+30% to Critical Damage Bonus",
      "18% increased Cast Speed",
      "45% increased Spell Damage",
      "+2 to Level of all Spell Skills",
      "22% increased Magnitude of Damaging Ailments",
    ]);
    expect(richStats.armour).toBe(120);
    expect(richStats.block).toBe(8);
    expect(richStats.crit_chance_pct).toBe(24);
    expect(richStats.crit_bonus_pct).toBe(30);
    expect(richStats.cast_speed_pct).toBe(18);
    expect(richStats.spell_dmg_pct).toBe(45);
    expect(richStats.plus_skill_levels).toBe(2);
    expect(richStats.ailment_magnitude_pct).toBe(22);
  });

  it("supports expanded slots and sorts ascending with max_price so cheap upgrades are not hidden on multi-divine budgets", async () => {
    const highBudget = await searchUpgrades(
      { slot: "wand", budget_div: 15, character, preferences: { dry_run: true } },
      {},
    );
    const highQ = highBudget.query as { query: Record<string, any>; sort: Record<string, string> };
    expect(highQ.query.filters.type_filters.filters.category).toEqual({ option: "weapon.wand" });
    expect(highQ.query.filters.trade_filters.filters.price).toEqual({ max: 15, option: "divine" });
    expect(highQ.sort).toEqual({ price: "asc" });

    const lowBudget = await searchUpgrades(
      { slot: "focus", budget_div: 1, character, preferences: { dry_run: true } },
      {},
    );
    const lowQ = lowBudget.query as { query: Record<string, any>; sort: Record<string, string> };
    expect(lowQ.query.filters.type_filters.filters.category).toEqual({ option: "armour.focus" });
    expect(lowQ.sort).toEqual({ price: "asc" });
  });

  it("findPobUpgrades uses uncapped overcap resistance headroom and weights +Attack Skills on bows", async () => {
    const xml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
      <Skills>
        <Skill enabled="true" slot="Weapon 1">
          <Gem nameSpec="Ice Shot" level="20" enabled="true"/>
        </Skill>
      </Skills>
      <Items>
        <Item id="1">Rarity: RARE
Storm Bow
Warmonger Bow
Quality: +20%
Physical Dmg: 240-360
Attacks per Second: 1.40
Implicits: 0
+140% increased Physical Damage
        </Item>
        <Item id="2">Rarity: RARE
Ember Loop
Ruby Ring
Implicits: 0
+35% to Fire Resistance
        </Item>
        <Slot name="Weapon 1" itemId="1"/>
        <Slot name="Ring 1" itemId="2"/>
      </Items>
      <PlayerStat stat="CombinedDPS" value="300000"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="FireResistOverCap" value="25"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="ColdResistOverCap" value="0"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="LightningResistOverCap" value="0"/>
    </PathOfBuilding2>`;

    const ringRes = await findPobUpgrades({ code_or_xml: xml, slot: "Ring 1", execute: false });
    // Uncapped fire res = 100%, removing +35% leaves 65% -> deficit is 10%, not 35%!
    expect(ringRes.post_removal_deficits.fireRes).toBe(10);

    const bowRes = await findPobUpgrades({ code_or_xml: xml, slot: "Bow", execute: false });
    const bowWeightIds = (
      (bowRes.query as { query: { stats: Array<{ filters: Array<{ id: string }> }> } }).query.stats[0]?.filters ?? []
    ).map((f) => f.id);
    expect(bowWeightIds).toContain("explicit.stat_1202301673"); // +Projectile Skills
    expect(bowWeightIds).toContain("explicit.stat_3035140377"); // +Attack Skills
  });

  it("supports min_armour constraint and enforces endgame Armour/Evasion query filters for Lv 96 Duelist", async () => {
    const duelist: UpgradeCharacter = {
      level: 96,
      resists: { fire: 75, cold: 75, lightning: 75, chaos: 0 },
      attributes: { str: 160, dex: 160, int: 40 },
      defence_profile: "armour_evasion",
    };
    const c = computeSlotConstraints(duelist, {}, "gloves", { min_armour: 90, min_evasion: 80 });
    expect(c.min_armour).toBe(90);
    expect(c.min_evasion).toBe(80);
    expect(c.min_base_level).toBe(70);
    const bad = verifySwap(duelist, {}, { armour: 49, evasion: 0, es: 15 }, c, 33);
    expect(bad.join("|")).toMatch(/armour 49 < 90/);
    expect(bad.join("|")).toMatch(/evasion 0 < 80/);
    const good = verifySwap(duelist, {}, { armour: 103, evasion: 94, es: 0 }, c, 80);
    expect(good).toEqual([]);

    const dry = await searchUpgrades(
      {
        slot: "gloves",
        budget_div: 5,
        character: duelist,
        preferences: { dry_run: true },
      },
      { fetchImpl: (() => { throw new Error("network used"); }) as unknown as typeof fetch },
    );
    expect(dry.defence).toMatchObject({ applied_profile: "armour_evasion", applied_from: "character" });
    const eq = (dry.query as { query: { filters: { equipment_filters: { filters: Record<string, unknown> } } } })
      .query.filters.equipment_filters.filters;
    expect(eq).toMatchObject({ ar: { min: 1 }, ev: { min: 1 }, es: { max: 0 } });
  });

  it("skips non-player/conditional prefixes and uses signed resist matching in sumModLines", () => {
    const s = sumModLines([
      "Bonded: +40 to maximum Life",
      "Minions have +25% to all Elemental Resistances",
      "Allies in your Presence have +20% to Fire Resistance",
      "Companions deal 30% increased Cold Damage",
      "Totems have +30% to Lightning Resistance",
      "Raised Zombies have +15% to Chaos Resistance",
      "Enemies Frozen by you have -8% to Cold Resistance",
      "Your Hits inflict -12% to Fire Resistance",
      "You and Allies in your Presence have +15% to all Elemental Resistances",
      "-10% to Fire Resistance",
      "+22% to Cold Resistance",
    ]);
    expect(s.life).toBe(0);
    expect(s.fire_res).toBe(5); // +15 (You and Allies) - 10 (player penalty)
    expect(s.cold_res).toBe(37); // +15 (You and Allies) + 22
    expect(s.light_res).toBe(15); // +15 (You and Allies)
    expect(s.chaos_res).toBe(0);
    expect(s.inc_cold_pct).toBe(0);
  });

  it("averages # to # damage ranges and aligns # holes in buildDirectItemTradeUrl", () => {
    const url = buildDirectItemTradeUrl(
      {
        baseType: "Ruby Ring",
        account: "Seller#1234",
        explicitMods: ["Adds 10 to 20 Physical Damage to Attacks"],
        implicits: [],
      },
      "Conquerors of Wraeclast",
    );
    const q = JSON.parse(decodeURIComponent(url.split("?q=")[1]!)) as {
      query: { stats: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }> };
    };
    expect(q.query.stats[0]?.filters).toEqual([
      { id: "explicit.stat_3032590688", value: { min: 15 } },
    ]);
  });

  it("attaches constraint_check, surfaces rune-fixable warnings, and rejects BREAKS_CONSTRAINTS under strict_constraints", async () => {
    const makeFetch = (listings: Array<Record<string, unknown>>) => {
      return (async (input: string | URL) => {
        const url = String(input);
        if (url.includes("/search/")) {
          return new Response(
            JSON.stringify({ id: "q1", result: listings.map((l) => l.id), total: listings.length }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({ result: listings }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch;
    };

    const mkListing = (id: string, name: string, explicitMods: string[]) => ({
      id,
      listing: {
        indexed: "2026-12-20T00:00:00Z",
        account: { name: "Seller#1234" },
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
    });

    const tightChar: UpgradeCharacter = {
      level: 90,
      resists: { fire: 75, cold: 75, lightning: 75, chaos: 0 },
      resist_overcap: { fire: 10, cold: 6, lightning: 10 },
      swappable_rune_sockets: 2,
      attributes: { str: 80, dex: 120, int: 80 },
      min_attributes: { str: 80, dex: 120, int: 80 },
    };
    const oldRing = { cold_res: 25 };

    // Ring A is safe (keeps cold cap); Ring B drops cold -19% (fixable with 2x Glacial Rune); Ring C bricks fire & cold
    const res = await searchUpgrades(
      {
        slot: "ring",
        budget_div: 2,
        character: tightChar,
        current_item: oldRing,
      },
      {
        fetchImpl: makeFetch([
          mkListing("safe", "Safe Band", ["+25% to Cold Resistance", "Enemies Frozen by you have -8% to Cold Resistance"]),
          mkListing("fixable", "Tight Band", ["+60 to maximum Life"]),
          mkListing("brick", "Brick Band", ["-30% to Fire Resistance", "-25% to Cold Resistance"]),
        ]),
      },
    );

    expect(res.candidates.map((c) => c.name)).toEqual(["Safe Band", "Tight Band"]);
    expect(res.candidates[0]!.constraint_check?.verdict).toBe("SAFE");
    expect(res.candidates[1]!.constraint_check?.verdict).toBe("FIXABLE_WITH_RUNES");
    expect(res.candidates[1]!.constraint_check?.warning).toBe("BREAKS Cold Res (-19% below cap); fixable with 2x Glacial Rune");
    expect(res.warnings).toContain("BREAKS Cold Res (-19% below cap); fixable with 2x Glacial Rune");
    expect(res.rejected.map((r) => r.name)).toContain("Brick Band");

    // Under strict_constraints: true, unfixable brick is explicitly rejected with BREAKS reason
    const strictRes = await searchUpgrades(
      {
        slot: "ring",
        budget_div: 2,
        character: tightChar,
        current_item: oldRing,
        preferences: { strict_constraints: true },
      },
      {
        fetchImpl: makeFetch([
          mkListing("safe", "Safe Band", ["+25% to Cold Resistance"]),
          mkListing("fixable", "Tight Band", ["+60 to maximum Life"]),
          mkListing("brick", "Brick Band", ["-30% to Fire Resistance", "-25% to Cold Resistance"]),
        ]),
      },
    );
    expect(strictRes.candidates.map((c) => c.name)).toEqual(["Safe Band"]);
    const brickReject = strictRes.rejected.find((r) => r.name === "Brick Band");
    expect(brickReject?.reasons.some((r) => /BREAKS .*Fire Res|fire resist/i.test(r))).toBe(true);
  });

  it("supports max_req_level, exclude_bases, exclude_mods (# wildcard), dead_mods, and zero_dead_mods", async () => {
    const mkListing = (id: string, name: string, baseType: string, levelReq: number, explicitMods: string[]) => ({
      id,
      listing: {
        indexed: "2026-12-20T00:00:00Z",
        account: { name: "Seller#1234" },
        price: { amount: 1, currency: "divine", type: "~b/o" },
      },
      item: {
        name,
        baseType,
        ilvl: 82,
        corrupted: false,
        properties: [{ name: "Requires Level", values: [[String(levelReq), 0]] }],
        requirements: [{ name: "Level", type: 62, values: [[String(levelReq), 0]] }],
        implicitMods: [],
        explicitMods,
        fracturedMods: [],
      },
    });
    const listings = [
      mkListing("clean", "Clean Loop", "Ruby Ring", 65, ["+30% to Cold Resistance"]),
      mkListing("dead", "Spell Loop", "Ruby Ring", 65, ["+30% to Cold Resistance", "+85 to maximum Life", "22% increased Spell Damage"]),
      mkListing("exclBase", "Bad Base", "Topaz Ring", 65, ["+30% to Cold Resistance"]),
      mkListing("exclMod", "Thorns Band", "Ruby Ring", 65, ["+30% to Cold Resistance", "18% increased Stun Threshold"]),
      mkListing("tooHigh", "High Level", "Ruby Ring", 78, ["+30% to Cold Resistance"]),
    ];
    const mockFetch = (async (input: string | URL) => {
      const url = String(input);
      if (url.includes("/search/")) {
        return new Response(
          JSON.stringify({ id: "q-guards", result: listings.map((l) => l.id), total: listings.length }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ result: listings }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const ciChar: UpgradeCharacter = {
      level: 92,
      resists: { fire: 75, cold: 75, lightning: 75, chaos: 100 },
      is_ci: true,
      defence_profile: "es",
      damage_profile: { base_phys: 100, inc_as_pct: 20 },
    };

    const annotated = await searchUpgrades(
      {
        slot: "ring",
        budget_div: 5,
        character: ciChar,
        preferences: {
          max_req_level: 70,
          exclude_bases: ["topaz ring"],
          exclude_mods: ["#% increased Stun Threshold"],
        },
      },
      { fetchImpl: mockFetch, bypassCache: true, noCache: true, sleepImpl: async () => {} },
    );
    expect(annotated.constraints.max_req_level).toBe(70);
    expect(annotated.passes_executed).toBe(1);
    expect(annotated.candidates.map((c) => c.name)).toEqual(["Clean Loop", "Spell Loop"]);
    expect(annotated.candidates[0]!.dead_mods).toEqual([]);
    expect(annotated.candidates[0]!.found_by_pass).toBe("price_asc");
    expect(annotated.candidates[1]!.dead_mods).toEqual(["+85 to maximum Life", "22% increased Spell Damage"]);
    expect(annotated.rejected.find((r) => r.name === "Bad Base")?.reasons.join("|")).toMatch(/excluded base type/i);
    expect(annotated.rejected.find((r) => r.name === "Thorns Band")?.reasons.join("|")).toMatch(/excluded mod matching/i);
    expect(annotated.rejected.find((r) => r.name === "High Level")?.reasons.join("|")).toMatch(/level 78/i);

    const strictZeroDead = await searchUpgrades(
      {
        slot: "ring",
        budget_div: 5,
        character: ciChar,
        preferences: {
          max_req_level: 70,
          exclude_bases: ["topaz ring"],
          exclude_mods: ["#% increased Stun Threshold"],
          zero_dead_mods: true,
        },
      },
      { fetchImpl: mockFetch, bypassCache: true, noCache: true, sleepImpl: async () => {} },
    );
    expect(strictZeroDead.candidates.map((c) => c.name)).toEqual(["Clean Loop"]);
    expect(strictZeroDead.rejected.find((r) => r.name === "Spell Loop")?.reasons.join("|")).toMatch(/dead mod/i);
  });

  it("supports dual_pass union/dedupe with slot-appropriate power sort and graceful 429 fallback", async () => {
    const mkBow = (id: string, name: string, priceDiv: number) => ({
      id,
      listing: {
        indexed: "2026-12-20T00:00:00Z",
        account: { name: "Seller#1234" },
        price: { amount: priceDiv, currency: "divine", type: "~b/o" },
      },
      item: {
        name,
        baseType: "Warmonger Bow",
        ilvl: 82,
        corrupted: false,
        properties: [{ name: "Requires Level", values: [["70", 0]] }],
        implicitMods: [],
        explicitMods: ["140% increased Physical Damage"],
        fracturedMods: [],
      },
    });
    const bowA = mkBow("b1", "Cheap Bow", 1);
    const bowB = mkBow("b2", "Overlap Bow", 2);
    const bowC = mkBow("b3", "Power Bow", 4);

    const sortsSeen: Array<Record<string, string>> = [];
    const dualFetch = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/search/")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { sort: Record<string, string> };
        sortsSeen.push(body.sort);
        if (body.sort.pdps === "desc") {
          return new Response(JSON.stringify({ id: "q-power", result: ["b2", "b3"], total: 2 }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ id: "q-price", result: ["b1", "b2"], total: 2 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const ids = url.split("/fetch/")[1]?.split("?")[0]?.split(",") ?? [];
      const map: Record<string, ReturnType<typeof mkBow>> = { b1: bowA, b2: bowB, b3: bowC };
      return new Response(JSON.stringify({ result: ids.map((id) => map[id]).filter(Boolean) }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const dualNow = Date.now() + 30_000;
    const dualRes = await searchUpgrades(
      {
        slot: "bow",
        budget_div: 5,
        character: {
          level: 90,
          resists: { fire: 75, cold: 75, lightning: 75, chaos: 20 },
          attributes: { str: 50, dex: 200, int: 80 },
        },
        preferences: { dual_pass: true },
      },
      { fetchImpl: dualFetch, bypassCache: true, noCache: true, sleepImpl: async () => {}, nowImpl: () => dualNow },
    );
    expect(sortsSeen).toEqual([{ price: "asc" }, { pdps: "desc" }]);
    expect(dualRes.passes_executed).toBe(2);
    const byName = new Map(dualRes.candidates.map((c) => [c.name, c.found_by_pass]));
    expect(byName.get("Cheap Bow")).toBe("price_asc");
    expect(byName.get("Overlap Bow")).toBe("both");
    expect(byName.get("Power Bow")).toBe("power_desc");

    // Pass 2 HTTP 429 preserves Pass 1 results with a warning
    const fallbackFetch = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/search/")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { sort: Record<string, string> };
        if (body.sort.pdps === "desc") {
          return new Response("rate limited", {
            status: 429,
            headers: { "retry-after": "30" },
          });
        }
        return new Response(JSON.stringify({ id: "q-p1", result: ["b1"], total: 1 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ result: [bowA] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const futureNow = Date.now() + 90_000;
    try {
      const fallbackRes = await searchUpgrades(
        {
          slot: "bow",
          budget_div: 5,
          character: {
            level: 90,
            resists: { fire: 75, cold: 75, lightning: 75, chaos: 20 },
            attributes: { str: 50, dex: 200, int: 80 },
          },
          max_wait_ms: 0,
          preferences: { dual_pass: true },
        },
        { fetchImpl: fallbackFetch, bypassCache: true, noCache: true, sleepImpl: async () => {}, nowImpl: () => futureNow },
      );
      expect(fallbackRes.passes_executed).toBe(1);
      expect(fallbackRes.candidates.map((c) => c.name)).toEqual(["Cheap Bow"]);
      expect(fallbackRes.candidates[0]!.found_by_pass).toBe("price_asc");
      expect(fallbackRes.warnings.some((w) => /Dual-pass Pass 2 \(pdps_desc\) skipped/i.test(w))).toBe(true);
    } finally {
      resetTrade2RateLimitState();
    }
  });
});

describe("evaluateCandidateConstraints and slot_constraints ranking", () => {
  it("reports passing caps cleanly when all floors are satisfied", () => {
    const check = evaluateCandidateConstraints(
      { fire_res: 35, cold_res: 20, light_res: 25, chaos_res: 20, str: 30, dex: 25, int: 15, spirit: 40 },
      { fire_res: 30, cold_res: 20, light_res: 25, chaos_res: 15, str: 30, dex: 20, int: 15, spirit: 35 },
    );
    expect(check).toEqual({
      passes_all_caps: true,
      cap_violations: [],
      rune_recovery_suggestions: [],
    });
  });

  it("suggests verified PoE2 1.0 runes/soul cores for recoverable resistance deficits", () => {
    const check = evaluateCandidateConstraints(
      { fire_res: 20, cold_res: 18, light_res: 28, chaos_res: 10 },
      { fire_res: 32, cold_res: 28, light_res: 35, chaos_res: 23 },
    );
    expect(check.passes_all_caps).toBe(false);
    expect(check.rune_recoverable).toBe(true);
    expect(check.cap_violations).toEqual([
      { stat: "fire_res", required: 32, actual: 20, deficit: 12 },
      { stat: "cold_res", required: 28, actual: 18, deficit: 10 },
      { stat: "light_res", required: 35, actual: 28, deficit: 7 },
      { stat: "chaos_res", required: 23, actual: 10, deficit: 13 },
    ]);
    expect(check.rune_recovery_suggestions).toEqual([
      "1x Desert Rune (+14% Fire Res)",
      "1x Glacial Rune (+14% Cold Res)",
      "1x Storm Rune (+14% Lightning Res)",
      "1x Soul Core of Tacati (+13% Chaos Res)",
    ]);

    const fire14 = evaluateCandidateConstraints({ fire_res: 16 }, { fire_res: 30 });
    expect(fire14.passes_all_caps).toBe(false);
    expect(fire14.rune_recoverable).toBe(true);
    expect(fire14.rune_recovery_suggestions).toEqual(["1x Desert Rune (+14% Fire Res)"]);
  });

  it("flags unrecoverable deficits when gaps exceed single-rune caps or miss attributes/spirit", () => {
    const check = evaluateCandidateConstraints(
      { fire_res: 10, chaos_res: 5, dex: 10, spirit: 0 },
      { fire_res: 30, chaos_res: 25, dex: 25, spirit: 30 },
    );
    expect(check.passes_all_caps).toBe(false);
    expect(check.rune_recoverable).toBe(false);
    expect(check.rune_recovery_suggestions).toEqual([]);
    expect(check.cap_violations.map((v) => v.stat)).toEqual(["fire_res", "chaos_res", "dex", "spirit"]);

    const mixed = evaluateCandidateConstraints(
      { chaos_res: 10, dex: 10 },
      { chaos_res: 20, dex: 25 },
    );
    expect(mixed.passes_all_caps).toBe(false);
    expect(mixed.rune_recoverable).toBe(false);
    expect(mixed.rune_recovery_suggestions).toEqual(["1x Soul Core of Tacati (+13% Chaos Res)"]);
  });

  it("attaches constraint_check and ranks cap-passing > rune-recoverable > unrecoverable in searchUpgrades", async () => {
    const makeListing = (id: string, name: string, mods: string[], priceAmount: number) => ({
      id,
      listing: {
        price: { amount: priceAmount, currency: "divine" },
        account: { name: `Seller${id}#1234` },
        indexed: "2026-12-27T00:00:00Z",
      },
      item: {
        name,
        typeLine: "Prismatic Ring",
        baseType: "Prismatic Ring",
        ilvl: 82,
        corrupted: false,
        implicitMods: [],
        explicitMods: mods,
        fracturedMods: [],
        desecratedMods: [],
        properties: [],
        requirements: [{ name: "Level", values: [["60", 0]] }],
      },
    });

    const mockFetch = (async (input: string | URL) => {
      const url = String(input);
      if (url.includes("/search/")) {
        return new Response(
          JSON.stringify({ id: "q1", total: 3, result: ["unrec", "rune", "pass"] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          result: [
            makeListing("unrec", "Broken Band", ["+30 to Dexterity", "+10% to Chaos Resistance"], 1),
            makeListing("rune", "Recoverable Band", ["+30 to Dexterity", "+20% to Chaos Resistance"], 1),
            makeListing("pass", "Perfect Band", ["+30 to Dexterity", "+35% to Chaos Resistance"], 2),
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    const res = await searchUpgrades(
      {
        slot: "ring",
        budget_div: 5,
        character: { level: 85, resists: { fire: 75, cold: 75, lightning: 75, chaos: 0 } },
        slot_constraints: { chaos_res: 30, dex: 25 },
      },
      { fetchImpl: mockFetch, defaultLeague: "Conquerors of Wraeclast" },
    );

    expect(res.executed).toBe(true);
    expect(res.rejected).toEqual([]);
    expect(res.candidates.map((c) => c.name)).toEqual([
      "Perfect Band",
      "Recoverable Band",
      "Broken Band",
    ]);
    expect(res.candidates[0]!.constraint_check?.passes_all_caps).toBe(true);
    expect(res.candidates[1]!.constraint_check?.passes_all_caps).toBe(false);
    expect(res.candidates[1]!.constraint_check?.rune_recoverable).toBe(true);
    expect(res.candidates[1]!.constraint_check?.rune_recovery_suggestions).toEqual([
      "1x Soul Core of Tacati (+13% Chaos Res)",
    ]);
    expect(res.candidates[2]!.constraint_check?.passes_all_caps).toBe(false);
    expect(res.candidates[2]!.constraint_check?.rune_recoverable).toBe(false);
  });

  it("rejects zero, negative, NaN, and infinite budget_div values", async () => {
    for (const badBudget of [0, -1, -100, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      await expect(
        searchUpgrades({
          slot: "ring",
          budget_div: badBudget,
          preferences: { dry_run: true },
        }),
      ).rejects.toThrow(/Invalid budget_div/);
    }
  });
});

describe("verification_status and invariant gating in searchUpgrades", () => {
  let server: Server | undefined;

  afterEach(async () => {
    resetTrade2RateLimitState();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  const makeRingFetch = (listings: Array<Record<string, unknown>>) => {
    return (async (input: string | URL) => {
      const url = String(input);
      if (url.includes("/search/")) {
        return new Response(
          JSON.stringify({ id: "q-verify", total: listings.length, result: listings.map((l) => l.id) }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ result: listings }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
  };

  const mkRing = (id: string, name: string, explicitMods: string[]) => ({
    id,
    listing: {
      indexed: "2026-12-27T00:00:00Z",
      account: { name: `Seller${id}#1234` },
      price: { amount: 2, currency: "divine", type: "~b/o" },
    },
    item: {
      name,
      baseType: "Ruby Ring",
      ilvl: 82,
      corrupted: false,
      properties: [{ name: "Requires Level", values: [["60", 0]] }],
      implicitMods: [],
      explicitMods,
      fracturedMods: [],
      desecratedMods: [],
    },
  });

  it("demotes raw higher-DPS upgrades that break Exposure overcap (< maxRes + 30%) or carry self-drain mods", async () => {
    const profile = { base_phys: 100, inc_generic_pct: 100, inc_cold_pct: 50, inc_as_pct: 10, cold_pen_mult: 1.2 };
    const char: UpgradeCharacter = {
      level: 90,
      resists: { fire: 75, cold: 75, lightning: 75, chaos: 20 },
      max_resists: { fire: 75, cold: 75, lightning: 75 },
      resist_overcap: { fire: 35, cold: 35, lightning: 35 },
      skill: "Ice Shot",
      baseline_dps: 100_000,
      damage_profile: profile,
    };

    const res = await searchUpgrades(
      {
        slot: "ring",
        budget_div: 5,
        character: char,
        current_item: { fire_res: 30 },
      },
      {
        fetchImpl: makeRingFetch([
          mkRing("glass", "Glass DPS Band", ["Adds 40 to 60 Cold Damage to Attacks", "15% increased Attack Speed"]),
          mkRing("drain", "Self-Drain Band", ["+30% to Fire Resistance", "Adds 30 to 50 Cold Damage to Attacks", "Skills Cost Life instead of Mana"]),
          mkRing("safe", "Balanced Band", ["+30% to Fire Resistance", "Adds 5 to 10 Cold Damage to Attacks"]),
        ]),
        bypassCache: true,
        noCache: true,
      },
    );

    expect(res.candidates.map((c) => c.name)).toEqual([
      "Balanced Band",
      "Glass DPS Band",
      "Self-Drain Band",
    ]);
    expect(res.candidates[0]!.verification_status).toBe("unverified_heuristic");
    expect(res.candidates[1]!.verification_status).toBe("pob_failed_invariants");
    expect(res.candidates[1]!.verification_issues?.some((m) => /Exposure overcap/i.test(m) && /105%/.test(m))).toBe(true);
    expect(res.candidates[2]!.verification_status).toBe("pob_failed_invariants");
    expect(res.candidates[2]!.verification_issues?.some((m) => /self-drain/i.test(m))).toBe(true);
    expect(res.warnings.some((w) => /pob_failed_invariants/i.test(w))).toBe(true);
  });

  it("ranks pob_verified > unverified_heuristic > pob_failed_invariants regardless of raw sheet DPS", async () => {
    const profile = { base_phys: 100, inc_generic_pct: 100, inc_cold_pct: 50, inc_as_pct: 10, cold_pen_mult: 1.2 };
    const char: UpgradeCharacter = {
      level: 90,
      resists: { fire: 75, cold: 75, lightning: 75, chaos: 20 },
      skill: "Ice Shot",
      baseline_dps: 100_000,
      damage_profile: profile,
      pob_verification: {
        verified: { passed: true, dps_delta_pct: 3, projected_dps: 103_000 },
        broken: { passed: false, dps_delta_pct: 40, projected_dps: 140_000, regressions: ["WS2 Eviscerate net Life self-drain -500/s"] },
      },
    };

    const res = await searchUpgrades(
      { slot: "ring", budget_div: 5, character: char },
      {
        fetchImpl: makeRingFetch([
          mkRing("broken", "Broken Huge DPS", ["Adds 40 to 60 Cold Damage to Attacks"]),
          mkRing("heur", "Unverified Mid DPS", ["Adds 25 to 35 Cold Damage to Attacks"]),
          mkRing("verified", "Verified Safe DPS", ["Adds 5 to 10 Cold Damage to Attacks"]),
        ]),
        bypassCache: true,
        noCache: true,
      },
    );

    expect(res.candidates.map((c) => c.name)).toEqual([
      "Verified Safe DPS",
      "Unverified Mid DPS",
      "Broken Huge DPS",
    ]);
    expect(res.candidates[0]).toMatchObject({
      verification_status: "pob_verified",
      dps_calculation: "pob_luajit",
      dps_delta_pct: 3,
      projected_dps: 103_000,
    });
    expect(res.candidates[1]!.verification_status).toBe("unverified_heuristic");
    expect(res.candidates[2]!.verification_status).toBe("pob_failed_invariants");
    expect(res.candidates[2]!.verification_issues).toContain("WS2 Eviscerate net Life self-drain -500/s");
  });

  it("verifies candidates via live PoB2 engine (including WS2 failure in multi_ws_summary) and falls back cleanly without engine", async () => {
    const twoSetXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
      <Tree activeSpec="1"><Spec classId="4" ascendClassId="1" treeVersion="1_0" nodes="28492"/></Tree>
      <Skills activeSkillSet="1">
        <Skill enabled="true" mainActiveSkill="1" set1="true" set2="false"><Gem nameSpec="Sandblast" level="20" enabled="true"/></Skill>
        <Skill enabled="true" mainActiveSkill="1" set1="false" set2="true"><Gem nameSpec="Eviscerate" level="20" enabled="true"/></Skill>
      </Skills>
      <Items activeItemSet="1"><ItemSet id="1"/></Items>
    </PathOfBuilding2>`;
    const pobCode = encodeXmlToPobCode(twoSetXml);

    server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const parsed = JSON.parse(body) as {
          args?: { changes?: Array<{ text?: string }>; activeWeaponSet?: number; mainSkill?: string };
        };
        const itemText = parsed.args?.changes?.[0]?.text ?? "";
        const isBadRing = /Drain Ring/i.test(itemText);
        const isWs2 = parsed.args?.activeWeaponSet === 2 || parsed.args?.mainSkill === "Eviscerate";
        const baseStats = {
          CombinedDPS: 1_000_000,
          TotalEHP: 40_000,
          Armour: 24_000,
          FireResist: 75,
          FireResistOverCap: 35,
          ColdResist: 75,
          ColdResistOverCap: 35,
          LightningResist: 75,
          LightningResistOverCap: 35,
          LifePerSecondCost: 600,
          LifeLeechGainRate: 800,
          LifeRegenRecovery: 150,
        };
        const afterStats = isBadRing
          ? isWs2
            ? { ...baseStats, CombinedDPS: 1_400_000, FireResistOverCap: 0, LifePerSecondCost: 1_500, LifeLeechGainRate: 500 }
            : { ...baseStats, CombinedDPS: 1_250_000 }
          : { ...baseStats, CombinedDPS: 1_080_000 };
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            ok: true,
            result: {
              before: { stats: baseStats, skills: [] },
              after: { stats: afterStats, skills: [] },
              active_weapon_set: isWs2 ? 2 : 1,
              main_skill: isWs2 ? "Eviscerate" : "Sandblast",
              main_socket_group: isWs2 ? 2 : 1,
              warnings: [],
            },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    const env = { POB_ENGINE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}` };

    const res = await searchUpgrades(
      {
        slot: "ring",
        budget_div: 5,
        character: { level: 92, resists: { fire: 75, cold: 75, lightning: 75, chaos: 20 } },
        pob_build: pobCode,
      },
      {
        env,
        fetchImpl: makeRingFetch([
          mkRing("bad", "Drain Ring", ["+60 to maximum Life"]),
          mkRing("good", "Safe Ring", ["+30% to Fire Resistance", "+60 to maximum Life"]),
        ]),
        bypassCache: true,
        noCache: true,
      },
    );

    expect(res.candidates.map((c) => c.name)).toEqual(["Safe Ring", "Drain Ring"]);
    expect(res.candidates[0]).toMatchObject({
      verification_status: "pob_verified",
      dps_calculation: "pob_luajit",
      dps_delta_pct: 8,
    });
    expect(res.candidates[1]!.verification_status).toBe("pob_failed_invariants");
    expect(res.candidates[1]!.verification_issues?.some((m) => /WS2.*Eviscerate/i.test(m))).toBe(true);

    let clock = Date.now() + 120_000;
    const noEngineRes = await searchUpgrades(
      {
        slot: "ring",
        budget_div: 5,
        character: { level: 92, resists: { fire: 75, cold: 75, lightning: 75, chaos: 20 } },
        pob_build: pobCode,
      },
      {
        env: { POB_ENGINE_URL: "", EXILE_MCP_POB_SRC: "", LUAJIT: "", APPDATA: "" },
        fetchImpl: makeRingFetch([mkRing("good", "Safe Ring", ["+60 to maximum Life"])]),
        bypassCache: true,
        noCache: true,
        sleepImpl: async () => {},
        nowImpl: () => (clock += 15_000),
      },
    );
    expect(noEngineRes.candidates[0]!.verification_status).toBe("unverified_heuristic");
    expect(noEngineRes.warnings.some((w) => /engine unavailable/i.test(w))).toBe(true);
  });
});
