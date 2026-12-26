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

describe("rankSupportGemsWithEngine engine-required warning and setup_hint", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("omits engine-required warning and setup_hint when calculation === 'pob_engine' succeeds", async () => {
    vi.mocked(engine.runOp).mockResolvedValueOnce({
      base: { dps: 100_000, ehp: 30_000 },
      skill: "Ice Shot",
      skill_tags: "Attack, Projectile, Cold, Bow",
      current: [{ name: "Fork", dps_without: 90_000 }],
      candidates: [
        {
          name: "Bloodlust",
          stats: { dps: 105_900, ehp: 30_000 },
          lineage: false,
          description: "More melee physical damage against Bleeding enemies",
          tags: "Attack, Physical",
        },
      ],
    });

    const sweep = await rankSupportGemsWithEngine(RANGER_XML, { skill_name: "Ice Shot", top: 10 });
    expect(sweep.calculation).toBe("pob_engine");
    expect(sweep.setup_hint).toBeUndefined();
    expect(sweep.warnings).toBeUndefined();
    expect(sweep.recommendations[0]).toMatchObject({ name: "Bloodlust", dps_delta_pct: 5.9 });
  });

  it("preserves non-engine build warnings when calculation === 'pob_engine' succeeds", async () => {
    const hoiXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Herald of Ice" level="20" enabled="true"/>
        </Skill>
        <Skill enabled="true">
          <Gem nameSpec="Herald of Thunder" level="20" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;

    vi.mocked(engine.runOp).mockResolvedValueOnce({
      base: { dps: 50_000, ehp: 30_000 },
      skill: "Herald of Ice",
      skill_tags: "Attack, AoE, Cold, Herald",
      current: [],
      candidates: [],
    });

    const sweep = await rankSupportGemsWithEngine(hoiXml, { skill_name: "Herald of Ice", top: 10 });
    expect(sweep.calculation).toBe("pob_engine");
    expect(sweep.setup_hint).toBeUndefined();
    expect(sweep.warnings?.some((w) => w.includes("Herald of Thunder"))).toBe(true);
    expect(sweep.warnings?.some((w) => w.includes("PoB2 engine required"))).toBe(false);
  });

  it("emits engine-required warning and setup_hint when engine is unavailable", async () => {
    vi.mocked(engine.runOp).mockRejectedValueOnce(new Error("PoB2 engine not installed"));

    const sweep = await rankSupportGemsWithEngine(RANGER_XML, { skill_name: "Ice Shot", top: 10 });
    expect(sweep.calculation).toBe("pob_engine_required");
    expect(sweep.setup_hint).toBeTruthy();
    expect(sweep.warnings?.some((w) => w.includes("PoB2 engine required for simulated support DPS/EHP deltas"))).toBe(true);
    expect(sweep.warnings?.some((w) => w.includes("PoB2 engine not installed"))).toBe(true);
  });

  it("ignores Lineage Supports inside disabled skill groups and enforces the 1-copy Lineage cap in engine sweeps", async () => {
    const disabledLineageXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Lightning Arrow" level="20" enabled="true"/>
        </Skill>
        <Skill enabled="false">
          <Gem nameSpec="Barrage" level="20" enabled="true"/>
          <Gem nameSpec="Rakiata's Flow" skillId="SupportRakiatasFlow" level="20" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;
    const heuristicDisabled = rankSupportGems(parsePobBuild(disabledLineageXml), { top: 40 });
    expect(heuristicDisabled.recommendations.find((r) => r.name === "Rakiata's Flow")?.legal).toBe(true);

    const enabledLineageXml = disabledLineageXml.replace('<Skill enabled="false">', '<Skill enabled="true">');
    vi.mocked(engine.runOp).mockResolvedValueOnce({
      base: { dps: 100_000, ehp: 30_000 },
      skill: "Lightning Arrow",
      skill_tags: "Attack, Projectile, Lightning, Bow",
      current: [],
      candidates: [
        {
          name: "Rakiata's Flow",
          stats: { dps: 130_000, ehp: 30_000 },
          lineage: true,
          description: "Inverts target elemental resistances",
          tags: "Attack, Elemental",
        },
        {
          name: "Concentrated Area",
          stats: { dps: 115_000, ehp: 30_000 },
          lineage: false,
          description: "30% more Area Damage",
          tags: "AoE",
        },
      ],
    });
    const engineSweep = await rankSupportGemsWithEngine(enabledLineageXml, { skill_name: "Lightning Arrow", top: 10 });
    expect(engineSweep.recommendations.map((r) => r.name)).toEqual(["Concentrated Area"]);
    expect(engineSweep.excluded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "Rakiata's Flow",
          reason: expect.stringContaining("Lineage Support limit"),
        }),
      ]),
    );
  });
});
