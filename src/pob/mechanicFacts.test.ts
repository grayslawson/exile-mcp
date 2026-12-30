import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { auditPobBuild } from "./audit.js";
import { extractEquippedMechanicFacts, MAX_MECHANIC_FACT_CARDS } from "./mechanicFacts.js";
import { parsePobBuild } from "./parser.js";

function makeXml(opts: {
  items?: string;
  slots?: string;
  nodes?: string;
  customMods?: string;
  stats?: string;
}): string {
  const customModsTag = opts.customMods
    ? `<Config><ConfigSet id="1"><Input name="customMods" string="${opts.customMods}"/></ConfigSet></Config>`
    : "";
  const treeTag = opts.nodes
    ? `<Tree activeSpec="1"><Spec treeVersion="1_0" nodes="${opts.nodes}"/></Tree>`
    : "";
  const itemsTag = opts.items
    ? `<Items activeItemSet="1">${opts.items}<ItemSet id="1">${opts.slots ?? ""}</ItemSet></Items>`
    : "";
  const statsTag =
    opts.stats ??
    `<PlayerStat stat="CombinedDPS" value="500000"/>
     <PlayerStat stat="TotalEHP" value="30000"/>
     <PlayerStat stat="Life" value="3500"/>
     <PlayerStat stat="FireResist" value="75"/>
     <PlayerStat stat="ColdResist" value="75"/>
     <PlayerStat stat="LightningResist" value="75"/>
     <PlayerStat stat="ChaosResist" value="75"/>`;
  return `<PathOfBuilding2>
    <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
    ${customModsTag}
    ${treeTag}
    ${itemsTag}
    ${statsTag}
  </PathOfBuilding2>`;
}

describe("extractEquippedMechanicFacts", () => {
  it("returns empty array for plain builds with no high-trap items/nodes", () => {
    const build = parsePobBuild(
      makeXml({
        items: `<Item id="1">Rarity: RARE
Plain Belt
Plate Belt
Implicits: 0
+80 to maximum Life</Item>`,
        slots: `<Slot name="Belt" itemId="1"/>`,
      }),
    );
    expect(extractEquippedMechanicFacts(build)).toEqual([]);
    const audit = auditPobBuild(build);
    expect(audit.mechanic_facts).toBeUndefined();
  });

  it("extracts Mageblood rule and only equipped Legacies (ignoring Variant metadata lines)", () => {
    const build = parsePobBuild(
      makeXml({
        items: `<Item id="1">Rarity: UNIQUE
Mageblood
Utility Belt
Variant: Legacy of Amethyst
Variant: Legacy of Basalt
Variant: Legacy of Quicksilver
Implicits: 1
20% of Flask Recovery applied Instantly
Legacy of Silver
Legacy of Diamond
Legacy of Jade
Legacy of Granite</Item>`,
        slots: `<Slot name="Belt" itemId="1"/>`,
      }),
    );
    const facts = extractEquippedMechanicFacts(build);
    const byName = new Map(facts.map((f) => [f.name, f.fact]));

    expect(byName.get("Mageblood")).toMatch(/NEVER Divine Mageblood/i);
    expect(byName.get("Legacy of Silver")).toMatch(/30% increased Skill Speed.*NOT Onslaught.*Silver Charm/i);
    expect(byName.get("Legacy of Diamond")).toMatch(/75% increased Critical Hit Chance/i);
    expect(byName.get("Legacy of Jade")).toMatch(/\+2,000 Evasion Rating/i);
    expect(byName.get("Legacy of Granite")).toMatch(/\+2,000 Armour/i);

    // Must NOT emit unequipped Variant lines
    expect(byName.has("Legacy of Amethyst")).toBe(false);
    expect(byName.has("Legacy of Basalt")).toBe(false);
    expect(byName.has("Legacy of Quicksilver")).toBe(false);
  });

  it("extracts all remaining Mageblood Legacies accurately", () => {
    const build = parsePobBuild(
      makeXml({
        items: `<Item id="1">Rarity: UNIQUE
Mageblood
Utility Belt
Implicits: 0
Legacy of Bismuth
Legacy of Ruby
Legacy of Topaz
Legacy of Sapphire
Legacy of Basalt
Legacy of Amethyst
Legacy of Quicksilver
Legacy of Sulphur
Legacy of Gold
Legacy of Stibnite</Item>`,
        slots: `<Slot name="Belt" itemId="1"/>`,
      }),
    );
    const facts = extractEquippedMechanicFacts(build);
    const byName = new Map(facts.map((f) => [f.name, f.fact]));

    expect(byName.get("Legacy of Bismuth")).toMatch(/\+45% to all Elemental Resistances/i);
    expect(byName.get("Legacy of Ruby")).toMatch(/\+60% Fire Res.*\+5% Maximum/i);
    expect(byName.get("Legacy of Topaz")).toMatch(/\+60% Lightning Res.*\+5% Maximum/i);
    expect(byName.get("Legacy of Sapphire")).toMatch(/\+60% Cold Res.*\+5% Maximum/i);
    expect(byName.get("Legacy of Basalt")).toMatch(/150% increased Armour/i);
    expect(byName.get("Legacy of Amethyst")).toMatch(/\+45% to Chaos Resistance/i);
    expect(byName.get("Legacy of Quicksilver")).toMatch(/30% increased Movement Speed/i);
    expect(byName.get("Legacy of Sulphur")).toMatch(/60% increased Damage.*Consecrated Ground/i);
    expect(byName.get("Legacy of Gold")).toMatch(/45% increased Rarity of Items found/i);
    expect(byName.get("Legacy of Stibnite")).toMatch(/150% increased Evasion Rating/i);
    expect(facts.length).toBeLessThanOrEqual(MAX_MECHANIC_FACT_CARDS);
  });

  it("extracts high-trap uniques (including swap sets), keystones, and ascendancy notables", () => {
    const build = parsePobBuild(
      makeXml({
        // Iron Reflexes (28492), Giant's Blood (32349), Karui Artefacts (49874), Manifold Master (50042)
        nodes: "28492,32349,49874,50042",
        customMods: "Abundance&#10;Restraint",
        items: `<Item id="1">Rarity: UNIQUE
Cradle of Blood
Anemic Flask
Implicits: 0
No Mana Recovery</Item>
<Item id="2">Rarity: UNIQUE
Svalinn
Crucible Tower Shield
Implicits: 0</Item>
<Item id="3">Rarity: UNIQUE
Constricting Command
Viper Cap
Implicits: 0
Require 4 fewer enemies to be Surrounded</Item>
<Item id="4">Rarity: UNIQUE
Kalandra's Touch
Ring
Implicits: 0
Reflects opposite Ring</Item>
<Item id="5">Rarity: UNIQUE
Greentusk
Sanctuary Sword
Implicits: 0</Item>`,
        slots: `<Slot name="Flask 2" itemId="1"/>
<Slot name="Weapon 2 Swap" itemId="2"/>
<Slot name="Helmet" itemId="3"/>
<Slot name="Ring 1" itemId="4"/>
<Slot name="Weapon 1 Swap" itemId="5"/>`,
      }),
    );

    const facts = extractEquippedMechanicFacts(build);
    expect(facts.length).toBe(11);
    expect(facts.length).toBeLessThanOrEqual(MAX_MECHANIC_FACT_CARDS);
    const byName = new Map(facts.map((f) => [f.name, f.fact]));

    expect(byName.get("Cradle of Blood")).toMatch(/No Mana Recovery.*0 Guard.*Karui Artefacts.*Bloodwell/i);
    expect(byName.get("Svalinn")).toMatch(/Lucky Block.*50%.*75%.*Cast on Block/i);
    expect(byName.get("Constricting Command")).toMatch(/minimum 1 enemy.*-4 and -5/i);
    expect(byName.get("Kalandra's Touch")).toMatch(/Mirrors the other ring.*2x/i);
    expect(byName.get("Greentusk")).toMatch(/Off-hand applies Parried.*Main-hand counts all hits/i);
    expect(byName.get("Iron Reflexes")).toMatch(/Converts all Evasion to Armour.*Deflection to 0/i);
    expect(byName.get("Giant's Blood")).toMatch(/2H martial weapons.*triples.*halves/i);
    expect(byName.get("Karui Artefacts")).toMatch(/\+200 Life.*15%.*Guard.*0 with Cradle of Blood/i);
    expect(byName.get("Abundance")).toMatch(/overflows max Life.*80% less leeched at Full Life/i);
    expect(byName.get("Restraint")).toMatch(/Prevents up to 50%.*Rage.*4s/i);
    expect(byName.get("Manifold Master")).toMatch(/WS3 \+ 6 WS points = 30 regular WS pts.*31 XML entries/i);
  });

  it("caps emitted cards at 12 entries", () => {
    const build = parsePobBuild(
      makeXml({
        nodes: "28492,32349,49874,50042",
        customMods: "Abundance&#10;Restraint",
        items: `<Item id="1">Rarity: UNIQUE
Mageblood
Utility Belt
Implicits: 0
Legacy of Silver
Legacy of Diamond
Legacy of Jade
Legacy of Granite</Item>
<Item id="2">Rarity: UNIQUE
Cradle of Blood
Anemic Flask
Implicits: 0
No Mana Recovery</Item>
<Item id="3">Rarity: UNIQUE
Svalinn
Crucible Tower Shield
Implicits: 0</Item>
<Item id="4">Rarity: UNIQUE
Constricting Command
Viper Cap
Implicits: 0</Item>
<Item id="5">Rarity: UNIQUE
Kalandra's Touch
Ring
Implicits: 0</Item>
<Item id="6">Rarity: UNIQUE
Greentusk
Sanctuary Sword
Implicits: 0</Item>`,
        slots: `<Slot name="Belt" itemId="1"/>
<Slot name="Flask 2" itemId="2"/>
<Slot name="Weapon 2" itemId="3"/>
<Slot name="Helmet" itemId="4"/>
<Slot name="Ring 1" itemId="5"/>
<Slot name="Weapon 1 Swap" itemId="6"/>`,
      }),
    );

    const facts = extractEquippedMechanicFacts(build);
    expect(facts).toHaveLength(MAX_MECHANIC_FACT_CARDS);
  });

  it("attaches glossary-clean mechanic_facts to auditPobBuild()", () => {
    const build = parsePobBuild(
      makeXml({
        nodes: "28492,49874,50042",
        customMods: "Abundance&#10;Restraint",
        items: `<Item id="1">Rarity: UNIQUE
Mageblood
Utility Belt
Implicits: 0
Legacy of Silver
Legacy of Diamond
Legacy of Jade
Legacy of Granite</Item>
<Item id="2">Rarity: UNIQUE
Cradle of Blood
Anemic Flask
Implicits: 0
No Mana Recovery</Item>
<Item id="3">Rarity: UNIQUE
Svalinn
Crucible Tower Shield
Implicits: 0</Item>`,
        slots: `<Slot name="Belt" itemId="1"/>
<Slot name="Flask 2" itemId="2"/>
<Slot name="Weapon 2 Swap" itemId="3"/>`,
      }),
    );

    const audit = auditPobBuild(build);
    expect(audit.mechanic_facts).toBeDefined();
    expect(audit.mechanic_facts!.length).toBeGreaterThanOrEqual(8);
    expect(audit.mechanic_facts!.length).toBeLessThanOrEqual(MAX_MECHANIC_FACT_CARDS);

    // Every emitted fact card must pass player-natural glossary check with zero Interlude references
    for (const card of audit.mechanic_facts!) {
      const checkName = checkPoe2Copy(card.name);
      const checkFact = checkPoe2Copy(card.fact);
      expect(checkName.ok, `Bad copy in name "${card.name}": ${JSON.stringify(checkName.issues)}`).toBe(true);
      expect(checkFact.ok, `Bad copy in fact "${card.fact}": ${JSON.stringify(checkFact.issues)}`).toBe(true);
      expect(card.fact).not.toMatch(/\binterlude/i);
    }

    // Also verify all 14 Mageblood Legacy cards pass checkPoe2Copy
    const allLegaciesBuild = parsePobBuild(
      makeXml({
        items: `<Item id="1">Rarity: UNIQUE
Mageblood
Utility Belt
Implicits: 0
Legacy of Silver
Legacy of Diamond
Legacy of Jade
Legacy of Granite
Legacy of Bismuth
Legacy of Ruby
Legacy of Topaz
Legacy of Sapphire
Legacy of Basalt
Legacy of Amethyst
Legacy of Quicksilver
Legacy of Sulphur
Legacy of Gold
Legacy of Stibnite</Item>`,
        slots: `<Slot name="Belt" itemId="1"/>`,
      }),
    );
    for (const card of extractEquippedMechanicFacts(allLegaciesBuild)) {
      const res = checkPoe2Copy(`${card.name}: ${card.fact}`);
      expect(res.ok, `Glossary fail on ${card.name}: ${JSON.stringify(res.issues)}`).toBe(true);
      expect(card.fact).not.toMatch(/\binterlude/i);
    }
  });
});
