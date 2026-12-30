import { describe, expect, it } from "vitest";
import { ESSENCE_CATALOG_1_0 } from "../data/essences-1.0.js";
import { POE2_MECHANICS_1_0 } from "../data/mechanics-1.0.js";
import { loadEntitiesPack10 } from "../data/entities.js";
import { buildGeneratedEntries } from "./generated.js";
import { explainMechanic, searchKnowledge } from "./search.js";

const pack = loadEntitiesPack10();

describe("generated knowledge entities", () => {
  const entries = buildGeneratedEntries(pack);
  const byId = new Map(entries.map((e) => [e.id, e]));

  it("is deterministic and never collides with hand-written ids", () => {
    expect(buildGeneratedEntries(pack).map((e) => e.id)).toEqual(entries.map((e) => e.id));
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
    const hand = new Set(POE2_MECHANICS_1_0.map((e) => e.id));
    expect(entries.some((e) => hand.has(e.id))).toBe(false);
    expect(entries.length).toBeGreaterThan(3000);
  });

  it("every entry has sources pinned to the repoe commit and valid links", () => {
    const hand = new Set(POE2_MECHANICS_1_0.map((e) => e.id));
    for (const e of entries) {
      expect(e.sources?.[0]).toContain(pack.source.repoe.commit);
      for (const r of e.related ?? []) expect(byId.has(r.id) || hand.has(r.id), `${e.id} -> ${r.id}`).toBe(true);
    }
  });

  it("links unique -> base, base -> uniques, key item -> boss area", () => {
    const u = byId.get("unique-defiance-of-destiny")!;
    expect(u.related?.[0]).toMatchObject({ id: "base-jade-amulet" });
    expect(byId.get("base-jade-amulet")!.related?.map((r) => r.id)).toContain("unique-defiance-of-destiny");
    const key = byId.get("key-primary-calamity-fragment")!;
    expect(key.related?.[0]?.via).toMatch(/Burning Monolith/);
    expect(key.related?.[0]?.via).toMatch(/Demon Claw/);
  });

  it("suppresses generated entities only on exact topic, exact id, or replacesIds (never keywords/aliases)", () => {
    const essenceIds = new Set(entries.filter((e) => e.category === "essence").map((e) => e.id));
    expect(essenceIds.size).toBe(ESSENCE_CATALOG_1_0.length);
    expect(essenceIds.has("essence-essence-of-the-breach")).toBe(true);

    // Keyword/alias mentions must NOT shadow generated entries.
    const withKeywordMention = buildGeneratedEntries(pack, [
      {
        id: "kw-only-test",
        topic: "Unrelated Topic",
        category: "crafting",
        patch: "1.0.0",
        summary: "Mentions Essence of the Breach only in keywords/aliases.",
        rules: [],
        poe1Traps: [],
        keywords: ["essence of the breach"],
        aliases: ["Mageblood"],
      },
    ]);
    expect(withKeywordMention.some((e) => e.id === "essence-essence-of-the-breach")).toBe(true);
    expect(withKeywordMention.some((e) => e.id === "unique-mageblood")).toBe(true);

    // Exact normalized topic, exact id, and explicit replacesIds DO suppress.
    const withExplicitOverrides = buildGeneratedEntries(pack, [
      {
        id: "unique-mageblood",
        topic: "Custom Mageblood Override",
        category: "crafting",
        patch: "1.0.0",
        summary: "Exact id match.",
        rules: [],
        poe1Traps: [],
        keywords: [],
      },
      {
        id: "custom-topic-override",
        topic: "Essence of the Breach",
        category: "crafting",
        patch: "1.0.0",
        summary: "Exact topic match.",
        rules: [],
        poe1Traps: [],
        keywords: [],
      },
      {
        id: "custom-replaces-override",
        topic: "Explicit Replace Override",
        category: "crafting",
        patch: "1.0.0",
        summary: "Explicit replacesIds match.",
        rules: [],
        poe1Traps: [],
        keywords: [],
        replacesIds: ["key-origin-core"],
      } as (typeof POE2_MECHANICS_1_0)[number] & { replacesIds: string[] },
    ]);
    expect(withExplicitOverrides.some((e) => e.id === "unique-mageblood")).toBe(false);
    expect(withExplicitOverrides.some((e) => e.id === "essence-essence-of-the-breach")).toBe(false);
    expect(withExplicitOverrides.some((e) => e.id === "key-origin-core")).toBe(false);
  });
});

describe("search over generated data", () => {
  it("finds a unique by name, with its base linked", () => {
    const r = searchKnowledge("Astramentis", { limit: 4 });
    expect(r.results[0]?.id).toBe("unique-astramentis");
    expect(r.result_meta?.some((m) => m.confidence === "linked" && m.id === "base-stellar-amulet")).toBe(true);
    expect(explainMechanic("Defiance of Destiny amulet").matched?.id).toBe("unique-defiance-of-destiny");
  });

  it("finds bases and gems and key items", () => {
    expect(searchKnowledge("Rusted Cuirass").results[0]?.id).toBe("base-rusted-cuirass");
    expect(explainMechanic("Abiding Hex").matched?.category).toBe("gem");
    const key = explainMechanic("Primary Calamity Fragment");
    expect(key.matched?.id).toBe("key-primary-calamity-fragment");
    expect(key.related.map((r) => r.id).length).toBeGreaterThanOrEqual(0);
  });

  it("finds PoE2 1.0 essences by exact name and category", () => {
    const search = searchKnowledge("Lesser Essence of Electricity", { limit: 4 });
    expect(search.results[0]?.id).toBe("essence-lesser-essence-of-electricity");
    expect(search.results[0]?.category).toBe("essence");
    const explained = explainMechanic("Lesser Essence of Electricity");
    expect(explained.matched?.id).toBe("essence-lesser-essence-of-electricity");
    expect(explained.matched?.summary).toMatch(/Magic item to Rare/i);
    const rulesText = explained.matched?.rules.join("\n") ?? "";
    expect(rulesText).toMatch(/Bows/);
    expect(rulesText).toMatch(/Adds 1 to \(13-19\) Lightning Damage/i);
    const filtered = searchKnowledge("Electricity", { category: "essence" });
    expect(filtered.results.some((r) => r.id === "essence-lesser-essence-of-electricity")).toBe(true);
  });

  it("resolves Essence of the Breach to its dedicated generated entry without breaking mechanic queries", () => {
    const search = searchKnowledge("Essence of the Breach", { limit: 4 });
    expect(search.results[0]?.id).toBe("essence-essence-of-the-breach");
    expect(search.results[0]?.category).toBe("essence");
    const explained = explainMechanic("Essence of the Breach");
    expect(explained.matched?.id).toBe("essence-essence-of-the-breach");
    expect(explained.matched?.category).toBe("essence");
    expect(explainMechanic("quality cap 50% essence of the breach").matched?.id).toBe(
      "alloys-fluxes-quality-breach-1-0",
    );
  });

  it("keeps hand-written entries first for mechanics and pinnacle bosses", () => {
    expect(explainMechanic("Phya").matched?.id).toBe("matriarch-patriarch-halls-phya-phyx");
    expect(explainMechanic("Origin Core").matched?.id).toBe("arbiter-of-divinity-origin-tower");
    expect(searchKnowledge("bleeding magnitude").results[0]?.category).not.toBe("unique");
  });

  it("filters by a generated category and stays quiet on junk", () => {
    const r = searchKnowledge("Mageblood", { category: "unique" });
    expect(r.results.map((x) => x.id)).toEqual(["unique-mageblood"]);
    expect(searchKnowledge("zzqx flurbo", { category: "gem" }).results).toEqual([]);
    expect(explainMechanic("Voidforge unique attributes").matched).toBeNull();
  });

  it("answers repeatedly and quickly", () => {
    searchKnowledge("warm up");
    const t = performance.now();
    for (let i = 0; i < 40; i++) searchKnowledge(`fire support gem ${i}`);
    expect(performance.now() - t).toBeLessThan(2000);
    expect(searchKnowledge("Mageblood").results.map((x) => x.id)).toEqual(searchKnowledge("Mageblood").results.map((x) => x.id));
  });
});
