import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { auditPobBuildWithEngine } from "../pob/audit.js";
import { resolveEngine } from "../pob/engine.js";
import { assessBossReadiness, assessBossReadinessWithPob, ENRICHED_BOSS_STATS } from "./readiness.js";

// Real build that killed the Arbiter of Divinity in ~5s without taking damage.
const ICE_SHOT_DEADEYE = {
  level: 88,
  sheet_dps: 148000,
  life: 1521,
  energy_shield: 1075,
  ehp: 14900,
  evade_chance: 61,
  deflect_chance: 53,
  max_hit: { physical: 2686, fire: 7016, cold: 9271, lightning: 8374, chaos: 2573 },
  resists: { fire: 66, cold: 75, lightning: 72, chaos: 20 },
};

const ENDGAME_CAPPED_BUILD = {
  level: 92,
  sheet_dps: 600000,
  life: 2500,
  energy_shield: 1500,
  ehp: 35000,
  max_hit: { physical: 4500, fire: 12000, cold: 12000, lightning: 12000, chaos: 5000 },
  resists: { fire: 75, cold: 75, lightning: 75, chaos: 75 },
};

describe("poe2_boss_readiness", () => {
  it("calibration: the 148k DPS build that killed the Arbiter in 5s is never not_ready", () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "boss-"));
    const r = assessBossReadiness({ boss: "Arbiter of Divinity", character: ICE_SHOT_DEADEYE, cacheDir });
    expect(r.verdict).not.toBe("not_ready");
    expect(r.verdict).toBe("borderline");
    expect((r.time_to_kill as { is_lower_bound: boolean }).is_lower_bound).toBe(false);
    expect(r.effective_hp).toBeGreaterThan(7_000_000);
    expect(r.provenance).toMatchObject({ hp: "confirmed_game_data" });
  });

  it("returns actionable verdicts (never unknown) for all 11 pinnacle and endgame bosses when DPS is provided", () => {
    expect(ENRICHED_BOSS_STATS).toHaveLength(11);
    for (const boss of ENRICHED_BOSS_STATS) {
      const cacheDir = mkdtempSync(join(tmpdir(), "boss-"));
      const r = assessBossReadiness({ boss: boss.id, character: ENDGAME_CAPPED_BUILD, cacheDir });
      expect(["ready", "borderline", "not_ready"], `boss ${boss.id} returned ${r.verdict}`).toContain(r.verdict);
      expect(r.effective_hp, `boss ${boss.id} missing effective_hp`).toBeGreaterThan(0);
      expect(r.damage_types, `boss ${boss.id} missing damage_types`).not.toHaveLength(0);
      expect(r.boss_resistances).toBeDefined();
      expect(r.provenance).toBeDefined();
    }
  });

  it("grounds HP in entities-1.0 levelStats + PoE2DB unique scaling and tags provenance", () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "boss-"));
    const sevira = assessBossReadiness({ boss: "Sevira", character: ENDGAME_CAPPED_BUILD, cacheDir });
    expect(sevira.effective_hp).toBe(3_603_540);
    expect(sevira.verdict).toBe("ready");
    expect(sevira.provenance).toMatchObject({
      hp: "confirmed_game_data",
      resistances: "confirmed_game_data",
      damage_types: "community_estimate",
    });

    const aberration = assessBossReadiness({ boss: "The Aberration", character: ENDGAME_CAPPED_BUILD, cacheDir });
    expect(aberration.effective_hp).toBe(7_135_015);
    expect(aberration.boss_resistances).toEqual({ fire: 30, cold: 0, lightning: 0, chaos: 0 });
  });

  it("flags chaos resist gaps on chaos-dealing bosses like The Bodach", () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "boss-"));
    const r = assessBossReadiness({
      boss: "The Bodach",
      character: { ...ENDGAME_CAPPED_BUILD, resists: { fire: 75, cold: 75, lightning: 75, chaos: 20 } },
      cacheDir,
    });
    expect(r.verdict).toBe("borderline");
    expect(r.defence_checks).toContainEqual(
      expect.objectContaining({ check: "chaos resist", status: "gap" }),
    );
  });

  it("missing character DPS and unknown boss names remain unknown, never not_ready", () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "boss-"));
    expect(assessBossReadiness({ boss: "Arbiter of Divinity", character: {}, cacheDir }).verdict).toBe("unknown");
    expect(assessBossReadiness({ boss: "No Such Boss", character: ICE_SHOT_DEADEYE, cacheDir }).verdict).toBe("unknown");
  });

  it("a recorded kill becomes evidence for a ready verdict", () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "boss-"));
    assessBossReadiness({ boss: "arbiter", character: ICE_SHOT_DEADEYE, record_outcome: { killed: true, seconds: 5, damage_taken: false }, cacheDir });
    const r = assessBossReadiness({ boss: "Arbiter of Divinity", character: ICE_SHOT_DEADEYE, cacheDir });
    expect(r.verdict).toBe("ready");
    expect(r.prior_kills).toBe(1);
  });

  it("flags not_ready when time to kill is huge", () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "boss-"));
    const r = assessBossReadiness({ boss: "Arbiter of Divinity", character: { sheet_dps: 1000 }, cacheDir });
    expect(r.verdict).toBe("not_ready");
    expect(r.dps_estimation_method).toBe("heuristic_estimate");
  });

  it.skipIf(resolveEngine().mode === "none")(
    "uses real PoB enemyIsBoss=Pinnacle simulation in assessBossReadinessWithPob and auditPobBuildWithEngine",
    { timeout: 60_000 },
    async () => {
      const xml = readFileSync(resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-ice-shot-lvl92.xml"), "utf8");
      const cacheDir = mkdtempSync(join(tmpdir(), "boss-"));
      const bossRes = await assessBossReadinessWithPob({
        boss: "Arbiter of Divinity",
        character: {},
        code_or_xml: xml,
        cacheDir,
      });
      expect(bossRes.dps_estimation_method).toBe("pob_engine");
      expect((bossRes as { pinnacle_boss_dps?: number }).pinnacle_boss_dps).toBeGreaterThan(0);

      const auditRes = await auditPobBuildWithEngine(xml);
      expect(auditRes.stats.dps_adjustment_method).toBe("pob_engine_pinnacle_boss");
      expect(auditRes.stats.estimation_method).toBe("pob_engine");
      expect(auditRes.stats.pinnacle_boss_dps).toBeGreaterThan(0);
    },
  );
});
