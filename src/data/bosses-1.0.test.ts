import { describe, expect, it } from "vitest";
import { POE2_BOSSES_1_0 } from "./bosses-1.0.js";

describe("POE2_BOSSES_1_0 smoke", () => {
  it("non-empty with unique ids and valid MechanicEntry shape", () => {
    expect(POE2_BOSSES_1_0.length).toBeGreaterThan(0);
    const ids = new Set<string>();
    for (const boss of POE2_BOSSES_1_0) {
      expect(boss.id.trim().length).toBeGreaterThan(0);
      expect(ids.has(boss.id), `duplicate boss id: ${boss.id}`).toBe(false);
      ids.add(boss.id);
      expect(boss.topic.trim().length).toBeGreaterThan(0);
      expect(boss.category).toBe("bosses");
      expect(boss.patch).toBe("1.0.0");
      expect(boss.summary.trim().length).toBeGreaterThan(20);
      expect(boss.rules.length).toBeGreaterThan(0);
      expect(boss.poe1Traps.length).toBeGreaterThan(0);
      expect(boss.keywords.length).toBeGreaterThan(0);
      expect(boss.sources?.length ?? 0).toBeGreaterThan(0);
    }
  });

  it("includes the Arbiter of Divinity and aliases stay lowercase-normalised", () => {
    const arbiter = POE2_BOSSES_1_0.find((b) => b.id === "arbiter-of-divinity-origin-tower");
    expect(arbiter).toBeDefined();
    expect(arbiter?.aliases).toContain("arbiter");
    for (const boss of POE2_BOSSES_1_0) {
      for (const alias of boss.aliases ?? []) {
        expect(alias).toBe(alias.toLowerCase());
      }
    }
  });

  it("does not claim non-quest Origin Core auto-completes the Precursor Fortress in 1.0.0", () => {
    const arbiter = POE2_BOSSES_1_0.find((b) => b.id === "arbiter-of-divinity-origin-tower")!;
    const rulesText = arbiter.rules.join(" ");
    expect(rulesText).not.toMatch(/reportedly completes the whole Precursor Fortress/i);
    expect(rulesText).toMatch(/removed/i);
    expect(rulesText).toMatch(/Precursor Fortress/i);
  });
});
