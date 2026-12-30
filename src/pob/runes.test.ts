import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as engine from "./engine.js";
import { resolveEngine } from "./engine.js";
import {
  canSocketLimitedRune,
  compareRunes,
  detectSocketBoundRunesOnItem,
  isBondedActiveForBuild,
  isBondedModLine,
  isRemovedRune,
  isSocketBoundRune,
  matchSocketBoundRune,
  matchSocketBoundRuneMod,
  POE2_REMOVED_RUNES,
  POE2_RUNES_AND_CORES,
  SOCKET_BOUND_RUNES,
  solveResistAndAttrGaps,
  WISDOM_OF_THE_MAJI_NODE_ID,
} from "./runes.js";
import { auditPobBuild } from "./audit.js";
import { parsePobBuild } from "./parser.js";
import { loadRunesPack10 } from "../data/gamedata.js";

describe("poe2_rune_compare 1.0 Runes & Soul Cores comparator", () => {
  it("compares Saqawal's vs Seske's vs Greater/Perfect Iron Rune using local Phys%, Extra-Ele DR, and limit:1 enforcement", async () => {
    const res = await compareRunes({
      slot: "bow",
      existing_local_phys_pct: 160,
      existing_extra_ele_pct: 15,
      weapon_phys_share: 0.8,
      already_socketed_runes: ["Saqawal's Rune of the Sky"],
      prices_override: {
        "Perfect Iron Rune": 45,
        "Greater Iron Rune": 12,
        "Countess Seske's Rune of Archery": 240,
        "Saqawal's Rune of the Sky": 180,
      },
      ex_per_div: 120,
      limit: 200,
    });

    expect(res.estimationMethod).toBe("pob_engine_required");
    expect(res.setup_hint).toBeTruthy();
    expect(res.price_source).toBe("override");
    const perfIron = res.candidates.find((c) => c.name === "Perfect Iron Rune");
    const seske = res.candidates.find((c) => c.name === "Countess Seske's Rune of Archery");
    const saqawal = res.candidates.find((c) => c.name === "Saqawal's Rune of the Sky");

    expect(perfIron).toBeDefined();
    // Lower tiers of the same rune family are grouped under cheaper_tiers instead of crowding out distinct options
    expect(res.candidates.find((c) => c.name === "Greater Iron Rune")).toBeUndefined();
    expect(perfIron!.cheaper_tiers).toBeDefined();
    expect("Greater Iron Rune" in perfIron!.cheaper_tiers!).toBe(true);
    expect(perfIron!.cheaper_tiers!["Greater Iron Rune"]).toBeNull();
    expect(seske).toBeDefined();
    expect(saqawal).toBeDefined();

    // Strict no-bluff: DPS/EHP deltas and combined score are null without PoB2 engine
    expect(perfIron!.estimated_dps_delta_pct).toBeNull();
    expect(perfIron!.estimated_ehp_delta_pct).toBeNull();
    expect(perfIron!.combined_score).toBeNull();
    expect(perfIron!.dps_pct_per_div).toBeNull();
    // Saqawal's is already socketed with limit:1 -> flagged blocked_by_limit and sorted below unblocked options
    expect(saqawal!.limit).toBe(1);
    expect(saqawal!.blocked_by_limit).toBe(true);
    expect(seske!.limit).toBe(1);
    expect(seske!.blocked_by_limit).toBe(false);
    expect(res.candidates.indexOf(seske!)).toBeLessThan(res.candidates.indexOf(saqawal!));
  });

  it("never suggests or loads removed Tempered Runes (not in the live 1.0 item pool)", async () => {
    const removed = ["Lesser Tempered Rune", "Tempered Rune", "Greater Tempered Rune"];
    const pack = loadRunesPack10();
    for (const name of removed) {
      expect(pack.runes[name]).toBeUndefined();
      expect(POE2_REMOVED_RUNES).toContain(name);
      expect(isRemovedRune(name)).toBe(true);
    }
    expect(pack.runes["Iron Rune"]).toBeDefined();

    for (const slot of ["weapon", "helmet"] as const) {
      const res = await compareRunes({ slot, execute: false, limit: 500 });
      expect(res.candidates.some((c) => /tempered/i.test(c.name))).toBe(false);
      expect(res.candidates.some((c) => c.name === "Iron Rune" || c.name === "Perfect Iron Rune")).toBe(true);
    }
  });

  it("retains utility/zero-score runes and does not score non-matching Totem/Warcry/Curse/Mark +level cores as universal DPS", async () => {
    const res = await compareRunes({
      slot: "bow",
      execute: false,
      limit: 80,
    });

    // Utility/zero-delta runes must not be dropped; without engine all scores are null
    expect(res.candidates.length).toBeGreaterThan(20);
    expect(res.estimationMethod).toBe("pob_engine_required");
    for (const c of res.candidates) {
      expect(c.estimated_dps_delta_pct).toBeNull();
      expect(c.estimated_ehp_delta_pct).toBeNull();
      expect(c.combined_score).toBeNull();
    }
  });

  it("uses 1.0.0 Soul Core of Citaqualotl (+6% all ele) and picks the socket that closes the most elemental deficit", () => {
    const cita = POE2_RUNES_AND_CORES.find((r) => r.name === "Soul Core of Citaqualotl" && r.slot === "armour");
    expect(cita?.allEleRes).toBe(6);

    // 2 elements missing: fire=14, cold=2 -> Desert Rune (14) beats Citaqualotl (6+2=8)
    const twoEle = solveResistAndAttrGaps({
      fireRes: 61,
      coldRes: 73,
      lightningRes: 75,
      chaosRes: 75,
      availableSockets: 4,
    });
    expect(twoEle.all_capped).toBe(true);
    expect(twoEle.sockets_used).toBe(2);
    expect(twoEle.recommended_sockets.some((s) => /Desert Rune/i.test(s.rune))).toBe(true);
    expect(twoEle.recommended_sockets.some((s) => /Citaqualotl/i.test(s.rune))).toBe(false);

    // 3 elements missing (6 each) -> 1x Citaqualotl (18 total) caps all 3 in 1 socket
    const threeEle = solveResistAndAttrGaps({
      fireRes: 69,
      coldRes: 69,
      lightningRes: 69,
      chaosRes: 75,
      availableSockets: 3,
    });
    expect(threeEle.all_capped).toBe(true);
    expect(threeEle.sockets_used).toBe(1);
    expect(threeEle.recommended_sockets[0]?.rune).toContain("Soul Core of Citaqualotl");
    expect(threeEle.recommended_sockets[0]?.rune).toContain("+6%");
  });

  it("uses exact yalps MIP to beat greedy under tight socket budgets and avoid unnecessary Citaqualotls", () => {
    // Deficits: fire=3, cold=14, lightning=14 with only 2 sockets.
    // Greedy picks 2x Citaqualotl (leaving 0/2/2 = 4 total deficit); exact MIP picks
    // 1x Glacial + 1x Storm (leaving 3/0/0 = 3 total deficit, 2 elements capped, 0 Soul Cores).
    const tight = solveResistAndAttrGaps({
      fireRes: 72,
      coldRes: 61,
      lightningRes: 61,
      chaosRes: 75,
      availableSockets: 2,
    });
    expect(tight.all_capped).toBe(false);
    expect(tight.sockets_used).toBe(2);
    expect(tight.remaining_deficits.fire).toBe(3);
    expect(tight.remaining_deficits.cold).toBe(0);
    expect(tight.remaining_deficits.lightning).toBe(0);
    expect(tight.recommended_sockets.some((s) => /Citaqualotl/i.test(s.rune))).toBe(false);

    // Deficits: cold=2, lightning=7 -> both 1x Citaqualotl + 1x Storm and 1x Glacial + 1x Storm use 2 sockets;
    // deterministic tie-break prefers single-element runes over an unnecessary Soul Core of Citaqualotl.
    const tie = solveResistAndAttrGaps({
      fireRes: 75,
      coldRes: 73,
      lightningRes: 68,
      chaosRes: 75,
      availableSockets: 4,
    });
    expect(tie.all_capped).toBe(true);
    expect(tie.sockets_used).toBe(2);
    expect(tie.recommended_sockets.some((s) => /Citaqualotl/i.test(s.rune))).toBe(false);

    // Elemental cap takes only 1 socket (1x Citaqualotl), leaving the other 2 sockets for Chaos Resistance.
    const mixed = solveResistAndAttrGaps({
      fireRes: 69,
      coldRes: 69,
      lightningRes: 69,
      chaosRes: 0,
      availableSockets: 3,
    });
    expect(mixed.sockets_used).toBe(3);
    expect(mixed.remaining_deficits.fire).toBe(0);
    expect(mixed.remaining_deficits.cold).toBe(0);
    expect(mixed.remaining_deficits.lightning).toBe(0);
    expect(mixed.remaining_deficits.chaos).toBe(75 - 26);
    expect(mixed.recommended_sockets.find((s) => /Tacati/i.test(s.rune))?.count).toBe(2);

    // Large negative resists still solve cleanly and fast with exact minimum socket count.
    const t0 = performance.now();
    const huge = solveResistAndAttrGaps({
      fireRes: -60,
      coldRes: -60,
      lightningRes: -60,
      chaosRes: -60,
      strDeficit: 45,
      dexDeficit: 30,
      intDeficit: 15,
      availableSockets: 60,
    });
    expect(performance.now() - t0).toBeLessThan(250);
    expect(huge.all_capped).toBe(true);
    // Exact min for (135, 135, 135): 23 sockets (23x Citaqualotl = +138 to all 3 elemental resists),
    // plus ceil(135/13)=11 chaos + 3 str + 2 dex + 1 int = 40 sockets total.
    expect(huge.sockets_used).toBe(40);
  });

  it("enforces case-insensitive POE2_SOCKETABLE_LIMITS and shared limitId groups (AncientAugment, AldursLegacyLimit1)", async () => {
    expect(canSocketLimitedRune("soul core of quipolatl", 0)).toBe(true);
    expect(canSocketLimitedRune("soul core of quipolatl", 1)).toBe(false);
    expect(canSocketLimitedRune("Astrid's Creativity (2 crafted mods)", 1)).toBe(false);

    const helmRes = await compareRunes({
      slot: "helmet",
      already_socketed_runes: ["Amanamu's Gaze"],
      execute: false,
      limit: 200,
    });
    const kurgal = helmRes.candidates.find((c) => c.name === "Kurgal's Gaze");
    const ulaman = helmRes.candidates.find((c) => c.name === "Ulaman's Gaze");
    expect(kurgal?.limit_id).toBe("AncientAugment");
    expect(kurgal?.blocked_by_limit).toBe(true);
    expect(kurgal?.notes.some((n) => /AncientAugment/i.test(n) && /Amanamu's Gaze/i.test(n))).toBe(true);
    expect(ulaman?.blocked_by_limit).toBe(true);

    const qsRes = await compareRunes({
      slot: "quarterstaff",
      already_socketed_runes: ["Legacy of Lifesprig"],
      execute: false,
      limit: 200,
    });
    const duality = qsRes.candidates.find((c) => c.name === "Legacy of Duality");
    expect(duality?.limit_id).toBe("AldursLegacyLimit1");
    expect(duality?.blocked_by_limit).toBe(true);
    expect(duality?.notes.some((n) => /AldursLegacyLimit1/i.test(n) && /Legacy of Lifesprig/i.test(n))).toBe(true);
  });

  it("handles Weapon Set 2 primary slot and martial weapon queries without falling back to bow", async () => {
    const swapXml = `<PathOfBuilding2>
      <Build className="Mercenary" ascendClassName="Witchhunter" level="90"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Test Blade
Longsword
Physical Dmg: 200-300
Implicits: 0
120% increased Physical Damage</Item>
        <ItemSet id="1" useSecondWeaponSet="true">
          <Slot name="Weapon 1 Swap" itemId="1"/>
        </ItemSet>
      </Items>
    </PathOfBuilding2>`;
    const res = await compareRunes({
      code_or_xml: swapXml,
      slot: "sword",
      execute: false,
      limit: 50,
    });
    expect(res.slot_category).toBe("sword");
    expect(res.model_assumptions.existing_local_phys_pct).toBe(120);
  });

  it("groups Lesser/Greater/Perfect tiers so 3 tiers of the same rune don't crowd out alternatives", async () => {
    const res = await compareRunes({
      slot: "bow",
      execute: false,
      limit: 200,
    });
    const ironMatches = res.candidates.filter((c) => /^(?:(?:Lesser|Greater|Perfect)\s+)?Iron Rune$/i.test(c.name));
    expect(ironMatches).toHaveLength(1);
    expect(ironMatches[0]!.name).toBe("Perfect Iron Rune");
    expect(Object.keys(ironMatches[0]!.cheaper_tiers ?? {})).toEqual(
      expect.arrayContaining(["Greater Iron Rune", "Iron Rune"]),
    );
  });

  it.skipIf(resolveEngine().mode === "none")(
    "uses batched M.runes PoB engine op when engine is available",
    { timeout: 60_000 },
    async () => {
      const xml = readFileSync(resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-ice-shot-lvl92.xml"), "utf8");
      const res = await compareRunes({
        code_or_xml: xml,
        slot: "bow",
        execute: false,
        limit: 40,
      });

      expect(res.estimationMethod).toBe("pob_engine");
      const perfIron = res.candidates.find((c) => c.name === "Perfect Iron Rune");
      expect(perfIron).toBeDefined();
      expect(perfIron?.estimationMethod).toBe("pob_engine");
      expect(perfIron!.estimated_dps_delta_pct).toBeGreaterThan(0);
    },
  );
});

describe("multi-socket rune combo optimization", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const TWO_SOCKET_BOW_XML = `<PathOfBuilding2>
    <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
    <Items activeItemSet="1">
      <Item id="1">Rarity: RARE
Twin Bow
Gemini Bow
Sockets: S S
Rune: Desert Rune
Rune: Desert Rune
Physical Dmg: 200-300
Implicits: 0
120% increased Physical Damage</Item>
      <ItemSet id="1">
        <Slot name="Weapon 1" itemId="1"/>
      </ItemSet>
    </Items>
  </PathOfBuilding2>`;

  it("attaches best_damage_set when a multi-socket combo beats current by >= 0.5% and best single swap by >= 0.1%", async () => {
    vi.spyOn(engine, "resolveEngine").mockReturnValue({ mode: "local", luajit: "luajit", src: "." });
    const runOpSpy = vi.spyOn(engine, "runOp").mockImplementation(async (_op, _xml, args) => {
      if (args && Array.isArray((args as { combos?: unknown }).combos)) {
        const combos = (args as { combos: string[][] }).combos;
        return {
          base: { dps: 100_000, ehp: 20_000, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
          combos: combos.map((runes) => {
            const isDoubleIron = runes.length === 2 && runes[0] === "Perfect Iron Rune" && runes[1] === "Perfect Iron Rune";
            return {
              runes,
              stats: {
                dps: isDoubleIron ? 108_000 : 103_000,
                ehp: isDoubleIron ? 20_200 : 20_000,
                fire: 75,
                cold: 75,
                lightning: 75,
                chaos: 75,
                spirit: 100,
              },
            };
          }),
        };
      }
      return {
        base: { dps: 100_000, ehp: 20_000, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
        empty_base: { dps: 96_000, ehp: 20_000, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
        slot: "Weapon 1",
        socket_index: 1,
        socket_count: 2,
        has_bound_rune: false,
        item_locked: false,
        runes: [
          {
            name: "Perfect Iron Rune",
            stats: { dps: 104_000, ehp: 20_000, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
          },
          {
            name: "Greater Iron Rune",
            stats: { dps: 102_500, ehp: 20_000, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
          },
          {
            name: "Saqawal's Rune of the Sky",
            stats: { dps: 103_500, ehp: 20_000, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
          },
        ],
      };
    });

    const res = await compareRunes({ code_or_xml: TWO_SOCKET_BOW_XML, slot: "bow", execute: false, limit: 10 });
    expect(runOpSpy).toHaveBeenCalledTimes(2);
    const secondCallArgs = runOpSpy.mock.calls[1]?.[2] as { combos?: string[][] };
    expect(secondCallArgs.combos?.length).toBeGreaterThan(0);
    // Limit: 1 rune must never appear twice in the same combo vector
    expect(secondCallArgs.combos?.some((v) => v.filter((r) => r === "Saqawal's Rune of the Sky").length > 1)).toBe(false);
    // Best combo (+8.0%) beats current (>= 0.5%) and best single swap (+4.0%, margin +4.0% >= 0.1%)
    expect(res.best_damage_set).toEqual({
      runes: ["Perfect Iron Rune", "Perfect Iron Rune"],
      dps_delta_pct: 8,
      ehp_delta_pct: 1,
    });
  });

  it("omits best_damage_set when combo does not beat best single swap by >= 0.1%", async () => {
    vi.spyOn(engine, "resolveEngine").mockReturnValue({ mode: "local", luajit: "luajit", src: "." });
    vi.spyOn(engine, "runOp").mockImplementation(async (_op, _xml, args) => {
      if (args && Array.isArray((args as { combos?: unknown }).combos)) {
        return {
          base: { dps: 100_000, ehp: 20_000, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
          combos: (args as { combos: string[][] }).combos.map((runes) => ({
            runes,
            stats: { dps: 104_050, ehp: 20_000, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
          })),
        };
      }
      return {
        base: { dps: 100_000, ehp: 20_000, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
        empty_base: { dps: 96_000, ehp: 20_000, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
        socket_count: 2,
        has_bound_rune: false,
        item_locked: false,
        runes: [
          {
            name: "Perfect Iron Rune",
            stats: { dps: 104_000, ehp: 20_000, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
          },
        ],
      };
    });

    const res = await compareRunes({ code_or_xml: TWO_SOCKET_BOW_XML, slot: "bow", execute: false, limit: 10 });
    expect(res.best_damage_set).toBeUndefined();
  });

  it("skips multi-socket combos on locked (corrupted) items and items with socket-bound runes", async () => {
    vi.spyOn(engine, "resolveEngine").mockReturnValue({ mode: "local", luajit: "luajit", src: "." });
    const runOpSpy = vi.spyOn(engine, "runOp").mockResolvedValue({
      base: { dps: 100_000, ehp: 20_000, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
      empty_base: { dps: 96_000, ehp: 20_000, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
      socket_count: 2,
      has_bound_rune: true,
      item_locked: true,
      runes: [
        {
          name: "Perfect Iron Rune",
          stats: { dps: 104_000, ehp: 20_000, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
        },
      ],
    });

    const res = await compareRunes({ code_or_xml: TWO_SOCKET_BOW_XML, slot: "bow", execute: false, limit: 10 });
    expect(runOpSpy).toHaveBeenCalledTimes(1);
    expect(res.best_damage_set).toBeUndefined();
  });

  it("identifies socket-bound runes and blocks suggesting replacing Astrid's Creativity in compareRunes and auditPobBuild", async () => {
    expect(isSocketBoundRune("Astrid's Creativity")).toBe(true);
    expect(isSocketBoundRune("Rune: Astrid's Creativity")).toBe(true);
    expect(isSocketBoundRune("Serle's Triumph")).toBe(true);
    expect(isSocketBoundRune("Legacy of Erian's Cobble")).toBe(true);
    expect(isSocketBoundRune("Perfect Iron Rune")).toBe(false);

    const astridSwordXml = `<PathOfBuilding>
  <Build level="95" className="Duelist" ascendClassName="Master at Arms" mainSocketGroup="1">
    <PlayerStat stat="CombinedDPS" value="500000"/>
    <PlayerStat stat="Life" value="3500"/>
    <PlayerStat stat="FireResist" value="75"/>
    <PlayerStat stat="ColdResist" value="75"/>
    <PlayerStat stat="LightningResist" value="75"/>
    <PlayerStat stat="ChaosResist" value="75"/>
  </Build>
  <Skills><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1"><Gem nameSpec="Eviscerate" level="20" quality="20" enabled="true"/></Skill></SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">Rarity: RARE
Corpse Slicer
Greatsword
Quality: 22
Sockets: S S
Rune: Perfect Iron Rune
Rune: Astrid's Creativity
LevelReq: 73
Implicits: 2
{enchant}{rune}Can have 1 additional Crafted Modifier
{enchant}{rune}20% increased Physical Damage
Adds 44 to 81 Physical Damage
178% increased Physical Damage
+5 to Level of all Melee Skills
62% increased Critical Hit Chance
</Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Tree activeSpec="1"><Spec nodes="32349"/></Tree>
</PathOfBuilding>`;

    const cmp = await compareRunes({
      code_or_xml: astridSwordXml,
      slot: "Weapon 1",
      execute: false,
      limit: 10,
      env: { POB_ENGINE_URL: "", EXILE_MCP_POB_SRC: "" },
    });
    expect(cmp.warnings.some((w) => /Astrid's Creativity/i.test(w) && /socket-bound/i.test(w) && /never be replaced/i.test(w))).toBe(true);

    const audit = auditPobBuild(parsePobBuild(astridSwordXml));
    const sword = audit.gear_summary.equipped.find((g) => g.name === "Corpse Slicer");
    expect(sword?.socket_bound_runes).toEqual(["Astrid's Creativity"]);
    expect(
      audit.gear_summary.notable_interactions.some(
        (n) => /SOCKET-BOUND/i.test(n) && /Astrid's Creativity/i.test(n) && /never suggest swapping/i.test(n),
      ),
    ).toBe(true);

    const magebloodXml = astridSwordXml.replace(
      '<ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>',
      `<Item id="2">Rarity: UNIQUE
Mageblood
Utility Belt
LevelReq: 55
Implicits: 2
Has 2 Charm Slots
20% of Flask Recovery applied Instantly
Legacy of Diamond
Legacy of Diamond
Legacy of Silver
Legacy of Jade
All Mage's Legacies have 42% increased effect per duplicate Mage's Legacy you have
</Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Belt" itemId="2"/></ItemSet>`,
    );
    const mbAudit = auditPobBuild(parsePobBuild(magebloodXml));
    expect(
      mbAudit.gear_summary.notable_interactions.some(
        (n) => /Mageblood/i.test(n) && /NEVER suggest using a Divine Orb/i.test(n) && /rerolls all 4 Legacy/i.test(n),
      ),
    ).toBe(true);
    expect(
      mbAudit.gear_summary.notable_interactions.some(
        (n) => /Legacy of Silver/i.test(n) && /30% increased Skill Speed/i.test(n) && /NOT Onslaught/i.test(n) && /Silver Charm/i.test(n),
      ),
    ).toBe(true);
  });

  it("exposes unified SOCKET_BOUND_RUNES union across runes and invariants", () => {
    for (const name of [
      "Astrid's Creativity",
      "Serle's Triumph",
      "Aldur's Legacy",
      "Legacy of Lifesprig Rune",
      "Legacy of Eyes of the Runefather",
      "Legacy of Greymake",
      "Raven-Touched Shard",
    ]) {
      expect(SOCKET_BOUND_RUNES.has(name), name).toBe(true);
      expect(isSocketBoundRune(name), name).toBe(true);
      expect(matchSocketBoundRune(name), name).toBe(name);
    }
    expect(matchSocketBoundRune("Rune: Raven Touched Shard")).toBe("Raven-Touched Shard");
    expect(matchSocketBoundRune("Astrids Creativity (2 crafted mods)")).toBe("Astrid's Creativity");
  });

  it("derives complete socket-bound rune registry from gamedb/runes-1.0 including Uhtred's Sidereus and Legacy/Aldur runes", () => {
    expect(SOCKET_BOUND_RUNES.size).toBeGreaterThanOrEqual(80);
    for (const name of [
      "Uhtred's Sidereus",
      "Katla's Gloom",
      "Kolr's Hunt",
      "Medved's Tending",
      "Thrud's Might",
      "Vorana's Carnage",
      "Aldur's Legacy",
      "Betrayal of Aldur",
      "Breath of Aldur",
      "Ire of Aldur",
      "Passion of Aldur",
      "Cadigan's Epiphany",
      "Legacy of Bristleboar",
      "Legacy of Lifesprig",
      "Atziri's Soul Core of Devotion",
    ]) {
      expect(SOCKET_BOUND_RUNES.has(name), name).toBe(true);
      expect(matchSocketBoundRune(name), name).toBe(name);
      expect(isSocketBoundRune(name), name).toBe(true);
    }
    expect(isSocketBoundRune("Perfect Iron Rune")).toBe(false);
    expect(isSocketBoundRune("Desert Rune")).toBe(false);
  });

  it("maps socket-bound mod lines back to canonical rune names without generic false positives", () => {
    // Unambiguous rune-only mods match even without {rune}/(rune) tags
    expect(matchSocketBoundRuneMod("Can roll Chronomancy modifiers")).toBe("Uhtred's Sidereus");
    expect(matchSocketBoundRuneMod("{enchant}{rune}Can roll Chronomancy modifiers")).toBe("Uhtred's Sidereus");
    expect(matchSocketBoundRuneMod("Can roll Chronomancy modifiers (rune)")).toBe("Uhtred's Sidereus");
    expect(matchSocketBoundRuneMod("Can roll Decay modifiers")).toBe("Katla's Gloom");
    expect(matchSocketBoundRuneMod("Can roll Marksman modifiers")).toBe("Kolr's Hunt");
    expect(matchSocketBoundRuneMod("Can roll Destruction modifiers")).toBe("Thrud's Might");
    expect(matchSocketBoundRuneMod("Can roll Berserking modifiers")).toBe("Vorana's Carnage");
    expect(matchSocketBoundRuneMod("Can roll Soul modifiers")).toBe("Medved's Tending");
    expect(matchSocketBoundRuneMod("Can have 1 additional Crafted Modifier")).toBe("Astrid's Creativity");
    expect(matchSocketBoundRuneMod("+1 Suffix Modifier allowed")).toBe("Serle's Triumph");
    expect(matchSocketBoundRuneMod("Destroys all Augment Sockets on the item to create a Jewel Socket")).toBe("Cadigan's Epiphany");
    expect(matchSocketBoundRuneMod("Raven-Touched")).toBe("Raven-Touched Shard");

    // Generic Legacy mod texts must NOT false-positive without a rune tag
    expect(matchSocketBoundRuneMod("Adds 10 to 17 Physical Damage")).toBeNull();
    expect(matchSocketBoundRuneMod("+5% Chance to Block")).toBeNull();
    expect(matchSocketBoundRuneMod("Legacy of Silver")).toBeNull();

    // When tagged with {rune} or (rune), Legacy rune mods DO resolve
    expect(matchSocketBoundRuneMod("{enchant}{rune}Adds 10 to 17 Physical Damage")).toBe("Legacy of The Blood Thorn");
    expect(matchSocketBoundRuneMod("Gain 5 Rage when Hit by an Enemy (rune)")).toBe("Legacy of Bristleboar");
  });

  it("detects Glyph League boots Uhtred's Sidereus lock from mod text alone and blocks overwriting in compareRunes", async () => {
    const detection = detectSocketBoundRunesOnItem({
      sockets: 2,
      implicits: ["Can roll Chronomancy modifiers"],
      explicits: ["30% increased Movement Speed", "+85 to maximum Life"],
    });
    expect(detection).toEqual({
      locked_runes: ["Uhtred's Sidereus"],
      locked_socket_count: 1,
      replaceable_sockets: 1,
    });

    // Deduplicates when both Rune: line and mod text are present
    const dedup = detectSocketBoundRunesOnItem({
      runes: ["Rune: Uhtred's Sidereus"],
      sockets: 2,
      implicits: ["Can roll Chronomancy modifiers"],
      raw: "Sockets: S S\nRune: Uhtred's Sidereus\n{enchant}{rune}Can roll Chronomancy modifiers",
    });
    expect(dedup).toEqual({
      locked_runes: ["Uhtred's Sidereus"],
      locked_socket_count: 1,
      replaceable_sockets: 1,
    });

    // compareRunes skips multi-socket combo replacement and warns even when Rune: line is omitted
    const glyphBootsXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="94"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Glyph League
Warlord Greaves
Sockets: S S
Implicits: 1
{enchant}{rune}Can roll Chronomancy modifiers
30% increased Movement Speed
+85 to maximum Life</Item>
        <ItemSet id="1"><Slot name="Boots" itemId="1"/></ItemSet>
      </Items>
    </PathOfBuilding2>`;

    vi.spyOn(engine, "resolveEngine").mockReturnValue({ mode: "local", luajit: "luajit", src: "." });
    const runOpSpy = vi.spyOn(engine, "runOp").mockResolvedValue({
      base: { dps: 100_000, ehp: 25_000, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
      empty_base: { dps: 100_000, ehp: 25_000, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
      socket_count: 2,
      has_bound_rune: false, // Even if PoB engine misses Uhtred's Sidereus!
      item_locked: false,
      runes: [
        {
          name: "Desert Rune",
          stats: { dps: 102_000, ehp: 25_500, fire: 75, cold: 75, lightning: 75, chaos: 75, spirit: 100 },
        },
      ],
    });

    const cmp = await compareRunes({ code_or_xml: glyphBootsXml, slot: "boots", execute: false, limit: 10 });
    expect(runOpSpy).toHaveBeenCalledTimes(1); // combo overwrite pass skipped!
    expect(cmp.best_damage_set).toBeUndefined();
    expect(cmp.warnings.some((w) => /Uhtred's Sidereus/i.test(w) && /1 replaceable socket/i.test(w))).toBe(true);
  });

  it("gates Bonded: lines by ascendancy/Wisdom of the Maji in isBondedActiveForBuild and compareRunes", async () => {
    expect(isBondedModLine("{enchant}{rune}Bonded: 20% increased Armour Break")).toBe(true);
    expect(isBondedModLine("Bonded: +15% to Fire Resistance")).toBe(true);
    expect(isBondedModLine("20% increased Armour Break")).toBe(false);

    expect(isBondedActiveForBuild({ ascendancy: "Master at Arms", passiveNodeIds: [], items: [], customMods: [] })).toBe(false);
    expect(isBondedActiveForBuild({ ascendancy: "Deadeye", passiveNodeIds: [], items: [], customMods: [] })).toBe(false);
    expect(isBondedActiveForBuild({ ascendancy: "Shaman", passiveNodeIds: [], items: [], customMods: [] })).toBe(true);
    expect(isBondedActiveForBuild({ ascendancy: "Master at Arms", passiveNodeIds: [WISDOM_OF_THE_MAJI_NODE_ID], items: [], customMods: [] })).toBe(true);
    // Fox Idol item-local line must NOT enable global Bonded
    expect(
      isBondedActiveForBuild({
        ascendancy: "Master at Arms",
        passiveNodeIds: [],
        items: [
          {
            slot: "Body Armour",
            name: "Test Chest",
            base: "Vaal Regalia",
            rarity: "rare",
            raw: "",
            implicits: ["Other Idols socketed in this item gain the benefits of their Bonded modifiers"],
            explicits: [],
          },
        ],
        customMods: [],
      }),
    ).toBe(false);

    const nonShamanXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="94"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Test Bow
Gemini Bow
Physical Dmg: 200-300
Implicits: 1
{enchant}{rune}Bonded: Gain 30% of Damage as Extra Fire Damage
100% increased Physical Damage</Item>
        <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
      </Items>
    </PathOfBuilding2>`;

    const cmpNonShaman = await compareRunes({ code_or_xml: nonShamanXml, slot: "bow", execute: false, limit: 10 });
    expect(cmpNonShaman.bonded_active).toBe(false);
    // Inactive Bonded: extra fire line must NOT inflate existing_extra_ele_pct
    expect(cmpNonShaman.model_assumptions.existing_extra_ele_pct).toBe(0);

    const shamanXml = nonShamanXml.replace(
      'className="Duelist" ascendClassName="Master at Arms"',
      'className="Druid" ascendClassName="Shaman"',
    );
    const cmpShaman = await compareRunes({ code_or_xml: shamanXml, slot: "bow", execute: false, limit: 10 });
    expect(cmpShaman.bonded_active).toBe(true);
    expect(cmpShaman.model_assumptions.existing_extra_ele_pct).toBe(30);
  });
});
