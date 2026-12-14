import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assessBossReadiness } from "./readiness.js";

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

describe("poe2_boss_readiness", () => {
  it("calibration: the 148k DPS build that killed the Arbiter in 5s is never not_ready", () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "boss-"));
    const r = assessBossReadiness({ boss: "Arbiter of Divinity", character: ICE_SHOT_DEADEYE, cacheDir });
    expect(r.verdict).not.toBe("not_ready");
    expect(r.verdict).toBe("unknown");
    expect(r.notes.join(" ")).toMatch(/Attempt it/);
    expect((r.time_to_kill as { is_lower_bound: boolean }).is_lower_bound).toBe(true);
  });

  it("missing data and unknown bosses are unknown, never not_ready", () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "boss-"));
    expect(assessBossReadiness({ boss: "Sevira", character: ICE_SHOT_DEADEYE, cacheDir }).verdict).toBe("unknown");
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

  it("flags not_ready when even the lower-bound kill time is huge", () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "boss-"));
    expect(assessBossReadiness({ boss: "Arbiter of Divinity", character: { sheet_dps: 1000 }, cacheDir }).verdict).toBe("not_ready");
  });
});
