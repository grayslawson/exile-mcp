import { describe, expect, it } from "vitest";
import {
  buildConstraintLedger,
  evaluateSwapConstraints,
  extractSlotStatFootprint,
  type BuildConstraintLedger,
} from "./constraints.js";
import { parsePobBuild } from "./parser.js";

describe("extractSlotStatFootprint", () => {
  it("extracts signed resists, dual resists, all-ele, attributes, and spirit while ignoring non-player lines", () => {
    const fp = extractSlotStatFootprint([
      "Bonded: +40% to Fire Resistance",
      "Minions have +25% to all Elemental Resistances",
      "Allies in your Presence have +20% to Cold Resistance",
      "Companions have +15% to Lightning Resistance",
      "Totems have +30% to Chaos Resistance",
      "Raised Zombies have +10% to Fire Resistance",
      "Enemies Frozen by you have -8% to Cold Resistance",
      "Your Hits inflict -12% to Fire Resistance",
      "You and Allies in your Presence have +15% to all Elemental Resistances",
      "+18% to Fire and Cold Resistances",
      "-10% to Lightning Resistance",
      "+22% to Chaos Resistance",
      "+12 to all Attributes",
      "+20 to Strength and Intelligence",
      "+35 to Spirit",
      "20% increased Spirit Reservation Efficiency",
    ]);

    expect(fp.allEleRes).toBe(15);
    expect(fp.fireRes).toBe(33); // +15 all ele + 18 dual
    expect(fp.coldRes).toBe(33); // +15 all ele + 18 dual (-8 Enemies Frozen ignored)
    expect(fp.lightningRes).toBe(5); // +15 all ele - 10 penalty
    expect(fp.chaosRes).toBe(22);
    expect(fp.allAttr).toBe(12);
    expect(fp.str).toBe(32); // +12 all + 20 dual
    expect(fp.dex).toBe(12);
    expect(fp.int).toBe(32); // +12 all + 20 dual
    expect(fp.spirit).toBe(35);
  });

  it("ignores non-player cold resist penalty on Enemies Frozen lines", () => {
    const fp = extractSlotStatFootprint([
      "Enemies Frozen by you have -8% to Cold Resistance",
      "+30% to Cold Resistance",
    ]);
    expect(fp.coldRes).toBe(30);
  });
});

describe("buildConstraintLedger", () => {
  it("computes resist overcap headroom, attribute headroom, spirit headroom, and non-corrupted swappable sockets", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Ember Loop
Ruby Ring
Implicits: 0
+30% to Fire Resistance
+25% to Cold Resistance</Item>
        <Item id="2">Rarity: RARE
Corrupted Helm
Twilight Tiara
Sockets: S S
Corrupted
Implicits: 0
+20% to Lightning Resistance</Item>
        <Item id="3">Rarity: RARE
Open Boots
Sekhema Sandals
Sockets: S S
Rune: Astrid's Creativity
Implicits: 0
Requirements:
Level: 70
Dex: 120
+15% to Fire Resistance</Item>
        <Item id="4">Rarity: RARE
Storm Bow
Warmonger Bow
Sockets: S S
Implicits: 0
Requirements:
Level: 70
Dex: 150
120% increased Physical Damage</Item>
        <ItemSet id="1">
          <Slot name="Ring 1" itemId="1"/>
          <Slot name="Helmet" itemId="2"/>
          <Slot name="Boots" itemId="3"/>
          <Slot name="Weapon 1" itemId="4"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="Life" value="2800"/>
      <PlayerStat stat="EnergyShield" value="400"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="FireResistOverCap" value="18"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="ColdResistOverCap" value="6"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="LightningResistOverCap" value="0"/>
      <PlayerStat stat="ChaosResist" value="40"/>
      <PlayerStat stat="Str" value="55"/>
      <PlayerStat stat="ReqStr" value="40"/>
      <PlayerStat stat="Dex" value="165"/>
      <PlayerStat stat="Int" value="70"/>
      <PlayerStat stat="ReqInt" value="70"/>
      <PlayerStat stat="Spirit" value="120"/>
      <PlayerStat stat="SpiritUnreserved" value="15"/>
    </PathOfBuilding2>`;

    const ledger = buildConstraintLedger(parsePobBuild(xml));
    expect(ledger.resistCap).toBe(75);
    expect(ledger.isCi).toBe(false);
    expect(ledger.ignoredResists).toEqual([]);
    expect(ledger.resistHeadroom).toEqual({ fire: 18, cold: 6, lightning: 0, chaos: -35 });
    expect(ledger.attributeHeadroom).toEqual({ str: 15, dex: 15, int: 0 });
    expect(ledger.spiritHeadroom).toBe(15);
    // Helmet corrupted (0); Boots 2 sockets - 1 socket-bound Astrid's Creativity = 1; Bow = 2 weapon sockets
    expect(ledger.swappableRuneSockets).toBe(1);
    expect(ledger.swappableWeaponSockets).toBe(2);
    expect(ledger.slotFootprints?.["ring 1"]?.coldRes).toBe(25);
  });

  it("ignores Chaos for Chaos Inoculation builds and Lightning for Doryani's Prototype builds", () => {
    const ciXml = `<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Stormweaver" level="92"/>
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
      <PlayerStat stat="EnergyShield" value="6500"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="FireResistOverCap" value="10"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="ColdResistOverCap" value="10"/>
      <PlayerStat stat="LightningResist" value="-150"/>
      <PlayerStat stat="ChaosResist" value="-60"/>
    </PathOfBuilding2>`;

    const ledger = buildConstraintLedger(parsePobBuild(ciXml));
    expect(ledger.isCi).toBe(true);
    expect(ledger.ignoredResists).toEqual(expect.arrayContaining(["chaos", "lightning"]));

    const swap = evaluateSwapConstraints(ledger, {
      slot: "Ring 1",
      removedItemLines: ["+40% to Chaos Resistance", "+45% to Lightning Resistance"],
      candidateItemLines: ["+10% to Fire Resistance"],
    });
    expect(swap.verdict).toBe("SAFE");
    expect(swap.violations).toEqual([]);
    expect(swap.warning).toBeNull();
  });
});

describe("evaluateSwapConstraints", () => {
  it("catches a tight-resist ring swap and fixes -19% Cold Res with 2x Glacial Rune", () => {
    const ledger: BuildConstraintLedger = {
      resistCap: 75,
      isCi: false,
      ignoredResists: [],
      resistHeadroom: { fire: 12, cold: 6, lightning: 8, chaos: 5 },
      attributeHeadroom: { str: 20, dex: 20, int: 20 },
      spiritHeadroom: 10,
      swappableRuneSockets: 2,
    };

    const res = evaluateSwapConstraints(ledger, {
      slot: "Ring 1",
      removedItemLines: ["+25% to Cold Resistance"],
      candidateItemLines: ["+60 to maximum Life", "Enemies Frozen by you have -8% to Cold Resistance"],
    });

    expect(res.afterHeadroom.coldRes).toBe(-19);
    expect(res.verdict).toBe("FIXABLE_WITH_RUNES");
    expect(res.runeCompensation.possible).toBe(true);
    expect(res.runeCompensation.runesNeeded).toEqual([
      { rune: "Glacial Rune", count: 2, stat: "coldRes", valuePerRune: 14, slotType: "armour" },
    ]);
    expect(res.warning).toBe("BREAKS Cold Res (-19% below cap); fixable with 2x Glacial Rune");
  });

  it("marks unfixable multi-resist bricks as BREAKS_CONSTRAINTS", () => {
    const ledger: BuildConstraintLedger = {
      resistCap: 75,
      isCi: false,
      ignoredResists: [],
      resistHeadroom: { fire: 0, cold: 2, lightning: 0, chaos: 0 },
      attributeHeadroom: { str: 10, dex: 10, int: 10 },
      spiritHeadroom: 0,
      swappableRuneSockets: 1,
    };

    const res = evaluateSwapConstraints(ledger, {
      slot: "Ring 1",
      removedItemLines: ["+40% to Cold Resistance", "+30% to Fire Resistance"],
      candidateItemLines: ["+80 to maximum Life"],
    });

    expect(res.verdict).toBe("BREAKS_CONSTRAINTS");
    expect(res.runeCompensation.possible).toBe(false);
    expect(res.violations.map((v) => v.stat)).toEqual(["fireRes", "coldRes"]);
    expect(res.warning).toContain("BREAKS Fire Res (-30% below cap), Cold Res (-38% below cap)");
  });

  it("uses exact live 1.0.1 attribute (+9) and weapon Spirit (+15 Soul Core of Azcapa) rune values", () => {
    const attrLedger: BuildConstraintLedger = {
      resistCap: 75,
      isCi: false,
      ignoredResists: ["chaos"],
      resistHeadroom: { fire: 20, cold: 20, lightning: 20, chaos: 0 },
      attributeHeadroom: { str: 0, dex: 0, int: 0 },
      spiritHeadroom: 0,
      swappableRuneSockets: 1,
      swappableWeaponSockets: 0,
    };

    // -12 Str cannot be fixed with 1x Robust Rune (+9 Str in live data/runes-1.0.json)
    const strUnfixable = evaluateSwapConstraints(attrLedger, {
      slot: "Amulet",
      removedItemLines: ["+12 to Strength"],
      candidateItemLines: [],
    });
    expect(strUnfixable.verdict).toBe("BREAKS_CONSTRAINTS");
    expect(strUnfixable.runeCompensation.remainingDeficits.str).toBe(3);

    // -15 Spirit needs a weapon socket (Soul Core of Azcapa), not an armour socket
    const spiritNoWeapon = evaluateSwapConstraints(attrLedger, {
      slot: "Amulet",
      removedItemLines: ["+15 to Spirit"],
      candidateItemLines: [],
    });
    expect(spiritNoWeapon.verdict).toBe("BREAKS_CONSTRAINTS");

    const spiritWithWeapon = evaluateSwapConstraints(
      { ...attrLedger, swappableWeaponSockets: 1 },
      {
        slot: "Amulet",
        removedItemLines: ["+15 to Spirit"],
        candidateItemLines: [],
      },
    );
    expect(spiritWithWeapon.verdict).toBe("FIXABLE_WITH_RUNES");
    expect(spiritWithWeapon.runeCompensation.runesNeeded).toEqual([
      { rune: "Soul Core of Azcapa", count: 1, stat: "spirit", valuePerRune: 15, slotType: "weapon" },
    ]);
  });

  it("chooses Soul Core of Citaqualotl (+6% all ele) when it covers more total elemental deficit than a single-element rune", () => {
    const ledger: BuildConstraintLedger = {
      resistCap: 75,
      isCi: false,
      ignoredResists: ["chaos"],
      resistHeadroom: { fire: 0, cold: 0, lightning: 0, chaos: 0 },
      attributeHeadroom: { str: 0, dex: 0, int: 0 },
      spiritHeadroom: 0,
      swappableRuneSockets: 1,
    };

    const res = evaluateSwapConstraints(ledger, {
      slot: "Ring 1",
      removedItemLines: ["+6% to all Elemental Resistances"],
      candidateItemLines: [],
    });
    expect(res.verdict).toBe("FIXABLE_WITH_RUNES");
    expect(res.runeCompensation.runesNeeded).toEqual([
      { rune: "Soul Core of Citaqualotl", count: 1, stat: "allEleRes", valuePerRune: 6, slotType: "armour" },
    ]);
  });
});
