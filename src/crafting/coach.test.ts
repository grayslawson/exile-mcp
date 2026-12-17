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
    expect(r.recommended!.action).toContain("Greater Essence of Insulation");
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
  });
});
