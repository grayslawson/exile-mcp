import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadEmotionsPack10 } from "../data/gamedata.js";
import { planAmuletAnoint } from "./anoint.js";
import { resolveEngine, runOp, shutdownEngine } from "./engine.js";

/** A real level 92 Ice Shot Deadeye whose amulet is anointed with Honed Blade. */
const ICE_SHOT = readFileSync(resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-ice-shot-lvl92.xml"), "utf8");

describe("poe2_anoint_plan Amulet Anoint & Liquid Emotion optimizer", () => {
  it("evaluates emotions-1.0.json recipes, tags recipe provenance, builds Trade2 URLs, and uses live poe2scout prices", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/poe2") || url.includes("poe2scout")) {
        return new Response(
          JSON.stringify({
            Items: [
              { Text: "Divine Orb", CurrentPrice: 150 },
              { Text: "Diluted Liquid Ire", CurrentPrice: 2 },
              { Text: "Liquid Paranoia", CurrentPrice: 10 },
              { Text: "Concentrated Liquid Fear", CurrentPrice: 80 },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("[]", { status: 404 });
    };

    const res = await planAmuletAnoint(
      {
        focus: "balanced",
        limit: 8,
      },
      { fetchImpl: mockFetch },
    );

    expect(res.price_source).toBe("poe2scout");
    expect(res.ex_per_div).toBe(150);
    expect(res.recommendations).toHaveLength(8);
    expect(res.recommendations[0]!.recipe).toHaveLength(3);
    expect(res.recommendations[0]!.recipe_provenance).toMatch(/^(confirmed_1_0|inherited_from_0_5_verify_in_game)$/);
    expect(res.recommendations[0]!.trade_url).toContain("pathofexile.com/trade2/search/poe2/");
    expect(res.recommendations[0]!.total_cost_ex).toBeGreaterThan(0);

    // Offline fallback mode
    const offline = await planAmuletAnoint({ focus: "dps", execute: false, limit: 5 });
    expect(offline.price_source).toBe("offline_tier_fallback");
    expect(offline.recommendations).toHaveLength(5);
  });
});

describe("anoint candidates without a calc engine", () => {
  it("lists unallocated Notables by cost with no DPS or EHP numbers", async () => {
    const res = await planAmuletAnoint(
      { code_or_xml: ICE_SHOT, execute: false, limit: 25 },
      { env: { EXILE_MCP_POB_SRC: resolve(tmpdir(), "no-pob-here") } },
    );
    expect(res.calculation).toBe("candidates_only");
    expect(res.warnings.join(" ")).toMatch(/No DPS\/EHP numbers/);
    expect(res.recommendations).toHaveLength(25);
    expect(res.recommendations.map((c) => c.name)).not.toContain("Honed Blade");
    for (const c of res.recommendations) {
      expect([c.estimated_dps_pct, c.estimated_ehp_pct, c.combined_score, c.efficiency_per_100_ex]).toEqual([null, null, null, null]);
    }
    const costs = res.recommendations.map((c) => c.total_cost_ex);
    expect(costs).toEqual([...costs].sort((a, b) => a - b));
  });
});

// Needs LuaJIT and Path of Building (EXILE_MCP_POB_SRC, or the Windows install); CI has neither, so it is skipped there.
describe.runIf(resolveEngine().mode === "local")("anoint ranking with Path of Building", () => {
  afterAll(() => shutdownEngine());
  // Every stat on these is about minions, maces, totems, warcries or spells: nothing an Ice Shot bow build uses.
  const irrelevant = loadEmotionsPack10()
    .notables.filter((n) => n.stats.every((s) => /Minion|Mace|Totem|Warcr|Spell/i.test(s)))
    .map((n) => n.name);

  it("shows no gain for Notables the build cannot use", { timeout: 180_000 }, async () => {
    expect(irrelevant.length).toBeGreaterThan(30);
    const raw = await runOp<{ base: { dps: number; ehp: number }; nodes: Array<{ name: string; stats: { dps: number; ehp: number } }> }>(
      "anoints",
      ICE_SHOT,
      { names: irrelevant },
    );
    // A recipe can name a Notable PoB's tree lacks, so allow a couple to be missing.
    expect(raw.nodes.length).toBeGreaterThan(irrelevant.length - 3);
    for (const n of raw.nodes) {
      expect(n.stats.dps, n.name).toBeLessThanOrEqual(raw.base.dps);
      expect(n.stats.ehp, n.name).toBeLessThanOrEqual(raw.base.ehp * 1.001);
    }
  });

  it("recommends only Notables that beat the current anoint", { timeout: 180_000 }, async () => {
    const res = await planAmuletAnoint({ code_or_xml: ICE_SHOT, execute: false, focus: "ehp", limit: 25 });
    expect(res.calculation).toBe("pob");
    expect(res.main_skill).toBe("Ice Shot");
    expect(res.build!.current_anoint).toBe("Honed Blade");
    expect(res.recommendations[0]!.name).toBe("Careful Consideration");
    expect(res.recommendations[0]!.estimated_ehp_pct).toBeGreaterThan(10);
    // Net of giving up Honed Blade, so it costs damage.
    expect(res.recommendations[0]!.estimated_dps_pct).toBeLessThan(0);
    for (const c of res.recommendations) {
      expect(c.combined_score, c.name).toBeGreaterThan(0);
      expect(irrelevant).not.toContain(c.name);
    }
  });

  it("evaluates Raven-Touched Helmet 2nd anoint additively via PoB without replacing Amulet anoint", { timeout: 180_000 }, async () => {
    const xmlWithZarokh = ICE_SHOT
      .replace(/\{enchant\}Allocates Honed Blade/, "{enchant}Allocates Zarokh's Gift")
      .replace(
        /(<Item id="19">[\s\S]*?Implicits:\s*)(\d+)/,
        (_m, prefix: string, impCount: string) => `${prefix}${Number(impCount) + 1}\n{enchant}{rune}Raven-Touched`,
      );
    const prices = {
      "diluted liquid ire": 1,
      "diluted liquid guilt": 1,
      "liquid envy": 1,
      "diluted liquid greed": 500,
      "liquid paranoia": 500,
      "liquid disgust": 500,
      "liquid despair": 500,
      "concentrated liquid fear": 500,
      "concentrated liquid suffering": 500,
      "concentrated liquid isolation": 500,
      "potent liquid melancholy": 500,
      "potent liquid ferocity": 500,
      "potent liquid contempt": 500,
    };
    const res = await planAmuletAnoint({
      code_or_xml: xmlWithZarokh,
      execute: false,
      emotion_prices_override: prices,
      budget_ex: 10,
      focus: "ehp",
      limit: 10,
    });
    expect(res.build?.current_anoint).toBe("Zarokh's Gift");
    expect(res.build?.raven_touched_helmet).toBe(true);
    expect(res.anoint_mode).toBe("helmet_second_anoint");
    expect(res.target_slot).toBe("Helmet");
    expect(res.calculation).toBe("pob");
    expect(res.recommendations.map((r) => r.name)).not.toContain("Zarokh's Gift");
    expect(res.warnings.join(" ")).toMatch(/additive 2nd Helmet anoint/i);
  });
});

describe("Cradle of Blood / missing Mana Flask filtering and Raven-Touched Helmet 2nd anoint", () => {
  const NO_POB_ENV = { env: { EXILE_MCP_POB_SRC: resolve(tmpdir(), "no-pob-here") } };

  // Prices that make Fortified Flask (Guilt + Ire + Envy) and Zarokh's Gift cheap so they would always appear near the top.
  const cheapFortifiedPrices: Record<string, number> = {
    "diluted liquid guilt": 0.1,
    "diluted liquid ire": 0.1,
    "liquid envy": 0.1,
    "diluted liquid greed": 500,
    "liquid paranoia": 500,
    "liquid disgust": 500,
    "liquid despair": 500,
    "concentrated liquid fear": 500,
    "concentrated liquid suffering": 500,
    "concentrated liquid isolation": 500,
    "potent liquid melancholy": 500,
    "potent liquid ferocity": 500,
    "potent liquid contempt": 500,
  };

  function makeBuildXml(opts: {
    amuletAnoint?: string;
    helmetRavenTouched?: boolean;
    helmetAnoint?: string;
    flask1?: string;
    flask2?: string;
  }): string {
    const items: string[] = [];
    const slots: string[] = [];
    let nextId = 1;

    const addItem = (slot: string, body: string) => {
      const id = nextId++;
      items.push(`<Item id="${id}">${body}</Item>`);
      slots.push(`<Slot name="${slot}" itemId="${id}"/>`);
    };

    const amImps = opts.amuletAnoint ? [`{enchant}Allocates ${opts.amuletAnoint}`] : [];
    addItem(
      "Amulet",
      `Rarity: RARE\nTest Amulet\nGold Amulet\nImplicits: ${amImps.length}\n${amImps.join("\n")}\n+50 to maximum Life`,
    );

    const helmImps: string[] = [];
    if (opts.helmetRavenTouched) helmImps.push("{enchant}{rune}Raven-Touched");
    if (opts.helmetAnoint) helmImps.push(`{enchant}Allocates ${opts.helmetAnoint}`);
    addItem(
      "Helmet",
      `Rarity: RARE\nTest Helm\nKamasa Tiara\n${opts.helmetRavenTouched ? "Rune: Raven-Touched Shard\n" : ""}Implicits: ${helmImps.length}\n${helmImps.join("\n")}\n+60 to maximum Energy Shield`,
    );

    if (opts.flask1) addItem("Flask 1", opts.flask1);
    if (opts.flask2) addItem("Flask 2", opts.flask2);

    return `<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Blood Mage" level="94"/>
      <Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" ascendClassId="1" nodes=""/></Tree>
      <Items activeItemSet="1">
        ${items.join("\n")}
        <ItemSet id="1">${slots.join("\n")}</ItemSet>
      </Items>
    </PathOfBuilding2>`;
  }

  it("filters out Fortified Flask and other Mana-Flask-dependent anoints when Cradle of Blood is equipped", async () => {
    const xml = makeBuildXml({
      flask1: "Rarity: MAGIC\nUltimate Life Flask\nImplicits: 0",
      flask2: "Rarity: UNIQUE\nCradle of Blood\nAnemic Flask\nImplicits: 0\nNo Mana Recovery",
    });
    const res = await planAmuletAnoint(
      {
        code_or_xml: xml,
        execute: false,
        emotion_prices_override: cheapFortifiedPrices,
        budget_ex: 1,
        limit: 25,
      },
      NO_POB_ENV,
    );
    const names = res.recommendations.map((r) => r.name);
    expect(names).not.toContain("Fortified Flask");
    expect(res.warnings.join(" ")).toMatch(/Cradle of Blood/i);
    expect(res.warnings.join(" ")).toMatch(/Fortified Flask/i);
  });

  it("filters out Fortified Flask when no Mana Flask is equipped, but keeps it when a Mana Flask is equipped", async () => {
    const noManaXml = makeBuildXml({
      flask1: "Rarity: MAGIC\nUltimate Life Flask\nImplicits: 0",
    });
    const resNoMana = await planAmuletAnoint(
      {
        code_or_xml: noManaXml,
        execute: false,
        emotion_prices_override: cheapFortifiedPrices,
        budget_ex: 1,
        limit: 25,
      },
      NO_POB_ENV,
    );
    expect(resNoMana.recommendations.map((r) => r.name)).not.toContain("Fortified Flask");
    expect(resNoMana.warnings.join(" ")).toMatch(/no Mana Flask is equipped/i);

    const withManaXml = makeBuildXml({
      flask1: "Rarity: MAGIC\nUltimate Life Flask\nImplicits: 0",
      flask2: "Rarity: MAGIC\nSubstantial Ultimate Mana Flask of the Surgeon\nImplicits: 0",
    });
    const resWithMana = await planAmuletAnoint(
      {
        code_or_xml: withManaXml,
        execute: false,
        emotion_prices_override: cheapFortifiedPrices,
        budget_ex: 1,
        limit: 25,
      },
      NO_POB_ENV,
    );
    expect(resWithMana.recommendations.map((r) => r.name)).toContain("Fortified Flask");
  });

  it("warns when the current anoint itself depends on a Mana Flask with Cradle of Blood equipped", async () => {
    const xml = makeBuildXml({
      amuletAnoint: "Fortified Flask",
      flask2: "Rarity: UNIQUE\nCradle of Blood\nAnemic Flask\nImplicits: 0\nNo Mana Recovery",
    });
    const res = await planAmuletAnoint({ code_or_xml: xml, execute: false, limit: 5 }, NO_POB_ENV);
    expect(res.warnings.join(" ")).toMatch(/Current anoint "Fortified Flask" depends on using a Mana Flask/i);
  });

  it("detects Raven-Touched Helmet 2nd Anoint mode, preserves Amulet anoint, and excludes it from candidates", async () => {
    const zarokh = loadEmotionsPack10().notables.find((n) => /zarokh/i.test(n.name));
    const amuletAnointName = zarokh?.name ?? "Honed Blade";
    const xml = makeBuildXml({
      amuletAnoint: amuletAnointName,
      helmetRavenTouched: true,
      flask1: "Rarity: MAGIC\nUltimate Mana Flask\nImplicits: 0",
    });
    const res = await planAmuletAnoint(
      {
        code_or_xml: xml,
        execute: false,
        limit: 25,
      },
      NO_POB_ENV,
    );
    expect(res.anoint_mode).toBe("helmet_second_anoint");
    expect(res.target_slot).toBe("Helmet");
    expect(res.build?.current_anoint).toBe(amuletAnointName);
    expect(res.build?.helmet_anoint).toBeNull();
    expect(res.build?.raven_touched_helmet).toBe(true);
    expect(res.recommendations.map((r) => r.name)).not.toContain(amuletAnointName);
    expect(res.warnings.join(" ")).toMatch(/additive 2nd Helmet anoint/i);
    expect(res.warnings.join(" ")).toContain(amuletAnointName);
  });

  it("does not stay in helmet_second_anoint mode when the Helmet already has an anoint, and excludes both anoints", async () => {
    const xml = makeBuildXml({
      amuletAnoint: "Honed Blade",
      helmetRavenTouched: true,
      helmetAnoint: "Fortified Flask",
      flask1: "Rarity: MAGIC\nUltimate Mana Flask\nImplicits: 0",
    });
    const res = await planAmuletAnoint(
      {
        code_or_xml: xml,
        execute: false,
        emotion_prices_override: cheapFortifiedPrices,
        budget_ex: 1,
        limit: 25,
      },
      NO_POB_ENV,
    );
    expect(res.anoint_mode).toBe("amulet");
    expect(res.target_slot).toBe("Amulet");
    expect(res.build?.current_anoint).toBe("Honed Blade");
    expect(res.build?.helmet_anoint).toBe("Fortified Flask");
    expect(res.recommendations.map((r) => r.name)).not.toContain("Honed Blade");
    expect(res.recommendations.map((r) => r.name)).not.toContain("Fortified Flask");
    expect(res.warnings.join(" ")).toMatch(/target_slot: "Helmet"/i);
  });

  it("supports explicit target_slot: 'Helmet' to evaluate replacing an existing Raven-Touched Helmet anoint", async () => {
    const xml = makeBuildXml({
      amuletAnoint: "Honed Blade",
      helmetRavenTouched: true,
      helmetAnoint: "Fortified Flask",
      flask1: "Rarity: MAGIC\nUltimate Mana Flask\nImplicits: 0",
    });
    const res = await planAmuletAnoint(
      {
        code_or_xml: xml,
        target_slot: "Helmet",
        execute: false,
        emotion_prices_override: cheapFortifiedPrices,
        budget_ex: 1,
        limit: 25,
      },
      NO_POB_ENV,
    );
    expect(res.anoint_mode).toBe("helmet_second_anoint");
    expect(res.target_slot).toBe("Helmet");
    expect(res.recommendations.map((r) => r.name)).not.toContain("Honed Blade");
    expect(res.recommendations.map((r) => r.name)).not.toContain("Fortified Flask");
    expect(res.warnings.join(" ")).toMatch(/replacing "Fortified Flask"/i);
    if (res.recommendations.length > 0) {
      expect(res.recommendations[0]!.trade_url).toContain("armour.helmet");
    }
  });
});
