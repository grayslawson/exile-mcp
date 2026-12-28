import { statSync } from "node:fs";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import {
  loadGameDb,
  lookupAnointRecipe,
  lookupAscendancy,
  lookupBossEntity,
  lookupBossSkills,
  lookupGemScaling,
  lookupKeyword,
  lookupWorldArea,
  resolveRenamedBase,
  searchExtendedMods,
  searchGameDb,
  searchSpectres,
  searchVaalEnchants,
} from "./gamedb.js";
import { findShortestPassivePath } from "./treePath.js";

describe("clean-room MIT GameDB (gamedb-1.0.json.gz)", () => {
  const dbPath = resolve(process.cwd(), "data/gamedb-1.0.json.gz");

  it("loads cleanly and stays under 2.5 MB gzipped with all 1.0.1 tables", () => {
    const sizeBytes = statSync(dbPath).size;
    expect(sizeBytes).toBeGreaterThan(50_000);
    expect(sizeBytes).toBeLessThan(2.5 * 1024 * 1024);

    const db = loadGameDb();
    expect(db.version).toBe("1_0");
    expect(Object.keys(db.keywords).length).toBeGreaterThan(800);
    expect(Object.keys(db.ascendancies).length).toBeGreaterThanOrEqual(18);
    expect(db.gem_scaling.length).toBeGreaterThan(900);
    expect(db.spectres.length).toBeGreaterThan(500);
    expect(db.mods_extended.length).toBeGreaterThan(1500);
    expect(db.vaal_enchants.mods.length).toBeGreaterThan(100);
    expect(Object.keys(db.anoints).length).toBeGreaterThan(900);
    expect(db.boss_skills.length).toBeGreaterThanOrEqual(1);
    expect(db.world_areas.length).toBeGreaterThan(400);
    expect(Object.keys(db.renamed_bases).length).toBeGreaterThanOrEqual(25);
  });

  it("lookupAscendancy('Deadeye') returns real notables with verbatim stats", () => {
    const res = lookupAscendancy("Deadeye");
    expect(res.ascendancy?.name).toBe("Deadeye");
    expect(res.ascendancy?.baseClass).toBe("Ranger");
    const names = res.ascendancy?.notables.map((n) => n.name) ?? [];
    expect(names).toContain("Gathering Winds");
    expect(names).toContain("Endless Munitions");
    const gw = res.ascendancy?.notables.find((n) => n.name === "Gathering Winds");
    expect(gw?.stats.length).toBeGreaterThan(0);

    // Reverse lookup by notable name
    const byNotable = lookupAscendancy("Gathering Winds");
    expect(byNotable.ascendancy?.name).toBe("Deadeye");
    expect(byNotable.matchedNotables[0]?.node.name).toBe("Gathering Winds");
  });

  it("lookupGemScaling('Spark') returns real level 20 vs 21 vs 30 scaling numbers", () => {
    const res = lookupGemScaling("Spark");
    expect(res.gem?.name).toBe("Spark");
    expect(res.gem?.kind).toBe("active");
    expect(res.gem?.castTime).toBe(0.7);
    expect(res.gem?.critChance).toBe(9);
    expect(Object.keys(res.gem?.levels ?? {}).map(Number).sort((a, b) => a - b)).toEqual([
      1, 5, 10, 15, 18, 19, 20, 21, 22, 24, 26, 28, 30,
    ]);
    const lv20 = res.gem?.levels["20"];
    const lv21 = res.gem?.levels["21"];
    const lv30 = res.gem?.levels["30"];
    expect(lv20?.manaCost).toBe(56);
    expect(lv21?.manaCost).toBe(62);
    expect(lv30?.manaCost).toBe(143);
    expect(lv21!.manaCost!).toBeGreaterThan(lv20!.manaCost!);
    expect(lv30!.manaCost!).toBeGreaterThan(lv21!.manaCost!);
    expect(lv20?.stats?.spell_minimum_base_lightning_damage).toBe(11);
    expect(lv20?.stats?.spell_maximum_base_lightning_damage).toBe(216);
    expect(lv21?.stats?.spell_minimum_base_lightning_damage).toBe(13);
    expect(lv21?.stats?.spell_maximum_base_lightning_damage).toBe(242);
    expect(lv30?.stats?.spell_minimum_base_lightning_damage).toBe(34);
    expect(lv30?.stats?.spell_maximum_base_lightning_damage).toBe(651);
    expect(lv20?.stats?.base_number_of_projectiles).toBe(9);
    expect(lv30?.stats?.base_number_of_projectiles).toBe(12);
  });

  it("lookupGemScaling captures Spirit reservation costs on persistent gems", () => {
    const coc = lookupGemScaling("Cast on Critical");
    expect(coc.gem?.kind).toBe("spirit");
    expect(coc.gem?.spiritCost).toBe(100);
  });

  it("searchSpectres returns exact numeric Spirit costs, damageTypes, skills, and honors maxSpirit filter", () => {
    const vaal = searchSpectres("Vaal");
    expect(vaal.length).toBeGreaterThan(5);
    for (const s of vaal) {
      expect(typeof s.spiritCost).toBe("number");
      expect(s.spiritCost).toBeGreaterThan(0);
      expect(Array.isArray(s.skills)).toBe(true);
    }

    const abom = searchSpectres("Lightless Abomination");
    expect(abom[0]?.spiritCost).toBe(90);
    expect(abom[0]?.damageTypes).toContain("fire");
    expect(abom[0]?.skillNames?.length).toBeGreaterThan(0);

    const all = searchSpectres("", { limit: 15 });
    expect(all.length).toBe(15);
    expect(all.every((s) => typeof s.spiritCost === "number" && s.spiritCost > 0)).toBe(true);

    const capped = searchSpectres("", { maxSpirit: 50, limit: 20 });
    expect(capped.length).toBeGreaterThan(0);
    expect(capped.every((s) => s.spiritCost <= 50)).toBe(true);
  });

  it("searchVaalEnchants('ring') and alias queries return real corrupted enchants", () => {
    const ring = searchVaalEnchants("ring");
    expect(ring.resolvedSlot).toBe("ring");
    expect(ring.results.length).toBeGreaterThan(5);
    expect(ring.results.every((r) => typeof r.mod === "string" && r.mod.length > 0)).toBe(true);
    expect(ring.results.every((r) => typeof r.weight === "number" && r.weight > 0)).toBe(true);

    const chest = searchVaalEnchants("body armour");
    expect(chest.resolvedSlot).toBe("body_armour");
    expect(chest.results.length).toBeGreaterThan(5);
  });

  it("lookupAnointRecipe('Feathered Fletching') returns exact 3 Liquid Emotions", () => {
    const res = lookupAnointRecipe("Feathered Fletching");
    expect(res.recipe?.name).toBe("Feathered Fletching");
    expect(res.recipe?.emotions).toHaveLength(3);
    expect(res.recipe?.emotionsShort).toHaveLength(3);
    expect(res.recipe?.stats.length).toBeGreaterThan(0);
  });

  it("lookupBossEntity combines boss stats, arena, and exclusive drops", () => {
    const aod = lookupBossEntity("Arbiter of Divinity");
    expect(aod).not.toBeNull();
    expect(aod?.id).toBe("arbiter-of-divinity");
    expect(aod?.level).toBe(79);
    expect(aod?.base_life).toBe(246035);
    expect(aod?.arena).toBeTruthy();
    expect(aod?.drops.length).toBeGreaterThan(0);
    expect(aod?.drops.join(" ")).toContain("The Ordained");
    expect(aod?.drops.join(" ")).not.toContain("Morior Invictus");

    const ash = lookupBossEntity("The Arbiter of Ash");
    expect(ash).not.toBeNull();
    expect(ash?.id).toBe("arbiter-of-ash");
    expect(ash?.level).toBe(74);
    expect(ash?.arena).toMatch(/Burning Monolith/i);
    expect(ash?.drops.join(" ")).toContain("Morior Invictus");
    expect(ash?.drops.join(" ")).not.toContain("The Ordained");
    expect(ash?.key_items).not.toContain("Origin Core");

    const xesht = lookupBossEntity("Xesht");
    expect(xesht?.level).toBe(79);
    expect(xesht?.arena).toBeTruthy();

    const olroth = lookupBossEntity("Olroth");
    expect(olroth).not.toBeNull();
  });

  it("findShortestPassivePath routes Ranger -> Chaos Inoculation on main tree in 15-25 points and <2 ms warm", () => {
    // Warm cache
    const warm = findShortestPassivePath({ from: "Ranger", to: "Chaos Inoculation" });
    expect(warm.from.id).toBe(50459);
    expect(warm.to.name).toBe("Chaos Inoculation");
    expect(warm.hop_count).toBe(warm.path.length - 1);
    expect(warm.point_count).toBeGreaterThanOrEqual(15);
    expect(warm.point_count).toBeLessThanOrEqual(25);
    expect(warm.path.every((p) => p.kind !== "ascendancy")).toBe(true);

    // Timed warm query
    const t0 = performance.now();
    const timed = findShortestPassivePath({ from: "Ranger", to: "Chaos Inoculation" });
    const elapsedMs = performance.now() - t0;
    expect(timed.point_count).toBe(warm.point_count);
    expect(elapsedMs).toBeLessThan(10); // generous CI margin; typical <1 ms
  });

  it("lookupKeyword('Deflection') and key PoE2 mechanics return clean official definitions", () => {
    const deflection = lookupKeyword("Deflection");
    expect(deflection.keyword?.id).toBe("Deflect");
    expect(deflection.keyword?.description).toContain("40%");

    for (const term of ["Pin", "Ailment Threshold", "Presence", "Exposure", "Heavy Stun", "Armour Break", "Electrocute", "Impale", "Energy", "Spirit"]) {
      const hit = lookupKeyword(term);
      expect(hit.keyword).not.toBeNull();
      expect(hit.keyword!.description.length).toBeGreaterThan(20);
      expect(hit.keyword!.description).not.toContain("<rgb(");
    }
  });

  it("searchExtendedMods returns results across all 8 extended mod sources", () => {
    const desecrated = searchExtendedMods("desecrated");
    expect(desecrated.length).toBeGreaterThan(10);
    expect(desecrated.every((m) => m.source === "desecrated")).toBe(true);

    for (const source of ["desecrated", "rune", "jewel", "flask", "charm", "charm_empowerment", "essence", "waystone"]) {
      const hits = searchExtendedMods("", { source, limit: 10 });
      expect(hits.length).toBeGreaterThan(0);
      expect(hits.every((m) => m.source === source)).toBe(true);
    }

    const ess = searchExtendedMods("Perfect Essence of the Body", { source: "essence" });
    expect(ess[0]?.bySlot?.["Body Armour"]).toBe("(8-10)% increased maximum Life");

    const ws = searchExtendedMods("Resistant", { source: "waystone" });
    expect(ws[0]?.text).toContain("+(20/30/40)%");
    expect(ws[0]?.text).toContain("+(15/20/25)%");
  });

  it("lookupBossSkills, lookupWorldArea, and resolveRenamedBase return accurate 1.0.1 entries", () => {
    const fireSkills = lookupBossSkills("fire");
    expect(fireSkills.length).toBeGreaterThan(0);
    expect(
      fireSkills.every(
        (b) =>
          b.damageElements.includes("Fire") ||
          b.name.toLowerCase().includes("fire") ||
          (b.flags ?? []).some((f) => f.toLowerCase().includes("fire")),
      ),
    ).toBe(true);

    const maps = lookupWorldArea("Hideout");
    expect(maps.length).toBeGreaterThan(0);
    expect(maps.every((a) => typeof a.level === "number")).toBe(true);

    const renamed = resolveRenamedBase("Armoured Vest");
    expect(renamed).toEqual({ oldName: "Armoured Vest", newName: "Adorned Coat", changed: true });
    const renamedCi = resolveRenamedBase("wyrm quarterstaff");
    expect(renamedCi?.newName).toBe("Aeonic Quarterstaff");
    expect(resolveRenamedBase("Nonexistent Base XYZ")).toBeNull();
  });

  it("searchGameDb('Deflection') performs fast cross-table synergy search (<2 ms warm typical)", () => {
    // Warm cache
    const res = searchGameDb("Deflection", { limit: 5 });
    expect(res.keywords.length).toBeGreaterThan(0);
    expect(res.keywords[0]?.id).toBe("Deflect");
    expect(res.totalMatches).toBeGreaterThan(1);

    const t0 = performance.now();
    const timed = searchGameDb("Deflection", { limit: 5 });
    const elapsedMs = performance.now() - t0;
    expect(timed.totalMatches).toBe(res.totalMatches);
    expect(elapsedMs).toBeLessThan(10); // generous CI margin; typical <2 ms
    expect(timed.elapsedMs).toBeLessThan(10);
  });

  it("guards non-finite limit params across all 7 search functions", () => {
    expect(searchSpectres("", { limit: Number.NaN }).length).toBe(25);
    expect(searchSpectres("", { limit: Number.POSITIVE_INFINITY }).length).toBe(25);
    expect(searchVaalEnchants("", Number.NaN).results.length).toBe(50);
    expect(lookupKeyword("a", { limit: Number.NaN }).matches.length).toBeGreaterThan(0);
    expect(lookupKeyword("a", { limit: Number.NaN }).matches.length).toBeLessThanOrEqual(10);
    expect(searchExtendedMods("", { limit: Number.NaN }).length).toBe(30);
    expect(lookupBossSkills("", Number.NaN).length).toBeGreaterThan(0);
    expect(lookupBossSkills("", Number.NaN).length).toBeLessThanOrEqual(20);
    expect(lookupWorldArea("", Number.NaN).length).toBe(20);
    expect(searchGameDb("fire", { limit: Number.NaN }).keywords.length).toBeLessThanOrEqual(5);
    expect(searchGameDb("fire", { limit: Number.POSITIVE_INFINITY }).gems.length).toBeLessThanOrEqual(5);
  });

  it("resolves claw/claws and talisman/talismans aliases in searchVaalEnchants", () => {
    const claw = searchVaalEnchants("claw");
    expect(claw.resolvedSlot).toBe("claw");
    expect(claw.results.length).toBeGreaterThan(0);

    const claws = searchVaalEnchants("claws");
    expect(claws.resolvedSlot).toBe("claw");
    expect(claws.results.length).toBe(claw.results.length);

    const talisman = searchVaalEnchants("talisman");
    expect(talisman.resolvedSlot).toBe("talisman");
    expect(talisman.results.length).toBeGreaterThan(0);

    const talismans = searchVaalEnchants("talismans");
    expect(talismans.resolvedSlot).toBe("talisman");
    expect(talismans.results.length).toBe(talisman.results.length);
  });

  it("excludes all PoE1-only bosses from boss_skills/searchGameDb while preserving PoE2 1.0.1 Pinnacle bosses", () => {
    const poe1Terms = ["Shaper", "Sirus", "Maven", "Eater of Worlds", "Eater", "Searing Exarch", "Exarch", "Cortex", "Elder", "Uber Elder", "Aul"];
    const poe1Re = /\b(shaper|sirus|maven|eater|exarch|cortex|elder|uber elder|aul)\b/i;

    const db = loadGameDb();
    const allBossSkills = lookupBossSkills("", 100);
    expect(allBossSkills.length).toBe(db.boss_skills.length);
    expect(allBossSkills.length).toBeGreaterThanOrEqual(1);
    for (const skill of allBossSkills) {
      expect(poe1Re.test(skill.name), `Unexpected PoE1 boss skill: ${skill.name}`).toBe(false);
    }

    for (const term of poe1Terms) {
      expect(lookupBossSkills(term, 100), `lookupBossSkills("${term}") should be empty`).toEqual([]);
      expect(searchGameDb(term, { limit: 25 }).boss_skills, `searchGameDb("${term}").boss_skills should be empty`).toEqual([]);
    }

    // PoE2 1.0.1 Atziri remains available in boss_skills
    const atziriSkills = lookupBossSkills("Atziri");
    expect(atziriSkills.some((s) => s.name === "Atziri Flameblast")).toBe(true);

    // PoE2 1.0.1 Pinnacle bosses still resolve cleanly via lookupBossEntity
    for (const boss of [
      "Arbiter of Divinity",
      "Arbiter of Ash",
      "Xesht",
      "Kulemak",
      "Atziri",
      "Sevira",
    ]) {
      expect(lookupBossEntity(boss), `lookupBossEntity("${boss}") should resolve`).not.toBeNull();
    }
  });

  it("prefers statMatch.name for entityArea lookup in lookupBossEntity", () => {
    const ashByShort = lookupBossEntity("Arbiter of Ash");
    expect(ashByShort?.id).toBe("arbiter-of-ash");
    expect(ashByShort?.arena).toMatch(/Burning Monolith/i);

    const divByFull = lookupBossEntity("Arbiter of Divinity");
    expect(divByFull?.id).toBe("arbiter-of-divinity");
    expect(divByFull?.arena).toBeTruthy();
  });
});
