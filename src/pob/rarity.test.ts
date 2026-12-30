import { describe, expect, it } from "vitest";
import { parsePobBuild } from "./parser.js";
import { computeBuildItemRarity } from "./rarity.js";

function buildXmlWithItems(items: Array<{ slot: string; raw: string }>): string {
  const itemNodes = items.map((it, i) => `<Item id="${i + 1}">${it.raw}</Item>`).join("\n");
  const slotNodes = items.map((it, i) => `<Slot name="${it.slot}" itemId="${i + 1}"/>`).join("\n");
  return `<PathOfBuilding2>
    <Build className="Witch" ascendClassName="Blood Mage" level="94"/>
    <Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" ascendClassId="1" nodes=""/></Tree>
    <Items activeItemSet="1">
      ${itemNodes}
      <ItemSet id="1">${slotNodes}</ItemSet>
    </Items>
  </PathOfBuilding2>`;
}

describe("computeBuildItemRarity", () => {
  it("sums implicit, explicit, fractured, desecrated, and rune (Rabbit Idol 12%) rarity without double counting", () => {
    const xml = buildXmlWithItems([
      {
        slot: "Body Armour",
        raw: `Rarity: RARE
Lucky Shroud
Hexer's Robe
Rune: Rabbit Idol
Implicits: 1
{enchant}{rune}12% increased Rarity of Items found
{fractured}18% increased Rarity of Items found
{desecrated}15% increased Rarity of Items found
+80 to maximum Life`,
      },
      {
        slot: "Amulet",
        raw: `Rarity: RARE
Gold Pendant
Gold Amulet
Implicits: 1
14% increased Rarity of Items found
25% increased Rarity of Items found
+2 to Level of all Spell Skills`,
      },
      {
        slot: "Boots",
        raw: `Rarity: RARE
Swift Greaves
Wrapped Sandals
Implicits: 0
30% increased Movement Speed
+40% to Fire Resistance`,
      },
    ]);

    const res = computeBuildItemRarity(parsePobBuild(xml));
    // Body Armour: 12 (rune, NOT 24) + 18 (fractured) + 15 (desecrated) = 45
    // Amulet: 14 (implicit) + 25 (explicit) = 39
    expect(res.total_rarity_pct).toBe(84);
    expect(res.by_slot).toEqual([
      { slot: "Body Armour", item_name: "Lucky Shroud", rarity_pct: 45 },
      { slot: "Amulet", item_name: "Gold Pendant", rarity_pct: 39 },
    ]);
  });

  it("falls back to runes-1.0.json when Rabbit Idol or Legacy of Erian's Cobble lacks a materialized {rune} line, and ignores Rabbit Idol in a Sceptre", () => {
    const xml = buildXmlWithItems([
      {
        slot: "Body Armour",
        raw: `Rarity: RARE
Unexpanded Robe
Hexer's Robe
Rune: Rabbit Idol
Implicits: 0
20% increased Rarity of Items found`,
      },
      {
        slot: "Helmet",
        raw: `Rarity: RARE
Aldur Helm
Kamasa Tiara
Rune: Legacy of Erian&apos;s Cobble
Implicits: 0
{desecrated}10% increased Rarity of Items found`,
      },
      {
        slot: "Weapon 1",
        raw: `Rarity: RARE
Spirit Sceptre
Rattling Sceptre
Rune: Rabbit Idol
Implicits: 1
{enchant}{rune}15% increased Spirit
+100 to Spirit`,
      },
    ]);

    const res = computeBuildItemRarity(parsePobBuild(xml));
    expect(res.total_rarity_pct).toBe(52);
    expect(res.by_slot).toEqual([
      { slot: "Body Armour", item_name: "Unexpanded Robe", rarity_pct: 32 },
      { slot: "Helmet", item_name: "Aldur Helm", rarity_pct: 20 },
    ]);
  });

  it("mirrors Ring 2 rarity onto Ring 1 when Ring 1 is Kalandra's Touch", () => {
    const xml = buildXmlWithItems([
      {
        slot: "Ring 1",
        raw: `Rarity: UNIQUE
Kalandra's Touch
Ring
Implicits: 0
Reflects your other Ring`,
      },
      {
        slot: "Ring 2",
        raw: `Rarity: RARE
Mirror Gold Band
Gold Ring
Implicits: 1
15% increased Rarity of Items found
{fractured}24% increased Rarity of Items found
{desecrated}11% increased Rarity of Items found`,
      },
    ]);

    const res = computeBuildItemRarity(parsePobBuild(xml));
    expect(res.total_rarity_pct).toBe(100);
    expect(res.by_slot).toEqual([
      { slot: "Ring 1", item_name: "Kalandra's Touch", rarity_pct: 50, mirrored: true },
      { slot: "Ring 2", item_name: "Mirror Gold Band", rarity_pct: 50 },
    ]);
  });

  it("mirrors Ring 1 rarity onto Ring 2 when Ring 2 is Kalandra's Touch", () => {
    const xml = buildXmlWithItems([
      {
        slot: "Ring 1",
        raw: `Rarity: RARE
Solar Band
Gold Ring
Implicits: 1
12% increased Rarity of Items found
28% increased Rarity of Items found`,
      },
      {
        slot: "Ring 2",
        raw: `Rarity: UNIQUE
Kalandra's Touch
Ring
Implicits: 0
Reflects your other Ring`,
      },
    ]);

    const res = computeBuildItemRarity(parsePobBuild(xml));
    expect(res.total_rarity_pct).toBe(80);
    expect(res.by_slot).toEqual([
      { slot: "Ring 1", item_name: "Solar Band", rarity_pct: 40 },
      { slot: "Ring 2", item_name: "Kalandra's Touch", rarity_pct: 40, mirrored: true },
    ]);
  });

  it("handles Kalandra's Touch with empty opposite ring, double Kalandra, reduced rarity, swap exclusion, and Bonded rune lines", () => {
    const aloneXml = buildXmlWithItems([
      {
        slot: "Ring 1",
        raw: `Rarity: UNIQUE
Kalandra's Touch
Ring
Implicits: 0`,
      },
    ]);
    expect(computeBuildItemRarity(parsePobBuild(aloneXml))).toEqual({
      total_rarity_pct: 0,
      by_slot: [],
    });

    const doubleKalandraXml = buildXmlWithItems([
      {
        slot: "Ring 1",
        raw: `Rarity: UNIQUE\nKalandra's Touch\nRing\nImplicits: 0`,
      },
      {
        slot: "Ring 2",
        raw: `Rarity: UNIQUE\nKalandra's Touch\nRing\nImplicits: 0`,
      },
    ]);
    expect(computeBuildItemRarity(parsePobBuild(doubleKalandraXml))).toEqual({
      total_rarity_pct: 0,
      by_slot: [],
    });

    const edgeXml = buildXmlWithItems([
      {
        slot: "Ring 1",
        raw: `Rarity: UNIQUE\nKalandra's Touch\nRing\nImplicits: 0`,
      },
      {
        slot: "Ring 2",
        raw: `Rarity: UNIQUE\nVentor's Gamble\nGold Ring\nImplicits: 1\n15% increased Rarity of Items found\n25% reduced Rarity of Items found`,
      },
      {
        slot: "Weapon 2 Swap",
        raw: `Rarity: RARE\nSwap Shield\nTower Shield\nImplicits: 0\n50% increased Rarity of Items found`,
      },
      {
        slot: "Gloves",
        raw: `Rarity: RARE\nMF Gloves\nFine Bracers\nImplicits: 2\n{enchant}{rune}10% increased Rarity of Items found\n{enchant}{rune}Bonded: 15% increased Rarity of Items found\n20% increased Rarity of Items found`,
      },
    ]);
    const edgeRes = computeBuildItemRarity(parsePobBuild(edgeXml));
    // Ring 2: 15 - 25 = -10, Ring 1 mirrored: -10, Gloves: 10 + 20 = 30 (Bonded skipped), Swap excluded
    expect(edgeRes.total_rarity_pct).toBe(10);
    expect(edgeRes.by_slot).toEqual([
      { slot: "Ring 1", item_name: "Kalandra's Touch", rarity_pct: -10, mirrored: true },
      { slot: "Ring 2", item_name: "Ventor's Gamble", rarity_pct: -10 },
      { slot: "Gloves", item_name: "MF Gloves", rarity_pct: 30 },
    ]);
  });

  it("handles synthetic items with raw empty and Rabbit Idol already listed in implicits without double counting", () => {
    const base = parsePobBuild(buildXmlWithItems([]));
    base.items = [
      {
        slot: "Body Armour",
        name: "Synthetic Robe",
        base: "Hexer's Robe",
        rarity: "rare",
        raw: "",
        runes: ["Rabbit Idol"],
        implicits: ["12% increased Rarity of Items found"],
        explicits: ["18% increased Rarity of Items found"],
        isSwap: false,
      },
    ];
    expect(computeBuildItemRarity(base)).toEqual({
      total_rarity_pct: 30,
      by_slot: [{ slot: "Body Armour", item_name: "Synthetic Robe", rarity_pct: 30 }],
    });
  });

  it("interpolates PoB2 {range:r}(min-max)% rolls and mirrors Eagle Loop with Kalandra's Touch (102% Grays eviscerate fixture)", () => {
    const xml = buildXmlWithItems([
      {
        slot: "Ring 1",
        raw: `Rarity: UNIQUE
Kalandra&apos;s Touch
Ring
Implicits: 0
Reflects your other Ring`,
      },
      {
        slot: "Ring 2",
        raw: `Rarity: RARE
Eagle Loop
Gold Ring
Item Level: 82
Prefix: {range:1}IncreasedItemRarityImplicit
Suffix: {tags:drop}{range:1}ItemRaritySuffix5
Implicits: 1
{tags:drop}{range:1}(6-15)% increased Rarity of Items found
{tags:drop}{suffix}{range:1}(15-18)% increased Rarity of Items found
+85 to maximum Life`,
      },
      {
        slot: "Amulet",
        raw: `Rarity: RARE
Brimstone Pendant
Gold Amulet
Item Level: 83
Implicits: 1
{tags:drop}{range:0.875}(12-20)% increased Rarity of Items found
+3 to Level of all Melee Skills`,
      },
      {
        slot: "Boots",
        raw: `Rarity: RARE
Rune Slippers
Silk Slippers
Item Level: 80
Implicits: 0
{tags:drop}{suffix}{crafted}{range:0.666667}(15-18)% increased Rarity of Items found
35% increased Movement Speed`,
      },
    ]);

    const res = computeBuildItemRarity(parsePobBuild(xml));
    // Eagle Loop: 15 + 18 = 33, Kalandra's Touch mirrors 33, Brimstone Pendant: 19, Rune Slippers: 17 -> 102
    expect(res.total_rarity_pct).toBe(102);
    expect(res.by_slot).toEqual([
      { slot: "Ring 1", item_name: "Kalandra's Touch", rarity_pct: 33, mirrored: true },
      { slot: "Ring 2", item_name: "Eagle Loop", rarity_pct: 33 },
      { slot: "Amulet", item_name: "Brimstone Pendant", rarity_pct: 19 },
      { slot: "Boots", item_name: "Rune Slippers", rarity_pct: 17 },
    ]);
  });

  it("handles Ctrl+Alt+C rolled(min-max)%, bare (min-max)% midpoint, decimal ranges, clamped r, and negative/reduced ranges", () => {
    const xml = buildXmlWithItems([
      {
        slot: "Amulet",
        raw: `Rarity: RARE
Actual Roll Pendant
Gold Amulet
Implicits: 1
19(12-20)% increased Rarity of Items found`,
      },
      {
        slot: "Helmet",
        raw: `Rarity: RARE
Midpoint Crown
Kamasa Tiara
Implicits: 0
(12-20)% increased Rarity of Items found`,
      },
      {
        slot: "Gloves",
        raw: `Rarity: RARE
Clamped Mitts
Fine Bracers
Implicits: 0
{range:1.5}(10-20)% increased Rarity of Items found
{range:-0.25}(6-14)% increased Rarity of Items found`,
      },
      {
        slot: "Belt",
        raw: `Rarity: UNIQUE
Decimal Cord
Heavy Belt
Implicits: 0
{range:0.5}(1.0-2.0)% increased Rarity of Items found`,
      },
      {
        slot: "Boots",
        raw: `Rarity: UNIQUE
Reduced Greaves
Wrapped Sandals
Implicits: 0
(5-15)% reduced Rarity of Items found
-10% reduced Rarity of Items found`,
      },
    ]);

    const res = computeBuildItemRarity(parsePobBuild(xml));
    // Amulet: 19, Helmet: 16 (midpoint), Gloves: 20 + 6 = 26, Belt: 1.5, Boots: -10 + 10 = 0 (omitted)
    expect(res.total_rarity_pct).toBe(62.5);
    expect(res.by_slot).toEqual([
      { slot: "Amulet", item_name: "Actual Roll Pendant", rarity_pct: 19 },
      { slot: "Helmet", item_name: "Midpoint Crown", rarity_pct: 16 },
      { slot: "Gloves", item_name: "Clamped Mitts", rarity_pct: 26 },
      { slot: "Belt", item_name: "Decimal Cord", rarity_pct: 1.5 },
    ]);
  });

  it("handles Kalandra's Touch curly apostrophe, negative range interpolation, and {variant:...} filtering", () => {
    const xml = buildXmlWithItems([
      {
        slot: "Ring 1",
        raw: `Rarity: UNIQUE
Kalandra\u2019s Touch
Ring
Implicits: 0
Reflects your other Ring`,
      },
      {
        slot: "Ring 2",
        raw: `Rarity: UNIQUE
Ventor's Gamble
Gold Ring
Variant: Legacy
Variant: Current
Selected Variant: 2
Implicits: 1
{variant:1}{range:1}(10-15)% increased Rarity of Items found
{variant:2}{range:0.875}(12-20)% increased Rarity of Items found
{variant:1,2}{range:0.2}(-25-25)% increased Rarity of Items found`,
      },
    ]);

    const res = computeBuildItemRarity(parsePobBuild(xml));
    // Ring 2: variant 2 only -> 19 + (-15) = 4; Kalandra mirrors 4 -> total 8
    expect(res.total_rarity_pct).toBe(8);
    expect(res.by_slot).toEqual([
      { slot: "Ring 1", item_name: "Kalandra\u2019s Touch", rarity_pct: 4, mirrored: true },
      { slot: "Ring 2", item_name: "Ventor's Gamble", rarity_pct: 4 },
    ]);
  });

  it("gates Bonded: rarity lines by ascendancy (excluded on non-Shaman, counted on Shaman) and avoids double-counting range-encoded Rabbit Idol", () => {
    const makeBuild = (ascendClassName: string) => `<PathOfBuilding2>
      <Build className="Druid" ascendClassName="${ascendClassName}" level="92"/>
      <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" ascendClassId="1" nodes=""/></Tree>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Lucky Vest
Hexer's Robe
Rune: Rabbit Idol
Implicits: 2
{enchant}{rune}{range:0.5}(10-14)% increased Rarity of Items found
{enchant}{rune}Bonded: {range:1}(10-15)% increased Rarity of Items found
{tags:drop}{range:0.5}(10-20)% increased Rarity of Items found</Item>
        <ItemSet id="1"><Slot name="Body Armour" itemId="1"/></ItemSet>
      </Items>
    </PathOfBuilding2>`;

    // Non-Shaman: Rabbit Idol 12 (not 24) + explicit 15 = 27 (Bonded skipped)
    expect(computeBuildItemRarity(parsePobBuild(makeBuild("Oracle")))).toEqual({
      total_rarity_pct: 27,
      by_slot: [{ slot: "Body Armour", item_name: "Lucky Vest", rarity_pct: 27 }],
    });

    // Shaman: Rabbit Idol 12 (not 24) + Bonded 15 + explicit 15 = 42
    expect(computeBuildItemRarity(parsePobBuild(makeBuild("Shaman")))).toEqual({
      total_rarity_pct: 42,
      by_slot: [{ slot: "Body Armour", item_name: "Lucky Vest", rarity_pct: 42 }],
    });
  });

  it("skips metadata lines and falls back cleanly when item.raw lacks Implicits: header", () => {
    const base = parsePobBuild(buildXmlWithItems([]));
    base.items = [
      {
        slot: "Ring 1",
        name: "No Header Ring",
        base: "Gold Ring",
        rarity: "rare",
        raw: `Rarity: RARE
No Header Ring
Gold Ring
Prefix: {tags:drop}{range:1}20% increased Rarity of Items found
{tags:drop}{range:0.875}(12-20)% increased Rarity of Items found`,
        implicits: [],
        explicits: ["(12-20)% increased Rarity of Items found"],
        isSwap: false,
      },
      {
        slot: "Amulet",
        name: "Meta Only Amulet",
        base: "Gold Amulet",
        rarity: "rare",
        raw: `Rarity: RARE
Meta Only Amulet
Gold Amulet`,
        implicits: ["14% increased Rarity of Items found"],
        explicits: ["20% increased Rarity of Items found"],
        isSwap: false,
      },
    ];
    expect(computeBuildItemRarity(base)).toEqual({
      total_rarity_pct: 53,
      by_slot: [
        { slot: "Ring 1", item_name: "No Header Ring", rarity_pct: 19 },
        { slot: "Amulet", item_name: "Meta Only Amulet", rarity_pct: 34 },
      ],
    });
  });
});
