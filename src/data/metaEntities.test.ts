import { describe, expect, it } from "vitest";
import { resolveTreePack } from "../pob/tree.js";
import {
  countEntityPatternHits,
  matchEntitySpecs,
  POE2_ASCENDANCY_ID_MAP,
  POE2_ASCENDANCY_NAMES,
  POE2_ASCENDANCY_SPECS,
  POE2_CLASSES_AND_ASCENDANCIES,
  POE2_SKILL_NAMES,
  POE2_SKILL_SPECS,
} from "./metaEntities.js";

describe("canonical metaEntities registry", () => {
  it("derives classes, ascendancies, and GGG IDs directly from tree-1.0.json.gz without stale entries", () => {
    const { raw } = resolveTreePack();
    const expectedClasses = Object.keys(raw.classes).sort();
    expect(Object.keys(POE2_CLASSES_AND_ASCENDANCIES).sort()).toEqual(expectedClasses);

    const allAscs = Object.values(POE2_CLASSES_AND_ASCENDANCIES).flat();
    expect(allAscs).not.toContain("Gladiator");
    expect(allAscs).not.toContain("Saboteur");
    expect(allAscs).not.toContain("Witch Hunter");
    expect(allAscs).toContain("Witchhunter");
    expect(allAscs).toContain("Master at Arms");
    expect(allAscs).toContain("Knight");
    expect(allAscs).toContain("Spirit Walker");
    expect(allAscs).toContain("Abyssal Lich");

    // Every class slot ID matches tree.classes order cleanly
    for (const [cls, info] of Object.entries(raw.classes)) {
      info.ascendancies.forEach((asc, idx) => {
        expect(POE2_ASCENDANCY_ID_MAP[`${cls}${idx + 1}`]).toEqual({
          className: cls,
          ascendancy: asc,
        });
      });
    }
    expect(POE2_ASCENDANCY_ID_MAP["Shadow3"]).toBeUndefined();
    expect(POE2_ASCENDANCY_ID_MAP["Knight1"]).toBeUndefined();
    expect(POE2_ASCENDANCY_ID_MAP["Duelist1"]).toEqual({ className: "Duelist", ascendancy: "Master at Arms" });
    expect(POE2_ASCENDANCY_ID_MAP["Duelist2"]).toEqual({ className: "Duelist", ascendancy: "Knight" });
  });

  it("includes every canonical ascendancy in POE2_ASCENDANCY_SPECS and matches variants cleanly", () => {
    for (const ascList of Object.values(POE2_CLASSES_AND_ASCENDANCIES)) {
      for (const asc of ascList) {
        expect(POE2_ASCENDANCY_NAMES, asc).toContain(asc);
      }
    }
    expect(POE2_ASCENDANCY_NAMES).toContain("Duelist");
    expect(POE2_ASCENDANCY_NAMES).toContain("Shadow");
    expect(new Set(POE2_ASCENDANCY_NAMES).size).toBe(POE2_ASCENDANCY_NAMES.length);
    expect(new Set(POE2_SKILL_NAMES).size).toBe(POE2_SKILL_NAMES.length);

    expect(matchEntitySpecs("Master-at-Arms Eviscerate vs Witch Hunter", POE2_ASCENDANCY_SPECS)).toEqual(
      expect.arrayContaining(["Master at Arms", "Witchhunter"]),
    );
    expect(matchEntitySpecs("Null Trap Spirit Walker Abyssal Lich", POE2_ASCENDANCY_SPECS)).toEqual(
      expect.arrayContaining(["Spirit Walker", "Abyssal Lich"]),
    );
    expect(matchEntitySpecs("Null Trap and Electrocution Trap with Eviscerate", POE2_SKILL_SPECS)).toEqual(
      expect.arrayContaining(["Null Trap", "Electrocution Trap", "Eviscerate"]),
    );
    // Repeated calls must not leak stateful regex lastIndex
    const re = [/\beviscerate\b/gi];
    expect(countEntityPatternHits(re, "Eviscerate Eviscerate")).toBe(2);
    expect(countEntityPatternHits(re, "Eviscerate Eviscerate")).toBe(2);
  });
});
