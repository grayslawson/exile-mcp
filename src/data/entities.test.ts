import { describe, expect, it } from "vitest";
import { POE2_BOSS_STATS_1_0, enrichFromExport } from "./boss-stats-1.0.js";
import { loadEntitiesPack10 } from "./entities.js";

describe("entities pack loader", () => {
  const pack = loadEntitiesPack10();

  it("records provenance with a pinned commit, source URL and date", () => {
    expect(pack.source.repoe.url).toBe("https://github.com/repoe-fork/poe2");
    expect(pack.source.repoe.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(pack.source.generated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(pack.source.pob.version).toMatch(/^\d+\.\d+/);
  });

  it("covers uniques (with mods), bases, gems, key items and boss areas", () => {
    expect(pack.uniques.length).toBeGreaterThan(400);
    expect(pack.uniques.filter((u) => u.m.length > 0).length).toBeGreaterThan(300);
    const atziri = pack.uniques.find((u) => u.n === "Atziri's Splendour");
    expect(atziri?.b).toBe("Sacrificial Regalia");
    expect(atziri?.m.join(" ")).toMatch(/Elemental Resistances/);
    expect(pack.bases.find((b) => b.n === "Rusted Cuirass")).toMatchObject({ c: "Body Armour", d: [45, 0, 0] });
    expect(pack.gems.filter((g) => g.t === "support").length).toBeGreaterThan(500);
    expect(pack.gems.find((g) => g.n === "Abiding Hex")?.g).toContain("curse");
    expect(pack.keyItems.find((k) => k.n === "Primary Calamity Fragment")?.ar).toBe("MapUberBoss_Monolith");
    expect(pack.areas.find((a) => a.id === "MapUberBoss_Divinity")).toMatchObject({ lv: 79, b: ["Arbiter of Divinity"], pin: 1 });
    expect(pack.levelStats["79"]!.life).toBe(24852);
  });
});

describe("boss stats fed from the export", () => {
  const byId = (id: string) => POE2_BOSS_STATS_1_0.find((b) => b.id === id)!;

  it("attaches arena level, boss monster id and per-level base life to the Arbiter without touching sourced life", () => {
    const aod = byId("arbiter-of-divinity");
    expect(aod.export).toMatchObject({ area_id: "MapUberBoss_Divinity", area_level: 79, level_base_life: 24852, resistances: null });
    expect(aod.export?.boss_monsters[0]).toMatch(/ArbiterofDivinity/);
    expect(aod.base_life).toBe(246035);
    expect(aod.life_multiplier).toBeNull();
  });

  it("fills missing levels for the Halls bosses but never invents life or multipliers", () => {
    for (const id of ["phya", "phyx"]) {
      const b = byId(id);
      expect(b.level).toBe(65);
      expect(b.base_life).toBeNull();
      expect(b.life_multiplier).toBeNull();
    }
    expect(byId("sevira").level).toBe(80);
    expect(byId("atziri").export).toBeUndefined();
  });

  it("is a no-op for bosses without an export arena", () => {
    const base = [{ ...byId("atziri") }];
    expect(enrichFromExport(base, loadEntitiesPack10())).toEqual(base);
  });
});
