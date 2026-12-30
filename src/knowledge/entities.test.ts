import { describe, expect, it } from "vitest";
import {
  lookupEntity,
  normalizeEntityKind,
  type EntityLookupInput,
} from "./entities.js";
import { KnowledgeQueryError } from "./search.js";

const baseInput: EntityLookupInput = { kind: "base", query: "wand" };

describe("lookupEntity (bases)", () => {
  it("matches a base by name and returns packed fields", () => {
    const out = lookupEntity({ kind: "base", query: "adherent bow" });
    expect(out.kind).toBe("base");
    expect(out.count).toBe(1);
    expect(out.results[0]).toMatchObject({
      name: "Adherent Bow",
      class: "Bow",
      level: 59,
      weapon: [35, 59, 833, 500],
    });
  });

  it("token AND-matches across name and class", () => {
    const out = lookupEntity({ kind: "base", query: "absent amulet" });
    expect(out.results.map((r) => r.name)).toEqual(["Absent Amulet"]);
  });

  it("filters by ilvl (max drop level)", () => {
    const capped = lookupEntity({ ...baseInput, ilvl: 33 });
    expect(capped.results.map((r) => r.name)).toContain("Acrid Wand");
    const tooLow = lookupEntity({ ...baseInput, ilvl: 32 });
    expect(tooLow.results.map((r) => r.name)).not.toContain("Acrid Wand");
    expect(tooLow.results.map((r) => r.name)).not.toContain("Absent Amulet");
  });

  it("respects limit", () => {
    const out = lookupEntity({ kind: "base", query: "amulet", limit: 1 });
    expect(out.count).toBe(1);
    expect(out.results.length).toBe(1);
    expect(out.total).toBeGreaterThanOrEqual(out.count);
  });
});

describe("lookupEntity (uniques)", () => {
  it("matches a unique by name", () => {
    const out = lookupEntity({ kind: "unique", query: "adonia" });
    expect(out.count).toBe(1);
    expect(out.results[0]).toMatchObject({
      name: "Adonia's Ego",
      kind: "unique",
    });
    expect(Array.isArray(out.results[0].mods)).toBe(true);
  });

  it("matches multi-word queries", () => {
    const out = lookupEntity({ kind: "unique", query: "ab aeterno" });
    expect(out.results.map((r) => r.name)).toEqual(["Ab Aeterno"]);
  });

  it("filters by ilvl (required level)", () => {
    const out = lookupEntity({ kind: "unique", query: "ring", ilvl: 40 });
    expect(out.results.every((r) => (r.level ?? 0) <= 40)).toBe(true);
  });
});

describe("lookupEntity (gems)", () => {
  it("matches an active gem", () => {
    const out = lookupEntity({ kind: "gem", query: "abyssal apparition" });
    expect(out.count).toBe(1);
    expect(out.results[0]).toMatchObject({
      name: "Abyssal Apparition",
      type: "active",
      tags: ["spell", "trigger"],
    });
  });

  it("matches support gems by tag", () => {
    const out = lookupEntity({ kind: "gem", query: "support remnant" });
    expect(out.results.length).toBeGreaterThanOrEqual(1);
    expect(out.results.some((r) => r.name === "Abundant Remnants I")).toBe(
      true,
    );
    expect(out.results.every((r) => r.tags.includes("support"))).toBe(true);
  });
});

describe("lookupEntity (mods)", () => {
  it("requires base_type", () => {
    expect(() =>
      lookupEntity({ kind: "mod", query: "dexterity" }),
    ).toThrow(KnowledgeQueryError);
  });

  it("returns mod tiers for a class, filtered by side and ilvl", () => {
    const input: EntityLookupInput = {
      kind: "mod",
      base_type: "Body Armours (DEX)",
      query: "dexterity",
      side: "suffix",
    };
    const out = lookupEntity(input);
    expect(out.count).toBeGreaterThan(0);
    expect(out.results[0]).toMatchObject({
      kind: "mod",
      id: "Dexterity8",
      side: "suffix",
      tier: 1,
      text: "Dexterity8 Dexterity +# to Dexterity",
    });
    expect(out.results.every((r) => r.side === "suffix")).toBe(true);

    const capped = lookupEntity({
      ...input,
      ilvl: 70,
    });
    expect(capped.results.every((r) => r.ilvl <= 70)).toBe(true);
    expect(capped.count).toBeLessThanOrEqual(out.count);
  });

  it("respects limit", () => {
    const out = lookupEntity({
      kind: "mod",
      base_type: "Body Armours (DEX)",
      query: "dexterity",
      limit: 1,
    });
    expect(out.count).toBe(1);
  });
});

describe("lookupEntity errors", () => {
  it("rejects empty queries", () => {
    expect(() => lookupEntity({ kind: "unique", query: "  " })).toThrow(
      KnowledgeQueryError,
    );
  });

  it("rejects unknown kind", () => {
    expect(() =>
      lookupEntity({ kind: "flask_recipe" as any, query: "ring" }),
    ).toThrow(KnowledgeQueryError);
    expect(() =>
      lookupEntity({ kind: "flask_recipe" as any, query: "ring" }),
    ).toThrow(/base, unique, gem, mod, rune, catalyst, or all/);
  });

  it("throws instead of returning an arbitrary slice on no match", () => {
    expect(() =>
      lookupEntity({ kind: "unique", query: "__definitely_not_an_item__" }),
    ).toThrow(KnowledgeQueryError);
    expect(() =>
      lookupEntity({ kind: "base", query: "__definitely_not_a_base__" }),
    ).toThrow(KnowledgeQueryError);
    expect(() =>
      lookupEntity({ kind: "gem", query: "__definitely_not_a_gem__" }),
    ).toThrow(KnowledgeQueryError);
    expect(() =>
      lookupEntity({ kind: "all", query: "__definitely_not_anything__" }),
    ).toThrow(/base_type/);
  });

  it("adds actionable cross-kind, essence, and mechanic hints on misses", () => {
    expect(() =>
      lookupEntity({ kind: "gem", query: "Chaos Inoculation" }),
    ).toThrow(/poe2_explain_mechanic.*Chaos Inoculation/i);
    expect(() =>
      lookupEntity({ kind: "gem", query: "Adonia's Ego" }),
    ).toThrow(/Did you mean kind "unique"/i);
    expect(() =>
      lookupEntity({ kind: "unique", query: "Adherent Bow" }),
    ).toThrow(/Did you mean kind "base"/i);
    expect(() =>
      lookupEntity({ kind: "gem", query: "Lesser Essence of Electricity" }),
    ).toThrow(/poe2_search_knowledge.*Lesser Essence of Electricity/i);
  });
});

describe("normalizeEntityKind and aliases", () => {
  it("normalizes plurals, whitespace, case, and common LLM synonyms", () => {
    expect(normalizeEntityKind("BASE")).toBe("base");
    expect(normalizeEntityKind("  bases  ")).toBe("base");
    expect(normalizeEntityKind("base_item")).toBe("base");
    expect(normalizeEntityKind("base-type")).toBe("base");
    expect(normalizeEntityKind("basetype")).toBe("base");
    expect(normalizeEntityKind("item")).toBe("base");
    expect(normalizeEntityKind("item_base")).toBe("base");

    expect(normalizeEntityKind("uniques")).toBe("unique");
    expect(normalizeEntityKind("Unique Item")).toBe("unique");

    expect(normalizeEntityKind("gems")).toBe("gem");
    expect(normalizeEntityKind("skill")).toBe("gem");
    expect(normalizeEntityKind("skills")).toBe("gem");
    expect(normalizeEntityKind("support")).toBe("gem");
    expect(normalizeEntityKind("supports")).toBe("gem");
    expect(normalizeEntityKind("support_gem")).toBe("gem");
    expect(normalizeEntityKind("skill_gem")).toBe("gem");
    expect(normalizeEntityKind("active_gem")).toBe("gem");

    expect(normalizeEntityKind("mods")).toBe("mod");
    expect(normalizeEntityKind("modifier")).toBe("mod");
    expect(normalizeEntityKind("modifiers")).toBe("mod");
    expect(normalizeEntityKind("affix")).toBe("mod");
    expect(normalizeEntityKind("affixes")).toBe("mod");
    expect(normalizeEntityKind("stat")).toBe("mod");
    expect(normalizeEntityKind("stats")).toBe("mod");

    expect(normalizeEntityKind("rune")).toBe("rune");
    expect(normalizeEntityKind("runes")).toBe("rune");
    expect(normalizeEntityKind("augment")).toBe("rune");
    expect(normalizeEntityKind("augments")).toBe("rune");
    expect(normalizeEntityKind("idol")).toBe("rune");
    expect(normalizeEntityKind("idols")).toBe("rune");
    expect(normalizeEntityKind("soul_core")).toBe("rune");
    expect(normalizeEntityKind("soul_cores")).toBe("rune");
    expect(normalizeEntityKind("soul core")).toBe("rune");
    expect(normalizeEntityKind("talisman")).toBe("rune");
    expect(normalizeEntityKind("talismans")).toBe("rune");

    expect(normalizeEntityKind("catalyst")).toBe("catalyst");
    expect(normalizeEntityKind("catalysts")).toBe("catalyst");
  });

  it("maps omitted, empty, all, and any to 'all'", () => {
    expect(normalizeEntityKind(undefined)).toBe("all");
    expect(normalizeEntityKind(null)).toBe("all");
    expect(normalizeEntityKind("")).toBe("all");
    expect(normalizeEntityKind("   ")).toBe("all");
    expect(normalizeEntityKind("all")).toBe("all");
    expect(normalizeEntityKind("ANY")).toBe("all");
  });

  it("returns undefined for genuinely unrecognized or non-string kinds", () => {
    expect(normalizeEntityKind("flask_recipe")).toBeUndefined();
    expect(normalizeEntityKind(123)).toBeUndefined();
    expect(normalizeEntityKind({})).toBeUndefined();
  });

  it("supports alias lookups end-to-end", () => {
    const out = lookupEntity({ kind: "item" as any, query: "adherent bow" });
    expect(out.kind).toBe("base");
    expect(out.results[0].name).toBe("Adherent Bow");

    const gemOut = lookupEntity({
      kind: "active_gem" as any,
      query: "abyssal apparition",
    });
    expect(gemOut.kind).toBe("gem");
    expect(gemOut.results[0].name).toBe("Abyssal Apparition");

    const modOut = lookupEntity({
      kind: "affixes" as any,
      base_type: "Body Armours (DEX)",
      query: "dexterity",
      side: "suffix",
      limit: 1,
    });
    expect(modOut.kind).toBe("mod");
    expect(modOut.count).toBe(1);
  });

  it("searches across base, unique, and gem when kind is omitted or 'all'", () => {
    const out = lookupEntity({ query: "ring", limit: 50 });
    expect(out.kind).toBe("all");
    const kinds = new Set(out.results.map((r) => r.kind));
    expect(kinds.has("base") || kinds.has("unique")).toBe(true);
    expect(out.count).toBeGreaterThan(0);

    const withMod = lookupEntity({
      kind: "all",
      base_type: "Body Armours (DEX)",
      query: "dexterity",
      limit: 20,
    });
    expect(withMod.kind).toBe("all");
    expect(withMod.results.some((r) => r.kind === "mod")).toBe(true);
    expect(withMod.provenance).toContain("mod-pools-1.0.json.gz");
  });
});

describe("lookupEntity (runes, idols, soul cores & catalysts)", () => {
  it("finds Bat Idol via kind 'all' and 'idol' alias with exact slot stats", () => {
    const outAll = lookupEntity({ query: "Bat Idol" });
    expect(outAll.kind).toBe("all");
    expect(outAll.results.some((r) => r.kind === "rune" && r.name === "Bat Idol")).toBe(true);
    expect(outAll.provenance).toContain("runes-1.0.json");

    const outAlias = lookupEntity({ kind: "idol" as any, query: "Bat Idol" });
    expect(outAlias.kind).toBe("rune");
    expect(outAlias.count).toBe(1);
    expect(outAlias.results[0]).toMatchObject({
      kind: "rune",
      name: "Bat Idol",
      type: "Idol",
      limit: 1,
      levelReq: 50,
    });
    const bat = outAlias.results[0];
    if (bat.kind === "rune") {
      expect(bat.slots).toEqual(expect.arrayContaining(["boots", "sceptre"]));
      expect(bat.statsBySlot.boots?.join(" ")).toMatch(/Blood Ground/i);
      expect(bat.statsBySlot.sceptre?.join(" ")).toMatch(/Minions Leech/i);
    }
  });

  it("finds socket-bound Runeforged and Conquerors runes and Soul Cores", () => {
    const uhtred = lookupEntity({ query: "Uhtred's Sidereus" });
    expect(uhtred.results[0]).toMatchObject({
      kind: "rune",
      name: "Uhtred's Sidereus",
      type: "Rune",
      slots: ["boots"],
      limit: 1,
      isSocketBound: true,
    });
    if (uhtred.results[0]?.kind === "rune") {
      expect(uhtred.results[0].statsBySlot.boots).toContain("Can roll Chronomancy modifiers");
    }

    const uhtredNoApostrophe = lookupEntity({ kind: "rune", query: "Uhtreds Sidereus" });
    expect(uhtredNoApostrophe.results[0]).toMatchObject({
      kind: "rune",
      name: "Uhtred's Sidereus",
    });

    const sirrius = lookupEntity({ kind: "idols" as any, query: "Idol of Sirrius" });
    expect(sirrius.results[0]).toMatchObject({
      kind: "rune",
      name: "Idol of Sirrius",
      type: "Idol",
    });

    const tacati = lookupEntity({ kind: "soul_core" as any, query: "Soul Core of Tacati" });
    expect(tacati.results[0]).toMatchObject({
      kind: "rune",
      name: "Soul Core of Tacati",
      type: "SoulCore",
    });

    const serle = lookupEntity({ kind: "augment" as any, query: "Serle's Triumph" });
    expect(serle.results[0]).toMatchObject({
      kind: "rune",
      name: "Serle's Triumph",
      isSocketBound: true,
      limit: 1,
    });

    const cadigan = lookupEntity({ kind: "runes" as any, query: "Cadigan's Epiphany" });
    expect(cadigan.results[0]).toMatchObject({
      kind: "rune",
      name: "Cadigan's Epiphany",
      isSocketBound: true,
      limit: 1,
    });
  });

  it("finds all 12 real Breach Catalysts by canonical name and natural aliases", () => {
    const cases: Array<[string, string]> = [
      ["Chaos Catalyst", "Chayula's Catalyst"],
      ["Life Catalyst", "Flesh Catalyst"],
      ["Mana Catalyst", "Neural Catalyst"],
      ["Defence Catalyst", "Carapace Catalyst"],
      ["Defense Catalyst", "Carapace Catalyst"],
      ["Physical Catalyst", "Uul-Netol's Catalyst"],
      ["Fire Catalyst", "Xoph's Catalyst"],
      ["Cold Catalyst", "Tul's Catalyst"],
      ["Lightning Catalyst", "Esh's Catalyst"],
      ["Attack Catalyst", "Reaver Catalyst"],
      ["Caster Catalyst", "Sibilant Catalyst"],
      ["Speed Catalyst", "Skittering Catalyst"],
      ["Attribute Catalyst", "Adaptive Catalyst"],
      ["Chayula's Catalyst", "Chayula's Catalyst"],
      ["Uul-Netol's Catalyst", "Uul-Netol's Catalyst"],
      ["Flesh Catalyst", "Flesh Catalyst"],
    ];

    for (const [query, expectedName] of cases) {
      const out = lookupEntity({ query });
      expect(
        out.results.some((r) => r.kind === "catalyst" && r.name === expectedName),
        `query "${query}" should match ${expectedName}`,
      ).toBe(true);
    }

    const chaos = lookupEntity({ query: "Chaos Catalyst" });
    expect(chaos.provenance).toContain("Breach Catalyst");
    expect(chaos.results[0]).toMatchObject({
      kind: "catalyst",
      id: "chayula",
      name: "Chayula's Catalyst",
      modifierLabel: "Chaos Modifiers",
      tags: ["chaos"],
    });

    const allCats = lookupEntity({ kind: "catalysts" as any, query: "catalyst" });
    expect(allCats.count).toBe(12);
    expect(allCats.total).toBe(12);
  });

  it("adds rune and catalyst cross-kind miss hints", () => {
    expect(() => lookupEntity({ kind: "unique", query: "Bat Idol" })).toThrow(
      /Did you mean kind "rune".*Bat Idol/i,
    );
    expect(() => lookupEntity({ kind: "base", query: "Chaos Catalyst" })).toThrow(
      /Did you mean kind "catalyst".*Chayula's Catalyst/i,
    );
  });

  it("supports filtering Runeforged influence mods via lookupEntity(kind: 'mod')", () => {
    const out = lookupEntity({
      kind: "mod",
      base_type: "Fortress Sabatons",
      influence: "chronomancy",
      query: "duration",
    });
    expect(out.count).toBeGreaterThan(0);
    expect(out.results.every((r) => r.kind === "mod" && r.influence === "Chronomancy")).toBe(true);
    expect(out.results.every((r) => r.kind === "mod" && r.required_rune === "Uhtred's Sidereus")).toBe(true);
  });
});
