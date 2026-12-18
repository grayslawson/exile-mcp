import { afterEach, describe, expect, it, vi } from "vitest";
import { parsePobBuild } from "./parser.js";
import {
  POE2_REMOVED_SUPPORTS_1_0,
  POE2_SUPPORT_CATALOG,
  rankSupportGems,
  rankSupportGemsWithEngine,
} from "./supports.js";
import * as engine from "./engine.js";

vi.mock("./engine.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./engine.js")>();
  return {
    ...actual,
    runOp: vi.fn(),
  };
});

const RANGER_XML = `<PathOfBuilding2>
  <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
  <Skills>
    <Skill enabled="true">
      <Gem nameSpec="Ice Shot" level="20" enabled="true"/>
      <Gem nameSpec="Ballistics" skillId="SupportProjectileAccelerationThree" level="20" enabled="true"/>
    </Skill>
  </Skills>
</PathOfBuilding2>`;

describe("PoE2 1.0 removed support filtering (Ballistics / Projectile Acceleration III)", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("lists Ballistics next to Projectile Acceleration III in POE2_REMOVED_SUPPORTS_1_0 and omits it from the catalog", () => {
    const projIdx = POE2_REMOVED_SUPPORTS_1_0.indexOf("Projectile Acceleration III");
    const ballisticsIdx = POE2_REMOVED_SUPPORTS_1_0.indexOf("Ballistics");
    expect(projIdx).toBeGreaterThanOrEqual(0);
    expect(ballisticsIdx).toBe(projIdx + 1);
    expect(POE2_SUPPORT_CATALOG.some((c) => c.name === "Ballistics")).toBe(false);

    const heuristic = rankSupportGems(parsePobBuild(RANGER_XML), { top: 50 });
    expect(heuristic.removed_supports_detected).toContain("Ballistics");
    expect(heuristic.recommendations.some((r) => r.name === "Ballistics")).toBe(false);
  });

  it("skips Ballistics and other POE2_REMOVED_SUPPORTS_1_0 gems in the PoB2/Lua support sweep without blocking legal family tiers", async () => {
    vi.mocked(engine.runOp).mockResolvedValueOnce({
      base: { dps: 100_000, ehp: 30_000 },
      skill: "Ice Shot",
      skill_tags: "Attack, Projectile, Cold, Bow",
      current: [{ name: "Fork", dps_without: 90_000 }],
      candidates: [
        {
          name: "Ballistics",
          stats: { dps: 125_000, ehp: 30_000 },
          lineage: false,
          description: "Projectiles deal more damage with travel speed",
          tags: "Projectile",
        },
        {
          name: "Volatility Support",
          stats: { dps: 122_000, ehp: 30_000 },
          lineage: false,
          description: "More chaos damage",
          tags: "Attack",
        },
        {
          name: "Rapid Attacks III",
          stats: { dps: 120_000, ehp: 30_000 },
          lineage: false,
          description: "More attack speed",
          tags: "Attack",
        },
        {
          name: "Rapid Attacks II",
          stats: { dps: 115_000, ehp: 30_000 },
          lineage: false,
          description: "25% more Attack Speed",
          tags: "Attack",
        },
        {
          name: "Concentrated Area",
          stats: { dps: 112_000, ehp: 30_000 },
          lineage: false,
          description: "30% more Area Damage",
          tags: "AoE",
        },
      ],
    });

    const sweep = await rankSupportGemsWithEngine(RANGER_XML, { skill_name: "Ice Shot", top: 10 });
    expect(sweep.calculation).toBe("pob_engine");
    const recNames = sweep.recommendations.map((r) => r.name);
    expect(recNames).not.toContain("Ballistics");
    expect(recNames).not.toContain("Volatility Support");
    expect(recNames).not.toContain("Rapid Attacks III");
    expect(recNames).toEqual(["Rapid Attacks II", "Concentrated Area"]);

    expect(sweep.excluded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Ballistics", reason: "Removed from PoE2 1.0" }),
        expect.objectContaining({ name: "Volatility Support", reason: "Removed from PoE2 1.0" }),
        expect.objectContaining({ name: "Rapid Attacks III", reason: "Removed from PoE2 1.0" }),
      ]),
    );
  });
});
