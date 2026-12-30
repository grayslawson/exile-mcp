import { afterEach, describe, expect, it, vi } from "vitest";
import { parsePobBuild } from "./parser.js";
import {
  OFFLINE_HEURISTIC_CAVEAT,
  POE2_REMOVED_SUPPORTS_1_0,
  POE2_SUPPORT_CATALOG,
  rankSupportGems,
  rankSupportGemsWithEngine,
  type SupportEngineRunner,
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

  it("propagates not_calculated and nothing_calculated flags and never calls uncalculated supports safe to drop", async () => {
    vi.mocked(engine.runOp).mockResolvedValueOnce({
      base: { dps: 100_000, ehp: 30_000 },
      skill: "Ice Shot",
      skill_tags: "Attack, Projectile, Cold, Bow",
      current: [
        {
          name: "Mystery Utility",
          dps_without: 100_000,
          not_calculated: ["Grants mystery aura"],
          nothing_calculated: true,
        },
        {
          name: "Partial Support",
          dps_without: 88_000,
          not_calculated: ["Triggers an uncalculated shockwave"],
        },
      ],
      candidates: [
        {
          name: "Concentrated Area",
          replaces: "Partial Support",
          stats: { dps: 115_000, ehp: 30_000 },
          lineage: false,
          description: "30% more Area Damage",
          tags: "AoE",
          not_calculated: ["Some extra line"],
        },
      ],
    });

    const sweep = await rankSupportGemsWithEngine(RANGER_XML, { skill_name: "Ice Shot", top: 10 });
    const curMystery = sweep.current_supports?.find((s) => s.name === "Mystery Utility");
    const curPartial = sweep.current_supports?.find((s) => s.name === "Partial Support");
    expect(curMystery?.nothing_calculated).toBe(true);
    expect(curMystery?.not_calculated).toEqual(["Grants mystery aura"]);
    expect(curPartial?.not_calculated).toEqual(["Triggers an uncalculated shockwave"]);
    expect(curPartial?.nothing_calculated).toBeUndefined();
    expect(sweep.recommendations[0]?.not_calculated).toEqual(["Some extra line"]);
    expect(
      sweep.mechanics_notes?.some((n) => n.includes("Mystery Utility") && /do NOT treat it as 0% DPS or safe to drop/i.test(n)),
    ).toBe(true);
    expect(
      sweep.mechanics_notes?.some((n) => n.includes("Partial Support") && /understates/i.test(n)),
    ).toBe(true);
    expect(
      sweep.mechanics_notes?.some((n) => n.includes("utility, or a condition not ticked")),
    ).toBe(false);
  });

  it("propagates condition_off, dps_percent_if_met, utility, swaps, after_all_swaps, and only_under_a_condition", async () => {
    vi.mocked(engine.runOp).mockResolvedValueOnce({
      base: { dps: 100_000, ehp: 30_000 },
      skill: "Ice Shot",
      skill_tags: "Attack, Projectile, Cold, Bow",
      current: [
        {
          name: "Bloodlust",
          dps_without: 100_000,
          condition_off: ["Is the enemy Bleeding"],
          dps_percent_if_met: 24.5,
        },
        {
          name: "Blind",
          dps_without: 99_800,
          utility: true,
        },
        {
          name: "Fork",
          dps_without: 90_000,
        },
      ],
      candidates: [
        {
          name: "Concentrated Area",
          replaces: "Fork",
          stats: { dps: 112_000, ehp: 30_000 },
          lineage: false,
          description: "30% more Area Damage",
          tags: "AoE",
        },
      ],
      swaps: [
        {
          from: "Fork",
          to: "Concentrated Area",
          dps_before: 100_000,
          dps_after: 112_000,
          dps_delta_pct: 12.0,
          ehp_delta_pct: 0,
        },
        {
          from: "Fork",
          to: "Ballistics",
          dps_before: 100_000,
          dps_after: 120_000,
          dps_delta_pct: 20.0,
        },
      ],
      after_all_swaps: { dps: 118_000, ehp: 31_500 },
      only_under_a_condition: [
        {
          name: "Ice Bite II",
          replaces: "Fork",
          dps_delta_pct: 21.3,
          conditions: ["Is the enemy Frozen"],
        },
        {
          name: "Ballistics",
          replaces: "Fork",
          dps_delta_pct: 25.0,
        },
      ],
    });

    const sweep = await rankSupportGemsWithEngine(RANGER_XML, { skill_name: "Ice Shot", top: 10, variants: true });
    expect(engine.runOp).toHaveBeenCalledWith(
      "supports",
      expect.any(String),
      expect.objectContaining({ variants: true }),
      expect.anything(),
    );

    const curBloodlust = sweep.current_supports?.find((s) => s.name === "Bloodlust");
    const curBlind = sweep.current_supports?.find((s) => s.name === "Blind");
    expect(curBloodlust?.condition_off).toEqual(["Is the enemy Bleeding"]);
    expect(curBloodlust?.dps_percent_if_met).toBe(24.5);
    expect(curBlind?.utility).toBe(true);

    // Blind warning replaced with exact unticked condition name and utility note
    expect(
      sweep.mechanics_notes?.some(
        (n) => n.includes("Bloodlust") && n.includes("Is the enemy Bleeding") && n.includes("+24.5%"),
      ),
    ).toBe(true);
    expect(sweep.mechanics_notes?.some((n) => n.includes("Blind") && /utility/i.test(n))).toBe(true);
    expect(sweep.mechanics_notes?.some((n) => n.includes("utility, or a condition not ticked"))).toBe(false);

    // Removed supports filtered out of swaps and only_under_a_condition
    expect(sweep.swaps).toEqual([
      {
        from: "Fork",
        to: "Concentrated Area",
        dps_before: 100_000,
        dps_after: 112_000,
        dps_delta_pct: 12.0,
        ehp_delta_pct: 0,
      },
    ]);
    expect(sweep.after_all_swaps).toEqual({
      dps: 112_000,
      ehp: 30_000,
      dps_delta_pct: 12,
      ehp_delta_pct: 0,
    });
    expect(sweep.only_under_a_condition).toEqual([
      {
        name: "Ice Bite II",
        replaces: "Fork",
        dps_delta_pct: 21.3,
        conditions: ["Is the enemy Frozen"],
      },
    ]);
  });

  it("filters out Inexorable Critical (base, Support suffix, I, and II) as removed PoE2 1.0 supports", async () => {
    expect(POE2_REMOVED_SUPPORTS_1_0).toContain("Inexorable Critical");
    expect(POE2_REMOVED_SUPPORTS_1_0).toContain("Inexorable Critical I");
    expect(POE2_REMOVED_SUPPORTS_1_0).toContain("Inexorable Critical II");
    expect(POE2_SUPPORT_CATALOG.some((c) => /inexorable critical/i.test(c.name))).toBe(false);

    const inexXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Engage" level="20" enabled="true"/>
          <Gem nameSpec="Inexorable Critical" gemId="SupportInexorableCritical" level="20" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;
    const offline = rankSupportGems(parsePobBuild(inexXml), { top: 50 });
    expect(offline.removed_supports_detected).toContain("Inexorable Critical");
    expect(offline.recommendations.some((r) => /inexorable critical/i.test(r.name))).toBe(false);

    vi.mocked(engine.runOp).mockResolvedValueOnce({
      base: { dps: 100_000, ehp: 30_000 },
      skill: "Engage",
      skill_tags: "Attack, Melee",
      current: [{ name: "Fork", dps_without: 90_000 }],
      candidates: [
        {
          name: "Inexorable Critical",
          stats: { dps: 130_000, ehp: 30_000 },
          lineage: false,
          description: "Critical hit chance scaling",
          tags: "Critical",
        },
        {
          name: "Inexorable Critical I",
          stats: { dps: 128_000, ehp: 30_000 },
          lineage: false,
          description: "Critical hit chance scaling",
          tags: "Critical",
        },
        {
          name: "Inexorable Critical II Support",
          stats: { dps: 126_000, ehp: 30_000 },
          lineage: false,
          description: "Critical hit chance scaling",
          tags: "Critical",
        },
        {
          name: "Supercritical",
          stats: { dps: 115_000, ehp: 30_000 },
          lineage: false,
          description: "+75% increased Critical Damage Bonus",
          tags: "Critical",
        },
      ],
      swaps: [
        { from: "Fork", to: "Inexorable Critical", dps_delta_pct: 30.0 },
        { from: "Fork", to: "Supercritical", dps_delta_pct: 15.0 },
      ],
      only_under_a_condition: [
        { name: "Inexorable Critical", replaces: "Fork", dps_delta_pct: 30.0 },
      ],
    });

    const sweep = await rankSupportGemsWithEngine(inexXml, { skill_name: "Engage", top: 10 });
    expect(sweep.recommendations.map((r) => r.name)).toEqual(["Supercritical"]);
    expect(sweep.excluded?.filter((e) => /inexorable critical/i.test(e.name))).toHaveLength(3);
    expect(sweep.swaps?.some((s) => /inexorable critical/i.test(s.to))).toBe(false);
    expect(sweep.only_under_a_condition ?? []).toEqual([]);
  });

  it("blocks Bow-only Lineage Support Hyrri's Draw on non-Bow melee skills and allows it on Bow skills", async () => {
    const meleeXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Shock and Awe" level="20" enabled="true"/></Skill>
      </Skills>
    </PathOfBuilding2>`;
    const offlineMelee = rankSupportGems(parsePobBuild(meleeXml), { top: 50 });
    expect(offlineMelee.recommendations.some((r) => r.name === "Hyrri's Draw")).toBe(false);

    vi.mocked(engine.runOp).mockResolvedValueOnce({
      base: { dps: 100_000, ehp: 30_000 },
      skill: "Shock and Awe",
      skill_tags: "Attack, Melee, Area",
      current: [{ name: "Heft", dps_without: 85_000 }],
      candidates: [
        {
          name: "Hyrri's Draw",
          stats: { dps: 129_000, ehp: 30_000 },
          lineage: true,
          description: "Bow Attacks fire extra Projectiles at lower Attack & Projectile Speed",
          tags: "Attack, Bow",
        },
        {
          name: "Brutality II",
          stats: { dps: 118_000, ehp: 30_000 },
          lineage: false,
          description: "30% of all Damage gained as extra Physical",
          tags: "Physical, Attack",
        },
      ],
    });
    const engineMelee = await rankSupportGemsWithEngine(meleeXml, { skill_name: "Shock and Awe", top: 10 });
    expect(engineMelee.recommendations.map((r) => r.name)).toEqual(["Brutality II"]);
    expect(engineMelee.excluded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Hyrri's Draw", reason: expect.stringMatching(/Bow-only/i) }),
      ]),
    );

    vi.mocked(engine.runOp).mockResolvedValueOnce({
      base: { dps: 100_000, ehp: 30_000 },
      skill: "Ice Shot",
      skill_tags: "Attack, Projectile, Cold, Bow",
      current: [{ name: "Fork", dps_without: 90_000 }],
      candidates: [
        {
          name: "Hyrri's Draw",
          stats: { dps: 129_000, ehp: 30_000 },
          lineage: true,
          description: "Bow Attacks fire extra Projectiles at lower Attack & Projectile Speed",
          tags: "Attack, Bow",
        },
      ],
    });
    const engineBow = await rankSupportGemsWithEngine(RANGER_XML, { skill_name: "Ice Shot", top: 10 });
    expect(engineBow.recommendations.map((r) => r.name)).toContain("Hyrri's Draw");
  });

  it("uses verified PoE2 1.0.1 tags for Sin's Lament and omits the Lighting Penetration typo", () => {
    const sins = POE2_SUPPORT_CATALOG.find((s) => s.name === "Sin's Lament");
    expect(sins?.tags).toEqual(["support", "lineage", "projectile", "cold"]);
    expect(POE2_REMOVED_SUPPORTS_1_0).not.toContain("Lighting Penetration");
    expect(POE2_REMOVED_SUPPORTS_1_0).toContain("Lightning Penetration");
  });
});

describe("Real-world trust hardening: dps_source, cost deltas, Sin's Lament tags, and legality", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("removes the duplicate 'Lighting Penetration' typo while keeping 'Lightning Penetration'", () => {
    expect(POE2_REMOVED_SUPPORTS_1_0).not.toContain("Lighting Penetration");
    expect(POE2_REMOVED_SUPPORTS_1_0).toContain("Lightning Penetration");
  });

  it("removes inline provisional DPS estimate strings from POE2_SUPPORT_CATALOG notes", () => {
    const offending = POE2_SUPPORT_CATALOG.filter((c) => /provisional/i.test(c.notes));
    expect(offending).toEqual([]);
  });

  it("fixes Sin's Lament tags to ['support', 'lineage', 'projectile', 'cold'] and stops matching chaos/DoT/poison skills", () => {
    const sinsLament = POE2_SUPPORT_CATALOG.find((c) => c.name === "Sin's Lament");
    expect(sinsLament?.tags).toEqual(["support", "lineage", "projectile", "cold"]);

    const chaosDotXml = `<PathOfBuilding2>
      <Build className="Shadow" ascendClassName="Assassin" level="90" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Essence Drain" level="20" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;
    const chaosSweep = rankSupportGems(parsePobBuild(chaosDotXml), { top: 50 });
    expect(chaosSweep.recommendations.some((r) => r.name === "Sin's Lament")).toBe(false);

    // Cold Ice Shot infers both projectile and cold, so supportMisfit blocks Sin's Lament because it stops Freeze buildup.
    const iceShotSweep = rankSupportGems(parsePobBuild(RANGER_XML), { skill_name: "Ice Shot", top: 50 });
    expect(iceShotSweep.recommendations.some((r) => r.name === "Sin's Lament")).toBe(false);

    // Non-freezing projectile setup matches Sin's Lament via the projectile tag.
    const nonFreezingProjXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="90" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Lightning Arrow" level="20" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;
    const projSweep = rankSupportGems(parsePobBuild(nonFreezingProjXml), { top: 50 });
    expect(projSweep.recommendations.some((r) => r.name === "Sin's Lament" && r.legal)).toBe(true);
  });

  it("explicitly tags offline rankSupportGems results and blocked entries as unverified_heuristic and provisional", () => {
    const lineageCapXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Lightning Arrow" level="20" enabled="true"/>
        </Skill>
        <Skill enabled="true">
          <Gem nameSpec="Barrage" level="20" enabled="true"/>
          <Gem nameSpec="Sin's Lament" skillId="SupportSinsLament" level="20" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;
    const offline = rankSupportGems(parsePobBuild(lineageCapXml), { top: 50 });
    expect(offline.calculation).toBe("pob_engine_required");
    expect(offline.dps_source).toBe("unverified_heuristic");
    expect(offline.provisional).toBe(true);
    expect(offline.caveat).toBe(OFFLINE_HEURISTIC_CAVEAT);
    expect(offline.caveat).toMatch(/build XML/i);
    expect(offline.caveat).toMatch(/\[PoB calc\]/);
    expect(offline.recommendations.length).toBeGreaterThan(0);
    for (const rec of offline.recommendations) {
      expect(rec.dps_source).toBe("unverified_heuristic");
      expect(rec.provisional).toBe(true);
      expect(rec.dps_delta_pct).toBeNull();
      expect(rec.ehp_delta_pct).toBeNull();
      expect(rec.mana_cost_delta).toBeNull();
      expect(rec.life_cost_delta).toBeNull();
      expect(rec.caveat).toBe(OFFLINE_HEURISTIC_CAVEAT);
    }
    const blocked = offline.recommendations.find((r) => r.name === "Sin's Lament");
    expect(blocked?.legal).toBe(false);
    expect(blocked?.blocked_reason).toMatch(/Lineage Support limit/);
  });

  it("tags rankSupportGemsWithEngine fallback as unverified_heuristic and provisional when engine fails", async () => {
    const failingEngine: SupportEngineRunner = {
      runOp: vi.fn().mockRejectedValueOnce(new Error("LuaJIT unavailable")),
    };
    const sweep = await rankSupportGemsWithEngine(RANGER_XML, {
      skill_name: "Ice Shot",
      top: 10,
      engine: failingEngine,
    });
    expect(failingEngine.runOp).toHaveBeenCalledTimes(1);
    expect(sweep.calculation).toBe("pob_engine_required");
    expect(sweep.dps_source).toBe("unverified_heuristic");
    expect(sweep.provisional).toBe(true);
    expect(sweep.caveat).toBe(OFFLINE_HEURISTIC_CAVEAT);
    expect(sweep.recommendations.every((r) => r.dps_source === "unverified_heuristic" && r.provisional === true)).toBe(true);
    expect(sweep.recommendations.every((r) => r.dps_delta_pct === null && r.mana_cost_delta === null && r.life_cost_delta === null)).toBe(true);
  });

  it("ranks swaps via injected LuaJIT engine runner with exact dps_source, dps/ehp/mana/life deltas, and per-skill uniqueness", async () => {
    const xmlWithSocketed = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Ice Shot" level="20" enabled="true"/>
          <Gem nameSpec="Fork" skillId="SupportFork" level="20" enabled="true"/>
        </Skill>
        <Skill enabled="true">
          <Gem nameSpec="Barrage" level="20" enabled="true"/>
          <Gem nameSpec="Rakiata's Flow" skillId="SupportRakiatasFlow" level="20" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;

    const mockEngine: SupportEngineRunner = {
      runOp: vi.fn().mockResolvedValueOnce({
        base: { dps: 100_000, ehp: 25_000, mana_cost: 40, life_cost: 0 },
        skill: "Ice Shot",
        skill_tags: "Attack, Projectile, Cold, Bow",
        current: [{ name: "Fork", dps_without: 90_000 }],
        candidates: [
          {
            name: "Concentrated Area",
            replaces: "Fork",
            stats: { dps: 120_000, ehp: 27_500, mana_cost: 48, life_cost: 5 },
            lineage: false,
            description: "30% more Area Damage",
            tags: "AoE",
          },
          {
            name: "Elemental Armament II",
            replaces: "Fork",
            stats: { dps: 112_000, ehp: 25_000, ManaCost: 46, LifeCost: 0 },
            lineage: false,
            description: "25% more Elemental Damage with Attacks",
            tags: "Attack, Elemental",
          },
          {
            name: "Rapid Attacks II",
            replaces: "Fork",
            stats: { dps: 110_000, ehp: 25_000 },
            lineage: false,
            description: "25% more Attack Speed",
            tags: "Attack",
            mana_cost_delta: 2.4,
            life_cost_delta: 0,
          },
          {
            name: "Heft",
            replaces: "Fork",
            stats: { dps: 106_000, ehp: 25_000 },
            lineage: false,
            description: "30% more Maximum Physical Damage",
            tags: "Physical, Attack",
          },
          {
            name: "Fork",
            replaces: "Fork",
            stats: { dps: 130_000, ehp: 25_000 },
            lineage: false,
            description: "Projectiles Fork",
            tags: "Projectile",
          },
          {
            name: "Rakiata's Flow",
            replaces: "Fork",
            stats: { dps: 140_000, ehp: 25_000 },
            lineage: true,
            description: "Inverts target elemental resistances",
            tags: "Elemental, Attack",
          },
        ],
      }),
    };

    const sweep = await rankSupportGemsWithEngine(xmlWithSocketed, {
      skill_name: "Ice Shot",
      top: 10,
      engine: mockEngine,
    });

    expect(mockEngine.runOp).toHaveBeenCalledWith(
      "supports",
      xmlWithSocketed,
      expect.objectContaining({ skill: "Ice Shot", gems: ["Ice Shot", "Fork"] }),
      expect.anything(),
    );
    expect(sweep.calculation).toBe("pob_engine");
    expect(sweep.dps_source).toBe("pob_luajit");
    expect(sweep.provisional).toBe(false);
    expect(sweep.caveat).toBeUndefined();
    expect(sweep.warnings).toBeUndefined();

    expect(sweep.recommendations.map((r) => r.name)).toEqual([
      "Concentrated Area",
      "Elemental Armament II",
      "Rapid Attacks II",
      "Heft",
    ]);

    expect(sweep.recommendations[0]).toMatchObject({
      name: "Concentrated Area",
      dps_source: "pob_luajit",
      provisional: false,
      dps_delta_pct: 20,
      ehp_delta_pct: 10,
      mana_cost_delta: 8,
      life_cost_delta: 5,
    });
    expect(sweep.recommendations[1]).toMatchObject({
      name: "Elemental Armament II",
      dps_source: "pob_luajit",
      mana_cost_delta: 6,
      life_cost_delta: 0,
    });
    expect(sweep.recommendations[2]).toMatchObject({
      name: "Rapid Attacks II",
      dps_source: "pob_luajit",
      mana_cost_delta: 2.4,
      life_cost_delta: 0,
    });
    expect(sweep.recommendations[3]).toMatchObject({
      name: "Heft",
      dps_source: "pob_luajit",
      mana_cost_delta: null,
      life_cost_delta: null,
    });

    expect(sweep.excluded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "Fork",
          reason: expect.stringContaining("Already socketed in Ice Shot"),
        }),
        expect.objectContaining({
          name: "Rakiata's Flow",
          reason: expect.stringContaining("Lineage Support limit"),
        }),
      ]),
    );
  });
});
