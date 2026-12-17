import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { resolveEngine, shutdownEngine } from "./engine.js";
import { computePobStatWeights, type PerturbationStats } from "./weights.js";

const SAMPLE_BOW_XML = `<PathOfBuilding2>
  <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
  <Skills>
    <Skill enabled="true" slot="Weapon 1">
      <Gem nameSpec="Lightning Arrow" level="20" quality="20" enabled="true"/>
    </Skill>
  </Skills>
  <Items>
    <Item id="1">Rarity: RARE
Storm Bow
Warmonger Bow
Quality: +20%
Physical Dmg: 240-360
Attacks per Second: 1.40
Implicits: 0
+140% increased Physical Damage
    </Item>
    <Slot name="Weapon 1" itemId="1"/>
  </Items>
  <PlayerStat stat="CombinedDPS" value="200000"/>
  <PlayerStat stat="TotalEHP" value="20000"/>
  <PlayerStat stat="PhysicalMaximumHitTaken" value="8500"/>
  <PlayerStat stat="FireMaximumHitTaken" value="18000"/>
  <PlayerStat stat="ColdMaximumHitTaken" value="16000"/>
  <PlayerStat stat="LightningMaximumHitTaken" value="19000"/>
  <PlayerStat stat="ChaosMaximumHitTaken" value="11000"/>
</PathOfBuilding2>`;

const NO_ENGINE_ENV = { EXILE_MCP_POB_SRC: resolve(tmpdir(), "nonexistent-pob-src") };
const HAS_ENGINE = resolveEngine().mode !== "none";

afterAll(() => shutdownEngine());

describe("computePobStatWeights", () => {
  it("refuses cleanly with method: unavailable when resolveEngine().mode === none", async () => {
    const res = await computePobStatWeights(SAMPLE_BOW_XML, { env: NO_ENGINE_ENV });
    expect(res.method).toBe("unavailable");
    if (res.method === "unavailable") {
      expect(res.error).toContain("Headless PoB2 engine required");
    }
  });

  it("computes normalized stat weights, top DPS/EHP vectors, and trade2_weighted_stats via mocked runPerturbation", async () => {
    const res = await computePobStatWeights(SAMPLE_BOW_XML, {
      env: NO_ENGINE_ENV,
      runPerturbation: async (perturbations) => {
        const baseline: PerturbationStats = {
          dps: 200_000,
          ehp: 20_000,
          physMaxHit: 8500,
          eleMaxHit: 16000,
          chaosMaxHit: 11000,
        };
        const results: Record<string, PerturbationStats> = {};
        for (const p of perturbations) {
          if (p.id === "lvl_projectile_skills") {
            results[p.id] = { dps: 222_000, ehp: 20_000 }; // +11% DPS per +1 level
          } else if (p.id === "lvl_all_skills") {
            results[p.id] = { dps: 222_000, ehp: 20_200 }; // +11% DPS, +1% EHP per +1 level
          } else if (p.id === "inc_attack_speed") {
            results[p.id] = { dps: 210_000, ehp: 20_000 }; // +5% DPS for +10% AS => 0.5% per 1%
          } else if (p.id === "flat_lightning_attack") {
            results[p.id] = { dps: 206_000, ehp: 20_000 }; // +3% DPS for +10 flat => 0.3% per 1 flat
          } else if (p.id === "crit_damage_bonus") {
            results[p.id] = { dps: 208_000, ehp: 20_000 }; // +4% DPS for +20% crit bonus => 0.2% per 1%
          } else if (p.id === "max_life") {
            results[p.id] = { dps: 200_000, ehp: 21_200 }; // +6% EHP for +50 Life => 0.12% per 1 Life
          } else if (p.id === "evasion") {
            results[p.id] = { dps: 200_000, ehp: 20_400 }; // +2% EHP for +100 Evasion
          } else if (p.id === "dexterity") {
            results[p.id] = { dps: 201_000, ehp: 20_100 }; // +0.5% DPS, +0.5% EHP
          } else {
            results[p.id] = { dps: 200_000, ehp: 20_000 };
          }
        }
        return { baseline, results };
      },
    });

    expect(res.method).toBe("pob_engine");
    if (res.method !== "pob_engine") return;

    expect(res.baseline).toEqual({
      dps: 200_000,
      ehp: 20_000,
      physMaxHit: 8500,
      eleMaxHit: 16000,
      chaosMaxHit: 11000,
    });
    expect(res.elapsed_ms).toBeGreaterThanOrEqual(0);
    expect(res.weights.length).toBeGreaterThanOrEqual(20);

    // Top DPS vectors should put +1 Projectile/All Skills (+11%) at normalized 100
    expect(res.top_dps_vectors.length).toBeGreaterThan(0);
    expect(res.top_dps_vectors[0]!.delta_dps_pct).toBe(11);
    expect(res.top_dps_vectors[0]!.normalized_dps_weight).toBe(100);

    // Top EHP vectors should put +50 max Life (+6%) at normalized 100
    expect(res.top_ehp_vectors[0]!.id).toBe("max_life");
    expect(res.top_ehp_vectors[0]!.delta_ehp_pct).toBe(6);
    expect(res.top_ehp_vectors[0]!.normalized_ehp_weight).toBe(100);

    // Attack build should probe Attack flat mods (not Spell flat mods)
    expect(res.weights.some((w) => w.id === "flat_lightning_attack")).toBe(true);
    expect(res.weights.some((w) => w.id === "flat_lightning_spell")).toBe(false);

    // Trade2 weighted stats are per-1-unit normalized (highest = 100)
    expect(res.trade2_weighted_stats.length).toBeGreaterThan(0);
    expect(res.trade2_weighted_stats[0]!.weight).toBe(100);
    expect(res.trade2_weighted_stats[0]!.stat).toBe("explicit.stat_4283407333");
    const asTradeStat = res.trade2_weighted_stats.find((s) => s.stat === "explicit.stat_681332047");
    expect(asTradeStat?.weight).toBeGreaterThan(0);
    expect(asTradeStat?.weight).toBeLessThan(10); // 0.5 / 11.5 * 100 ~= 4.35
  });

  it.skipIf(!HAS_ENGINE)("runs real LuaJIT batched perturbation pass on deadeye-ice-shot-lvl92.xml", { timeout: 60_000 }, async () => {
    const xml = readFileSync(resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-ice-shot-lvl92.xml"), "utf8");
    // Warm up engine once, then measure warm batched perturbation pass (< 2s)
    const warm = await computePobStatWeights(xml);
    expect(warm.method).toBe("pob_engine");
    const res = await computePobStatWeights(xml);
    expect(res.method).toBe("pob_engine");
    if (res.method !== "pob_engine") return;
    expect(res.elapsed_ms).toBeLessThan(2000);
    expect(res.baseline.dps).toBeGreaterThan(0);
    expect(res.baseline.ehp).toBeGreaterThan(0);
    expect(res.top_dps_vectors.length).toBeGreaterThan(0);
    expect(res.top_ehp_vectors.length).toBeGreaterThan(0);
    expect(res.trade2_weighted_stats.length).toBeGreaterThan(0);
  });
});
