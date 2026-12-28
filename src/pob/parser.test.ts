import { describe, expect, it } from "vitest";
import { parsePobBuild } from "./parser.js";

describe("parsePobBuild XML hygiene", () => {
  it("ignores decoy <Item> and <PlayerStat> inside <Notes> and XML comments", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="80" className="Witch" ascendClassName="Infernalist">
    <PlayerStat stat="Life" value="2500"/>
    <!-- <PlayerStat stat="Spirit" value="888"/> -->
  </Build>
  <Notes>
    Decoy tags inside notes:
    <PlayerStat stat="Spirit" value="999"/>
    <Item id="1">
Rarity: UNIQUE
Fake Decoy Helm
Gold Circlet
Implicits: 0
    </Item>
  </Notes>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Real Endgame Helm
Kamasan Tiara
Implicits: 0
+100 to maximum Energy Shield
    </Item>
    <ItemSet id="1">
      <Slot name="Helmet" itemId="1"/>
    </ItemSet>
  </Items>
</PathOfBuilding2>`;

    const build = parsePobBuild(xml);
    expect(build.stats.Life).toBe(2500);
    expect(build.stats.Spirit).toBeUndefined();

    const helmet = build.items.find((i) => i.slot === "Helmet");
    expect(helmet).toBeDefined();
    expect(helmet?.name).toBe("Real Endgame Helm");
    expect(helmet?.base).toBe("Kamasan Tiara");
  });

  it("handles self-closing <Notes/> without swallowing following <Items>", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="80" className="Witch" ascendClassName="Infernalist">
    <PlayerStat stat="Life" value="2000"/>
  </Build>
  <Notes/>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Real Helm
Kamasan Tiara
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Helmet" itemId="1"/>
    </ItemSet>
  </Items>
  <Notes>
    <PlayerStat stat="Spirit" value="999"/>
  </Notes>
</PathOfBuilding2>`;

    const build = parsePobBuild(xml);
    expect(build.stats.Spirit).toBeUndefined();
    expect(build.items.find((i) => i.slot === "Helmet")?.name).toBe("Real Helm");
  });
});
