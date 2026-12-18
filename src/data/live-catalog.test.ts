import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { auditPobBuild } from "../pob/audit.js";
import { parsePobBuild } from "../pob/parser.js";
import { DEFAULT_POE2_SPIRIT_SKILLS } from "../pob/spirit.js";
// @ts-expect-error ESM script without .d.ts
import {
  REMOVED_OR_LEGACY_ITEMS,
  VERIFIED_NON_EXCHANGE_1_0,
  runCatalogAudit,
} from "../../scripts/audit-live-catalog.mjs";

describe("live PoE 2 1.0 catalog guardrail", () => {
  it("matches every hardcoded essence, rune/socketable, support gem, spirit gem, profit-craft base, crafting omen/orb/flux/alloy, and poe2scout slug against the live 1.0 catalog", () => {
    const snapshot = JSON.parse(readFileSync(join(process.cwd(), "data", "live-catalog-1.0.json"), "utf8"));
    const errors = runCatalogAudit(snapshot);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  it("rejects synthetic unknown or removed omens via strict allowlist while passing live omens", () => {
    const snapshot = JSON.parse(readFileSync(join(process.cwd(), "data", "live-catalog-1.0.json"), "utf8"));

    const fakeErrors = runCatalogAudit(snapshot, {
      extraSourceFiles: [
        {
          rel: "src/crafting/synthetic-test.ts",
          text: 'export const BAD_OMEN = "Omen of Fake Legacy";\n',
        },
      ],
    });
    expect(fakeErrors.some((e: string) => e.includes("Omen of Fake Legacy"))).toBe(true);

    const corruptionErrors = runCatalogAudit(snapshot, {
      extraSourceFiles: [
        {
          rel: "src/crafting/synthetic-test.ts",
          text: 'export const BAD_CORRUPTION_OMEN = "Omen of Corruption + Vaal Orb";\n',
        },
      ],
    });
    expect(corruptionErrors.some((e: string) => e.includes("Omen of Corruption"))).toBe(true);

    const liveErrors = runCatalogAudit(snapshot, {
      extraSourceFiles: [
        {
          rel: "src/crafting/synthetic-test.ts",
          text: 'export const GOOD_OMEN = "Omen of Whittling";\n',
        },
      ],
    });
    expect(liveErrors).toEqual([]);

    for (const [name, meta] of Object.entries(VERIFIED_NON_EXCHANGE_1_0 as Record<string, { patch: string; reason: string; sourceUrl: string }>)) {
      expect(meta.patch, name).toBeTruthy();
      expect(meta.reason, name).toBeTruthy();
      expect(meta.sourceUrl, name).toMatch(/^https:\/\/www\.pathofexile\.com\//);
      expect(REMOVED_OR_LEGACY_ITEMS.map((x: string) => x.toLowerCase())).not.toContain(name.toLowerCase());
    }
  });

  it("classifies reworked Grim Feast as minion-only (no longer an ES aura)", () => {
    const gf = DEFAULT_POE2_SPIRIT_SKILLS.find((g) => g.name === "Grim Feast");
    expect(gf).toBeDefined();
    expect(gf?.category).toBe("minion");
    expect(gf?.archetypes).toEqual(["minion"]);
  });

  it("flags legacy Vision Rune but does not flag live Perfect Vision Rune", () => {
    const xml = readFileSync(join(process.cwd(), "src", "eval", "fixtures", "pobs", "deadeye-ice-shot-lvl92.xml"), "utf8");
    const parsedPerfect = parsePobBuild(xml);
    parsedPerfect.items[0]!.runes = ["Perfect Vision Rune"];
    expect(auditPobBuild(parsedPerfect).migration_notes?.some((n) => n.flag === "removed_vision_rune_1_0") ?? false).toBe(false);

    const parsedLegacy = parsePobBuild(xml);
    parsedLegacy.items[0]!.runes = ["Vision Rune"];
    expect(auditPobBuild(parsedLegacy).migration_notes?.some((n) => n.flag === "removed_vision_rune_1_0")).toBe(true);
  });
});
