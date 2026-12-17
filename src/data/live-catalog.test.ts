import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { auditPobBuild } from "../pob/audit.js";
import { parsePobBuild } from "../pob/parser.js";
import { DEFAULT_POE2_SPIRIT_SKILLS } from "../pob/spirit.js";
// @ts-expect-error ESM script without .d.ts
import { runCatalogAudit } from "../../scripts/audit-live-catalog.mjs";

describe("live PoE 2 1.0 catalog guardrail", () => {
  it("matches every hardcoded essence, rune/socketable, support gem, spirit gem, profit-craft base, and poe2scout slug against the live 1.0 catalog", () => {
    const snapshot = JSON.parse(readFileSync(join(process.cwd(), "data", "live-catalog-1.0.json"), "utf8"));
    const errors = runCatalogAudit(snapshot);
    expect(errors, errors.join("\n")).toEqual([]);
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
