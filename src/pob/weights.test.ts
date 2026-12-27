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

    expect(res.primary_metric).toBe("combined_dps");
    expect(res.cadence_note).toBeTruthy();
    expect(res.top_avg_hit_vectors).toEqual([]);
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

  it("auto-switches to average_hit for Eviscerate burst builds and stops Attack Speed from ranking #1", async () => {
    const eviscerateXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Gladiator" level="94" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true" slot="Weapon 1">
          <Gem nameSpec="Eviscerate" level="20" quality="20" enabled="true"/>
        </Skill>
      </Skills>
      <Items>
        <Item id="1">Rarity: RARE
Iron Blade
Tempered Sword
Implicits: 0
+120% increased Physical Damage
        </Item>
        <Slot name="Weapon 1" itemId="1"/>
      </Items>
      <PlayerStat stat="CombinedDPS" value="300000"/>
      <PlayerStat stat="AverageDamage" value="500000"/>
      <PlayerStat stat="TotalEHP" value="40000"/>
      <PlayerStat stat="PhysicalMaximumHitTaken" value="18000"/>
    </PathOfBuilding2>`;

    const res = await computePobStatWeights(eviscerateXml, {
      env: NO_ENGINE_ENV,
      runPerturbation: async (perturbations) => {
        const baseline: PerturbationStats = {
          dps: 300_000,
          ehp: 40_000,
          physMaxHit: 18_000,
          eleMaxHit: 40_000,
          chaosMaxHit: 25_000,
          averageDamage: 500_000,
        };
        const results: Record<string, PerturbationStats> = {};
        for (const p of perturbations) {
          if (p.id === "inc_attack_speed") {
            // Huge fake sustained DPS spike from speed, zero per-hit gain
            results[p.id] = { dps: 360_000, ehp: 40_000, averageDamage: 500_000 };
          } else if (p.id === "lvl_melee_skills") {
            results[p.id] = { dps: 330_000, ehp: 40_000, averageDamage: 550_000 }; // +10% avg hit
          } else if (p.id === "flat_phys_attack") {
            results[p.id] = { dps: 318_000, ehp: 40_000, averageDamage: 530_000 }; // +6% avg hit
          } else if (p.id === "inc_damage") {
            results[p.id] = { dps: 315_000, ehp: 40_000, averageDamage: 525_000 }; // +5% avg hit
          } else if (p.id === "armour") {
            results[p.id] = { dps: 300_000, ehp: 41_200, physMaxHit: 18_540, averageDamage: 500_000 };
          } else {
            results[p.id] = { dps: 300_000, ehp: 40_000, averageDamage: 500_000 };
          }
        }
        return { baseline, results };
      },
    });

    expect(res.method).toBe("pob_engine");
    if (res.method !== "pob_engine") return;

    expect(res.primary_metric).toBe("average_hit");
    expect(res.cadence_note).toMatch(/Eviscerate/i);
    expect(res.baseline.averageDamage).toBe(500_000);
    expect(res.weights[0]!.id).toBe("lvl_melee_skills");
    expect(res.weights[0]!.id).not.toBe("inc_attack_speed");
    expect(res.top_avg_hit_vectors[0]!.id).toBe("lvl_melee_skills");
    expect(res.top_avg_hit_vectors[0]!.delta_avg_hit_pct).toBe(10);

    const asWeight = res.weights.find((w) => w.id === "inc_attack_speed");
    expect(asWeight?.delta_dps_pct).toBe(20);
    expect(asWeight?.delta_avg_hit_pct).toBe(0);
    expect(asWeight?.normalized_dps_weight).toBe(0);

    const asTradeStat = res.trade2_weighted_stats.find((s) => s.stat === "explicit.stat_681332047");
    expect(asTradeStat).toBeUndefined();
    expect(res.trade2_weighted_stats[0]!.stat).toBe("explicit.stat_9187492");

    const armourWeight = res.weights.find((w) => w.id === "armour");
    expect(armourWeight?.delta_phys_max_hit_pct).toBe(3);
  });

  it("discounts Attack Speed on Greentusk parry-consume builds even without averageDamage and honors explicit objectives", async () => {
    const greentuskXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Amazon" level="91" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true" slot="Weapon 1">
          <Gem nameSpec="Spear Thrust" level="20" quality="20" enabled="true"/>
        </Skill>
      </Skills>
      <Items>
        <Item id="1">Rarity: UNIQUE
Greentusk
War Buckler
Implicits: 0
Parry consumes charges
        </Item>
        <Slot name="Weapon 2" itemId="1"/>
      </Items>
      <PlayerStat stat="CombinedDPS" value="100000"/>
      <PlayerStat stat="TotalEHP" value="25000"/>
    </PathOfBuilding2>`;

    const autoRes = await computePobStatWeights(greentuskXml, {
      env: NO_ENGINE_ENV,
      runPerturbation: async (perturbations) => {
        const results: Record<string, PerturbationStats> = {};
        for (const p of perturbations) {
          if (p.id === "inc_attack_speed") {
            results[p.id] = { dps: 116_000, ehp: 25_000 }; // +16% raw -> +4% discounted
          } else if (p.id === "inc_damage") {
            results[p.id] = { dps: 106_000, ehp: 25_000 }; // +6% raw
          } else {
            results[p.id] = { dps: 100_000, ehp: 25_000 };
          }
        }
        return { baseline: { dps: 100_000, ehp: 25_000 }, results };
      },
    });
    expect(autoRes.method).toBe("pob_engine");
    if (autoRes.method !== "pob_engine") return;
    expect(autoRes.primary_metric).toBe("average_hit");
    expect(autoRes.weights[0]!.id).toBe("inc_damage");
    expect(autoRes.trade2_weighted_stats[0]!.stat).toBe("explicit.stat_2843214518");

    const forcedDps = await computePobStatWeights(greentuskXml, {
      env: NO_ENGINE_ENV,
      objective: "combined_dps",
      runPerturbation: async (perturbations) => {
        const results: Record<string, PerturbationStats> = {};
        for (const p of perturbations) {
          if (p.id === "inc_attack_speed") results[p.id] = { dps: 116_000, ehp: 25_000 };
          else if (p.id === "inc_damage") results[p.id] = { dps: 106_000, ehp: 25_000 };
          else results[p.id] = { dps: 100_000, ehp: 25_000 };
        }
        return { baseline: { dps: 100_000, ehp: 25_000 }, results };
      },
    });
    expect(forcedDps.method).toBe("pob_engine");
    if (forcedDps.method !== "pob_engine") return;
    expect(forcedDps.primary_metric).toBe("combined_dps");
    expect(forcedDps.weights[0]!.id).toBe("inc_attack_speed");

    const dotRes = await computePobStatWeights(SAMPLE_BOW_XML, {
      env: NO_ENGINE_ENV,
      objective: "dot_dps",
      runPerturbation: async (perturbations) => {
        const results: Record<string, PerturbationStats> = {};
        for (const p of perturbations) {
          if (p.id === "inc_damage") {
            results[p.id] = { dps: 210_000, ehp: 20_000, totalDotDps: 180_000 };
          } else if (p.id === "inc_attack_speed") {
            results[p.id] = { dps: 240_000, ehp: 20_000, totalDotDps: 150_000 };
          } else {
            results[p.id] = { dps: 200_000, ehp: 20_000, totalDotDps: 150_000 };
          }
        }
        return { baseline: { dps: 200_000, ehp: 20_000, totalDotDps: 150_000 }, results };
      },
    });
    expect(dotRes.method).toBe("pob_engine");
    if (dotRes.method !== "pob_engine") return;
    expect(dotRes.primary_metric).toBe("dot_dps");
    expect(dotRes.weights[0]!.id).toBe("inc_damage");
    expect(dotRes.baseline.totalDotDps).toBe(150_000);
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
