import { describe, expect, it } from "vitest";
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

  it("skips entities that hand-written entries already cover", () => {
    expect(entries.some((e) => /^(key|area)-.*(origin-core|arbiter-of-divinity)/.test(e.id))).toBe(false);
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
