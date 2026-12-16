import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import {
  buildDirectItemTradeUrl,
  candidateStats,
  computeSlotConstraints,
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
  it("guards Strength requirement, level and 2-charm belts", () => {
    expect(c.str_req_max).toBe(0);
    expect(computeSlotConstraints({ ...character, defence_profile: "armour" }, current, "belt").str_req_max).toBeNull();
    expect(c.max_req_level).toBe(85);
    expect(c.min_charm_slots).toBe(2);
    expect(computeSlotConstraints(character, current, "ring").min_charm_slots).toBeNull();
  });
  it("handles min_chaos_res and attribute bonus preferences", () => {
    const p = computeSlotConstraints(character, current, "ring", { min_chaos_res: 20, want_attributes: ["dex"], min_attribute_bonus: 50 });
    expect(p.min_res.chaos).toBe(10);
    expect(p.min_attributes.dex).toBe(50);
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
  it("converts 80% of physical to cold: flat phys uses the conversion", () => {
    const r = simulateDps({ base_phys: 0 }, {}, { flat_phys: 100 });
    expect(r.baseline).toBe(0);
    expect(r.projected).toBe(100);
  });
});

describe("direct URL and dry_run query", () => {
  it("builds a one-item URL with available status, base type, seller and safe stat discriminators", () => {
    const url = buildDirectItemTradeUrl(
      { baseType: "Sekhema Sandals", account: "Seller#1234", explicitMods: ["+27% to Fire Resistance", "+80 to maximum Life"], implicits: [] },
      "Conquerors of Wraeclast",
    );
    const q = JSON.parse(decodeURIComponent(url.split("?q=")[1]!)) as { query: Record<string, any> };
    expect(q.query.status).toEqual({ option: "available" });
    expect(q.query.type).toBe("Sekhema Sandals");
    expect(q.query.filters.trade_filters.filters.account).toEqual({ input: "Seller#1234" });
    expect(q.query.stats[0].filters).toHaveLength(2);
    expect(q.query.stats[0].filters[0].value.min).toBe(27);
  });
  it("supports an explicit status override on buildDirectItemTradeUrl", () => {
    const url = buildDirectItemTradeUrl(
      { baseType: "Sekhema Sandals", account: "Seller#1234", explicitMods: ["+27% to Fire Resistance"], implicits: [] },
      "Conquerors of Wraeclast",
      "securable",
    );
    const q = JSON.parse(decodeURIComponent(url.split("?q=")[1]!)) as { query: Record<string, any> };
    expect(q.query.status).toEqual({ option: "securable" });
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
    expect(helmetQuery.query.status).toEqual({ option: "available" });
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
    expect(glovesQuery.query.status).toEqual({ option: "available" });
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
    expect(q.query.filters.req_filters.filters).toEqual({ lvl: { max: 85 }, str: { max: 0 } });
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
  });

  it("supports expanded slots and sorts near budget ceiling on multi-divine budgets", async () => {
    const highBudget = await searchUpgrades(
      { slot: "wand", budget_div: 15, character, preferences: { dry_run: true } },
      {},
    );
    const highQ = highBudget.query as { query: Record<string, any>; sort: Record<string, string> };
    expect(highQ.query.filters.type_filters.filters.category).toEqual({ option: "weapon.wand" });
    expect(highQ.sort).toEqual({ price: "desc" });

    const lowBudget = await searchUpgrades(
      { slot: "focus", budget_div: 1, character, preferences: { dry_run: true } },
      {},
    );
    const lowQ = lowBudget.query as { query: Record<string, any>; sort: Record<string, string> };
    expect(lowQ.query.filters.type_filters.filters.category).toEqual({ option: "armour.focus" });
    expect(lowQ.sort).toEqual({ price: "asc" });
  });
});
