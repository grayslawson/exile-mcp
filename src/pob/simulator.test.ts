import { describe, expect, it } from "vitest";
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
    expect(res.skill_scaling_model.skill_name).toBe("Lightning Arrow");
    expect(res.skill_scaling_model.phys_conversion.lightning).toBe(80);
    expect(res.skill_scaling_model.existing_extra_ele_pct).toBe(20);
    expect(res.slot_reports).toHaveLength(2);
    expect(res.ranked_upgrades.length).toBe(2);
    expect(res.ranked_upgrades[0]!.dps_pct_per_div).toBeGreaterThan(0);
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
});
