import { describe, expect, it } from "vitest";
import { runCraftCoach } from "./coach.js";

const SANDALS = `Item Class: Boots
Rarity: Magic
Sekhema Sandals
--------
Item Level: 82
--------
35% increased Movement Speed
+42% to Cold Resistance`;

describe("runCraftCoach", () => {
  it("recommends a validated essence on a Magic Sekhema Sandals and carries odds ranges", () => {
    const r = runCraftCoach({
      itemText: SANDALS,
      targets: ["% increased Energy Shield", "Fire Resistance"],
      exPerDiv: 200,
    });
    expect(r.recommended).not.toBeNull();
    expect(r.recommended!.action).toMatch(/Blazing Flux|Greater Essence of Insulation/i);
    expect(r.recommended!.validation.status).toBe("ok");
    expect(r.odds).not.toBeNull();
    const o = r.odds!.greater ?? r.odds!.perfect;
    expect(o?.hitProbabilityRange).toBeDefined();
    for (const s of [r.recommended!, ...r.alternatives]) {
      expect(s.action).not.toMatch(/Coronation/i);
      expect(s.validation.status).not.toBe("blocked" as never);
    }
    expect(r.polarity).toBe("Sinistral = prefix, Dextral = suffix");
    const text = JSON.stringify(r);
    expect(text).toContain("Community-estimated mod weights");
    expect(text).not.toMatch(/the Divine|against the Divine/i);
    expect(r.caveats.join(" ")).toContain("Divine Orbs only reroll numeric values WITHIN");
  });

  it("defaults ex/div to the shared 266 fallback and labels the source", () => {
    const r = runCraftCoach({ itemText: SANDALS, targets: ["% increased Energy Shield", "Fire Resistance"] });
    expect(r.ex_per_div).toBe(266);
    expect(r.ex_per_div_source).toBe("fallback");
    const c = r.recommended!;
    if (c.cost_ex !== null) expect(c.cost_div).toBeCloseTo(c.cost_ex / 266, 2);
    const explicit = runCraftCoach({
      itemText: SANDALS,
      targets: ["% increased Energy Shield", "Fire Resistance"],
      exPerDiv: 300,
    });
    expect(explicit.ex_per_div).toBe(300);
    expect(explicit.ex_per_div_source).toBe("caller");
  });

  it("rc-01: warns that Orb of Annulment can hit and remove a Bloodvial/Forgemark modifier itself", () => {
    const sword = `Item Class: One Hand Swords
Rarity: Magic
Cruel Rune Sword of Bloodforging
--------
Item Level: 82
--------
120% increased Physical Damage
Bloodvial of Komaki (forgemarked suffix)`;
    const r = runCraftCoach({ itemText: sword, targets: ["T1 % phys", "T1 flat phys"] });
    const warning = r.notes.find((n) => /NOT immune to Orb of Annulment/i.test(n));
    expect(warning).toBeDefined();
    expect(warning).toMatch(/Bloodvial\/Forgemark modifier itself/i);
    expect(JSON.stringify(r)).toMatch(/(annul[\s\S]{0,140}(forgemark|bloodvial|remove|not immune)|((forgemark|bloodvial)[\s\S]{0,140}annul))/i);
    expect(JSON.stringify(r)).not.toMatch(/the Divine|against the Divine/i);
  });

  it("warns about fractured immutability when coaching an item with a fractured Forgemark/Bloodmark", () => {
    const bow = `Item Class: Bows
Rarity: Rare
Blood Fang
Warmonger Bow
--------
Item Level: 82
--------
160% increased Physical Damage
Unrevealed Bloodmark (fractured)
+30% to Cold Resistance`;
    const r = runCraftCoach({ itemText: bow, targets: ["T1 flat phys"] });
    expect(r.notes.some((n) => /fractured immutability/i.test(n) && /Bloodmark/i.test(n))).toBe(true);
    expect(r.notes.some((n) => /NOT immune to Orb of Annulment/i.test(n))).toBe(false);
  });
});
