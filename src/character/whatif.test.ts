import { describe, expect, it } from "vitest";
import { characterFromParsed, type Character } from "./model.js";
import { parsePobBuild } from "../pob/parser.js";
import { whatIfGearChangeWarnings } from "./whatif.js";

describe("whatIfGearChangeWarnings", () => {
  it("excludes granted skills (Tree:, Item:, Default Attack) from the 9-slot cap when removing an Unset Ring", () => {
    const gemSkill = (i: number) => ({
      label: `Skill ${i}`,
      enabled: true,
      main: i === 1,
      gems: [{ name: `Active Gem ${i}`, level: 20, quality: 20, enabled: true, support: false }],
    });

    const character: Character = {
      schema: 1,
      source: { kind: "pob-xml" },
      className: "Ranger",
      ascendancy: "Deadeye",
      level: 90,
      mainSkill: "Active Gem 1",
      items: [
        {
          slot: "Ring 1",
          name: "Old Unset",
          base: "Unset Ring",
          rarity: "RARE",
          corrupted: false,
          runes: [],
          mods: {
            implicit: ["Grants 1 additional Skill Slot"],
            explicit: [],
            fractured: [],
            desecrated: [],
            crafted: [],
            enchant: [],
            rune: [],
          },
        },
      ],
      skills: [
        ...Array.from({ length: 8 }, (_, idx) => gemSkill(idx + 1)),
        {
          label: "Granted Tree Skill",
          source: "Tree:12345",
          enabled: true,
          main: false,
          gems: [{ name: "Tree Skill", level: 1, quality: 0, enabled: true, support: false }],
        },
        {
          label: "Granted Item Skill",
          source: "Item:1:Rare Wand",
          enabled: true,
          main: false,
          gems: [{ name: "Item Skill", level: 18, quality: 0, enabled: true, support: false }],
        },
      ],
      passives: {
        nodeIds: [],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        attributeOverrides: { str: [], dex: [], int: [] },
      },
      jewels: [],
      config: {},
    };

    const warnings = whatIfGearChangeWarnings(character, [
      {
        type: "equip_item",
        slot: "Ring 1",
        item_text: "Rarity: RARE\nNew Ring\nBreach Ring\nImplicits: 0\n+60 to maximum Life",
      },
    ]);
    expect(warnings.some((w) => /Skill Slot/i.test(w))).toBe(false);
  });

  it("preserves skill group source from ParsedPobBuild in characterFromParsed", () => {
    const parsed = parsePobBuild(`<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Infernalist" level="85"/>
      <Skills>
        <Skill enabled="true" source="Item:1:Sceptre">
          <Gem nameSpec="Skeletal Warrior" level="18" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`);
    const ch = characterFromParsed(parsed, { kind: "pob-xml" });
    expect(ch.skills[0]?.source).toBe("Item:1:Sceptre");
  });
});
