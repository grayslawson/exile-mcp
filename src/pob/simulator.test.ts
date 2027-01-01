import { describe, expect, it, vi } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { clearTrade2SearchCache, resetTrade2RateLimitState } from "../trade/search.js";
import { parsePobBuild } from "./parser.js";
import { pobItemText, simulateUpgradeEfficiency } from "./simulator.js";
import { tradeItemText } from "./tradeItem.js";

const SAMPLE_BOW_XML = `<PathOfBuilding2>
  <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
  <Skills>
    <Skill enabled="true" slot="Weapon 1">
      <Gem nameSpec="Lightning Arrow" level="20" quality="20" enabled="true"/>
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
Gain 20% of Damage as Extra Lightning Damage
    </Item>
    <Slot name="Weapon 1" itemId="1"/>
  </Items>
  <PlayerStat stat="CombinedDPS" value="320000"/>
  <PlayerStat stat="TotalEHP" value="25000"/>
  <PlayerStat stat="Life" value="2300"/>
</PathOfBuilding2>`;

describe("poe2_upgrade_efficiency multi-slot % DPS/EHP per div simulator", () => {
  it("uses skill-scaling-1.0.json conversion, clean_q20_dps, Extra-Ele DR, and candidate_items_override offline", { timeout: 60_000 }, async () => {
    const res = await simulateUpgradeEfficiency({
      code_or_xml: SAMPLE_BOW_XML,
      slots: ["Weapon 1", "Amulet"],
      execute: false,
      ex_per_div: 120,
      candidate_items_override: {
        "Weapon 1": [
          {
            id: "wpn_clean",
            price: { amount: 4, currency: "divine", type: "~price", formatted: "4 div" },
            name: "Clean Stripped Bow",
            baseType: "Warmonger Bow",
            ilvl: 82,
            levelReq: 78,
            dps: 660,
            pdps: 500,
            edps: 160,
            clean_q20_pdps: 450,
            clean_q20_dps: 610,
            lightning_dps: 160,
            es: null,
            evasion: null,
            armour: null,
            sockets: 2,
            quality: 20,
            corrupted: false,
            implicits: [],
            fracturedMods: [],
            explicitMods: ["+4 to Level of all Projectile Skills"],
            desecratedMods: [],
            indexed: "2026-12-13T12:00:00Z",
            account: "Seller#1",
          },
        ],
        Amulet: [
          {
            id: "ammy1",
            price: { amount: 120, currency: "exalted", type: "~price", formatted: "120 ex" },
            name: "Solar Pendant",
            baseType: "Solar Amulet",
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
            implicits: ["+15 to Spirit"],
            fracturedMods: [],
            explicitMods: ["+3 to Level of all Projectile Skills", "+95 to maximum Life"],
            desecratedMods: [],
            indexed: "2026-12-13T12:00:00Z",
            account: "Seller#2",
          },
        ],
      },
    });

    expect(res.executed).toBe(true);
    expect(res.calculation).toBe("pob_engine_required");
    expect(res.setup_hint).toBeTruthy();
    expect(res.skill_scaling_model.skill_name).toBe("Lightning Arrow");
    expect(res.skill_scaling_model.phys_conversion.lightning).toBe(80);
    expect(res.skill_scaling_model.existing_extra_ele_pct).toBe(20);
    expect(res.slot_reports).toHaveLength(2);
    expect(res.ranked_upgrades.length).toBe(2);
    // Strict no-bluff: DPS/EHP deltas and efficiency ratios are null without PoB2 engine
    expect(res.ranked_upgrades[0]!.estimated_dps_delta_pct).toBeNull();
    expect(res.ranked_upgrades[0]!.estimated_ehp_delta_pct).toBeNull();
    expect(res.ranked_upgrades[0]!.dps_pct_per_div).toBeNull();
    expect(res.ranked_upgrades[0]!.method).toBe("pob_engine_required");
    // Clean Q20 DPS normalization note should be present on Weapon 1
    const wpnCand = res.ranked_upgrades.find((u) => u.slot === "Weapon 1");
    expect(wpnCand?.clean_q20_dps).toBe(610);
    expect(wpnCand?.notes.some((n) => /clean Q20 DPS/i.test(n))).toBe(true);
  });

  it("emits Rune: headers in tradeItemText and preserves Rarity/Sockets/Spirit/defences in pobItemText", () => {
    const text = tradeItemText({
      rarity: "Unique",
      name: "Sacred Flame",
      typeLine: "Shrine Sceptre",
      ilvl: 82,
      properties: [
        { name: "Spirit", values: [["150", 0]] },
        { name: "Quality", values: [["+20%", 1]] },
      ],
      sockets: [{}, {}],
      socketedRunes: ["Greater Iron Rune", "Soul Core of Azcapa"],
      runeMods: ["18% increased Physical Damage", "Martial Weapon: 18% increased Physical Damage"],
      explicitMods: ["+50 to Spirit"],
      corrupted: true,
    });

    expect(text).toContain("Rarity: Unique");
    expect(text).toContain("Spirit: 150");
    expect(text).toContain("Sockets: S S");
    expect(text).toContain("Rune: Greater Iron Rune");
    expect(text).toContain("Rune: Soul Core of Azcapa");
    expect(text).not.toContain("Martial Weapon:");

    // Verify parser populates item.runes from emitted Rune: headers
    const xml = `<PathOfBuilding2><Build className="Ranger" ascendClassName="Deadeye" level="90"/><Items><Item id="1">\n${text}\n</Item><Slot name="Weapon 1" itemId="1"/></Items></PathOfBuilding2>`;
    const parsed = parsePobBuild(xml);
    expect(parsed.items[0]?.runes).toEqual(["Greater Iron Rune", "Soul Core of Azcapa"]);

    // Verify pobItemText delegates to tradeItemText and preserves defences/sockets/runes
    const simText = pobItemText({
      id: "x1",
      price: null,
      name: "Viper Coat",
      baseType: "Sleek Jacket",
      ilvl: 81,
      levelReq: 75,
      dps: null,
      pdps: null,
      edps: null,
      es: 180,
      evasion: 620,
      armour: null,
      spirit: 40,
      sockets: 2,
      socketedRunes: ["Desert Rune"],
      quality: 20,
      corrupted: false,
      implicits: [],
      fracturedMods: [],
      explicitMods: ["+90 to maximum Life"],
      desecratedMods: [],
      indexed: null,
      account: null,
    });
    expect(simText).toContain("Spirit: 40");
    expect(simText).toContain("Evasion: 620");
    expect(simText).toContain("Energy Shield: 180");
    expect(simText).toContain("Sockets: S S");
    expect(simText).toContain("Rune: Desert Rune");
  });

  it("never ranks resist-violating items above feasible items, handles unpriced/11.79ex/266 defaults, and tracks rarity & move speed", async () => {
    const resXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true" slot="Weapon 1">
          <Gem nameSpec="Ice Shot" level="20" quality="20" enabled="true"/>
        </Skill>
      </Skills>
      <Items>
        <Item id="1">Rarity: RARE
Tempest Band
Prismatic Ring
Implicits: 0
+35% to Fire Resistance
+10% increased Rarity of Items found
        </Item>
        <Item id="2">Rarity: RARE
Wind Treads
Sekhema Sandals
Implicits: 0
20% increased Movement Speed
        </Item>
        <Slot name="Ring 1" itemId="1"/>
        <Slot name="Boots" itemId="2"/>
      </Items>
      <PlayerStat stat="CombinedDPS" value="200000"/>
      <PlayerStat stat="TotalEHP" value="20000"/>
      <PlayerStat stat="Life" value="2200"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="FireResistOverCap" value="0"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="ColdResistOverCap" value="20"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="LightningResistOverCap" value="20"/>
    </PathOfBuilding2>`;

    const res = await simulateUpgradeEfficiency({
      code_or_xml: resXml,
      slots: ["Ring 1", "Boots"],
      execute: false,
      candidate_items_override: {
        "Ring 1": [
          {
            id: "ring_violating",
            price: { amount: 1, currency: "divine", type: "~price", formatted: "1 div" },
            name: "Greedy DPS Ring",
            baseType: "Ruby Ring",
            ilvl: 82,
            levelReq: 70,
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
            explicitMods: [
              "Adds 20 to 40 Cold damage to Attacks",
              "15% increased Attack Speed",
              "+30% increased Critical Damage Bonus",
            ],
            desecratedMods: [],
            indexed: null,
            account: "SellerA",
          },
          {
            id: "ring_feasible",
            price: { amount: 100, currency: "chaos", type: "~price", formatted: "100 chaos" },
            name: "Safe Res Ring",
            baseType: "Prismatic Ring",
            ilvl: 82,
            levelReq: 70,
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
            explicitMods: [
              "+35% to Fire Resistance",
              "8% increased Attack Speed",
              "28% increased Rarity of Items found",
            ],
            desecratedMods: [],
            indexed: null,
            account: "SellerB",
          },
          {
            id: "ring_unpriced",
            price: null,
            name: "Unpriced Res Ring",
            baseType: "Prismatic Ring",
            ilvl: 82,
            levelReq: 70,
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
            explicitMods: ["+35% to Fire Resistance", "12% increased Attack Speed"],
            desecratedMods: [],
            indexed: null,
            account: "SellerC",
          },
        ],
        Boots: [
          {
            id: "boots_fast",
            price: { amount: 266, currency: "exalted", type: "~price", formatted: "266 ex" },
            name: "Gale Boots",
            baseType: "Sekhema Sandals",
            ilvl: 82,
            levelReq: 70,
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
            explicitMods: ["35% increased Movement Speed", "+80 to maximum Life"],
            desecratedMods: [],
            indexed: null,
            account: "SellerD",
          },
        ],
      },
    });

    expect(res.skill_scaling_model.ex_per_div).toBe(266);
    const ringReport = res.slot_reports.find((r) => r.slot === "Ring 1")!;
    expect(ringReport.violating_count).toBe(1);
    expect(ringReport.unpriced_count).toBe(1);
    expect(ringReport.best_candidate?.item_id).toBe("ring_feasible");
    expect(ringReport.candidates[0]!.item_id).toBe("ring_feasible");
    expect(ringReport.candidates[1]!.item_id).toBe("ring_unpriced");
    expect(ringReport.candidates[2]!.item_id).toBe("ring_violating");

    // Chaos uses 11.79 ex / 266 ex/div = 4.43 div
    expect(ringReport.best_candidate?.price_div).toBeCloseTo((100 * 11.79) / 266, 2);
    expect(ringReport.best_candidate?.delta_rarity).toBe(18);

    // Unpriced item must NOT get 1 div fabricated
    const unpriced = ringReport.candidates.find((c) => c.item_id === "ring_unpriced")!;
    expect(unpriced.price_div).toBeNull();
    expect(unpriced.unpriced).toBe(true);
    expect(unpriced.dps_pct_per_div).toBeNull();

    // Boots track movement speed delta (35 - 20 = +15) and 266 ex = 1 div
    const bootsReport = res.slot_reports.find((r) => r.slot === "Boots")!;
    expect(bootsReport.best_candidate?.price_div).toBe(1);
    expect(bootsReport.best_candidate?.delta_move_speed).toBe(15);

    // Violating ring must never appear at #1 overall in ranked_upgrades
    expect(res.ranked_upgrades[0]!.resist_violations?.length ?? 0).toBe(0);
    expect(res.violating_count).toBe(1);
  });

  it("ranks candidates using mf_rarity and mapping goal presets and computes head-to-head craft_comparison", { timeout: 30_000 }, async () => {
    const xml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="90" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true" slot="Weapon 1">
          <Gem nameSpec="Lightning Arrow" level="20" quality="20" enabled="true"/>
        </Skill>
      </Skills>
      <Items>
        <Item id="1">Rarity: RARE
Starter Ring
Prismatic Ring
Item Level: 82
Implicits: 0
+45 to maximum Life
        </Item>
        <Item id="2">Rarity: RARE
Starter Boots
Sekhema Sandals
Item Level: 82
Implicits: 0
+40 to maximum Life
        </Item>
        <Slot name="Ring 1" itemId="1"/>
        <Slot name="Boots" itemId="2"/>
      </Items>
      <PlayerStat stat="CombinedDPS" value="250000"/>
      <PlayerStat stat="TotalEHP" value="22000"/>
      <PlayerStat stat="Life" value="2200"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="FireResistOverCap" value="20"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="ColdResistOverCap" value="20"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="LightningResistOverCap" value="20"/>
    </PathOfBuilding2>`;

    const overrides = {
      "Ring 1": [
        {
          id: "ring_dps",
          price: { amount: 15, currency: "divine", type: "~price", formatted: "15 div" },
          name: "DPS Ring",
          baseType: "Prismatic Ring",
          ilvl: 82,
          levelReq: 70,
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
          explicitMods: ["14% increased Attack Speed", "Adds 20 to 40 Lightning damage to Attacks", "+80 to maximum Life"],
          desecratedMods: [],
          indexed: null,
          account: "SellerDPS",
        },
        {
          id: "ring_mf",
          price: { amount: 15, currency: "divine", type: "~price", formatted: "15 div" },
          name: "Goldfind Ring",
          baseType: "Prismatic Ring",
          ilvl: 82,
          levelReq: 70,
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
          explicitMods: ["40% increased Rarity of Items found", "+70 to maximum Life"],
          desecratedMods: [],
          indexed: null,
          account: "SellerMF",
        },
      ],
      Boots: [
        {
          id: "boots_tank",
          price: { amount: 2, currency: "divine", type: "~price", formatted: "2 div" },
          name: "Tank Boots",
          baseType: "Sekhema Sandals",
          ilvl: 82,
          levelReq: 70,
          dps: null,
          pdps: null,
          edps: null,
          es: 220,
          evasion: 450,
          armour: null,
          sockets: 0,
          quality: 20,
          corrupted: false,
          implicits: [],
          fracturedMods: [],
          explicitMods: ["+110 to maximum Life", "+30% to Chaos Resistance"],
          desecratedMods: [],
          indexed: null,
          account: "SellerTank",
        },
        {
          id: "boots_speed",
          price: { amount: 2, currency: "divine", type: "~price", formatted: "2 div" },
          name: "Zoom Boots",
          baseType: "Sekhema Sandals",
          ilvl: 82,
          levelReq: 70,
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
          explicitMods: ["35% increased Movement Speed", "+60 to maximum Life"],
          desecratedMods: [],
          indexed: null,
          account: "SellerZoom",
        },
      ],
    };

    const balanced = await simulateUpgradeEfficiency({
      code_or_xml: xml,
      slots: ["Ring 1", "Boots"],
      execute: false,
      goal: "balanced",
      candidate_items_override: overrides,
    });
    expect(balanced.slot_reports.find((r) => r.slot === "Ring 1")?.best_candidate?.item_id).toBe("ring_dps");

    const mf = await simulateUpgradeEfficiency({
      code_or_xml: xml,
      slots: ["Ring 1", "Boots"],
      execute: false,
      goal: "mf_rarity",
      include_craft_comparison: true,
      craft_targets: {
        "Ring 1": ["maximum Life", "Fire Resistance"],
      },
      candidate_items_override: overrides,
    });
    const mfRing = mf.slot_reports.find((r) => r.slot === "Ring 1")!;
    expect(mf.calculation).toBe("pob_engine_required");
    expect(mfRing.best_candidate?.estimated_dps_delta_pct).toBeNull();
    expect(mfRing.best_candidate?.estimated_ehp_delta_pct).toBeNull();
    expect(mfRing.best_candidate?.objective_score).toBeUndefined();

    // Craft EV for 2-mod ring (Life + Fire Res) is far below 15 div Trade2 buy price -> craft_beats_buy: true
    expect(mfRing.craft_comparison).toBeDefined();
    expect(mfRing.craft_comparison?.buy_div).toBe(15);
    expect(mfRing.craft_comparison?.craft_ev_div).not.toBeNull();
    expect(mfRing.craft_comparison!.craft_ev_div!).toBeLessThan(15);
    expect(mfRing.craft_comparison?.craft_beats_buy).toBe(true);
    expect(["craft", "finish_current"]).toContain(mfRing.craft_comparison?.recommendation);
    expect(mfRing.craft_comparison?.finish_current_step).toBeTruthy();
    expect(["low", "medium", "high"]).toContain(mfRing.craft_comparison?.variance_badge);

    const mapping = await simulateUpgradeEfficiency({
      code_or_xml: xml,
      slots: ["Boots"],
      execute: false,
      goal: "mapping",
      candidate_items_override: { Boots: overrides.Boots },
    });
    expect(mapping.calculation).toBe("pob_engine_required");
    expect(mapping.slot_reports[0]?.best_candidate?.estimated_dps_delta_pct).toBeNull();
    expect(checkPoe2Copy(JSON.stringify(mf)).ok).toBe(true);
  });

  it("rejects unknown goal presets immediately before running Trade2 searches or PoB engine", async () => {
    const xml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="90" mainSocketGroup="1"/>
      <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="32349"/></Tree>
      <Items><ItemSet id="1"/></Items>
      <Skills><Skill mainActiveSkill="1"><Gem nameSpec="Lightning Arrow" level="20" enabled="true"/></Skill></Skills>
    </PathOfBuilding2>`;
    await expect(
      simulateUpgradeEfficiency({
        code_or_xml: xml,
        slots: ["Boots"],
        execute: false,
        goal: "defence" as never,
      }),
    ).rejects.toThrow(/Unknown upgrade goal "defence".*balanced, bossing, mapping, mf_rarity/);
  });

  it("searches weapon.twosword and sorts by dps for both slots of a Giant's Blood dual-2H-sword build", async () => {
    vi.stubEnv("EXILE_MCP_POESESSID", "");
    clearTrade2SearchCache();
    resetTrade2RateLimitState();
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="96" mainSocketGroup="1"/>
      <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="32349"/></Tree>
      <Items>
        <Item id="1">Rarity: RARE
Doom Cleaver
Greatsword
Quality: +20%
Physical Dmg: 260-520
Attacks per Second: 1.20
Implicits: 0</Item>
        <Item id="2">Rarity: RARE
Dawn Edge
Holy Longsword
Quality: +20%
Physical Dmg: 220-380
Attacks per Second: 1.35
Implicits: 0</Item>
        <Slot name="Weapon 1" itemId="1"/>
        <Slot name="Weapon 2" itemId="2"/>
      </Items>
      <PlayerStat stat="CombinedDPS" value="250000"/>
      <PlayerStat stat="TotalEHP" value="30000"/>
      <PlayerStat stat="Str" value="380"/>
      <PlayerStat stat="Dex" value="220"/>
    </PathOfBuilding2>`;

    const queries: Array<{ category?: string; sortKey: string }> = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as {
          query?: { filters?: { type_filters?: { filters?: { category?: { option?: string } } } } };
          sort?: Record<string, string>;
        };
        queries.push({
          category: body.query?.filters?.type_filters?.filters?.category?.option,
          sortKey: Object.keys(body.sort ?? {})[0] ?? "",
        });
        return Response.json({ id: "gbq", total: 0, result: [] });
      }
      return Response.json({ result: [] });
    };

    try {
      const res = await simulateUpgradeEfficiency(
        { code_or_xml: xml, slots: ["Weapon 1", "Weapon 2"], budget_div: 20 },
        { fetchImpl, bypassCache: true },
      );
      expect(res.slot_reports.map((r) => r.slot)).toEqual(["Weapon 1", "Weapon 2"]);
      expect(queries.length).toBe(4); // 2 samples per slot
      expect(queries.every((q) => q.category === "weapon.twosword")).toBe(true);
      expect(queries.map((q) => q.sortKey)).toEqual(["dps", "price", "dps", "price"]);
    } finally {
      vi.unstubAllEnvs();
      clearTrade2SearchCache();
      resetTrade2RateLimitState();
    }
  });
});
