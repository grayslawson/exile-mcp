import { describe, expect, it } from "vitest";
import { POE2_RELIC_MODS, POE2_TABLET_MODS } from "./poe2re-tables.js";

describe("poe2.re generated mod tables", () => {
  it("tablet mods: non-empty, unique text + token, no empty rows", () => {
    expect(POE2_TABLET_MODS.length).toBeGreaterThan(50);
    const texts = new Set<string>();
    const tokens = new Set<string>();
    for (const mod of POE2_TABLET_MODS) {
      expect(typeof mod.text).toBe("string");
      expect(mod.text.trim().length).toBeGreaterThan(0);
      expect(typeof mod.token).toBe("string");
      expect(mod.token.length).toBeGreaterThan(0);
      expect(texts.has(mod.text), `duplicate tablet mod text: ${mod.text}`).toBe(false);
      expect(tokens.has(mod.token), `duplicate tablet mod token: ${mod.token}`).toBe(false);
      texts.add(mod.text);
      tokens.add(mod.token);
    }
  });

  it("relic mods: non-empty, unique text, affix is PREFIX or SUFFIX", () => {
    expect(POE2_RELIC_MODS.length).toBeGreaterThan(20);
    const texts = new Set<string>();
    for (const mod of POE2_RELIC_MODS) {
      expect(mod.text.trim().length).toBeGreaterThan(0);
      expect(mod.token.length).toBeGreaterThan(0);
      expect(["PREFIX", "SUFFIX"]).toContain(mod.affix);
      expect(texts.has(mod.text), `duplicate relic mod text: ${mod.text}`).toBe(false);
      texts.add(mod.text);
    }
    // Both affix buckets must be populated or the prefix/suffix split is broken.
    expect(POE2_RELIC_MODS.some((m) => m.affix === "PREFIX")).toBe(true);
    expect(POE2_RELIC_MODS.some((m) => m.affix === "SUFFIX")).toBe(true);
  });
});
