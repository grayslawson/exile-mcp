import { describe, expect, it } from "vitest";
import { loadEntitiesPack10 } from "../data/entities.js";
import { POE2_MECHANICS_1_0 } from "../data/mechanics-1.0.js";
import { lookupEntity } from "./entities.js";
import { buildGeneratedEntries } from "./generated.js";
import { checkPoe2Copy } from "./glossary.js";
import { POE2_GUARDRAIL_MECHANICS_1_0 } from "./guardrails.js";
import { explainMechanic, searchKnowledge } from "./search.js";
import {
  filterObtainableSupports,
  isLegacyTierZeroSupport,
  LEGACY_TIER_ZERO_SUPPORTS,
  LIVE_SUPPORT_TIERS,
  validateSupportGemTier,
} from "./supportTiers.js";

const joinedEntryText = (entry: { summary: string; rules: string[]; poe1Traps: string[] } | null | undefined) =>
  entry ? [entry.summary, ...entry.rules, ...entry.poe1Traps].join(" ") : "";

describe("PoE2 1.0 support tier helper (supportTiers.ts)", () => {
  it("flags Tier = 0 legacy/unobtainable supports across casing, US spelling, and 'Support' suffix", () => {
    for (const name of [
      "Armour Break",
      "Armour Break II",
      "Armour Break III",
      "Blindside",
      "armor break iii",
      "Armour Break II Support",
      "blindside support gem",
    ]) {
      expect(isLegacyTierZeroSupport(name), `expected legacy Tier 0: ${name}`).toBe(true);
      const res = validateSupportGemTier(name);
      expect(res.status).toBe("legacy_tier_zero");
      expect(res.tier).toBe(0);
      expect(res.obtainable).toBe(false);
      expect(res.warning).toMatch(/Tier = 0/i);
      expect(res.warning).toMatch(/Uncut Support Gem pool/i);
    }
    expect(LEGACY_TIER_ZERO_SUPPORTS).toHaveLength(4);
  });

  it("reports verified live Tier 1–5 support gems accurately", () => {
    const expected: Record<string, number> = {
      "Short Fuse II": 4,
      "Multishot II": 2,
      "Magnified Area II": 3,
      Maim: 2,
      "Life Leech III": 5,
      "Brutality II": 2,
      Heft: 5,
      "Cooldown Recovery II": 4,
      "Second Wind III": 5,
      "Rapid Attacks II": 4,
      "Efficiency II": 4,
    };
    expect(LIVE_SUPPORT_TIERS).toHaveLength(Object.keys(expected).length);
    for (const [name, tier] of Object.entries(expected)) {
      expect(isLegacyTierZeroSupport(name)).toBe(false);
      const res = validateSupportGemTier(name);
      expect(res.status, name).toBe("live_obtainable");
      expect(res.tier, name).toBe(tier);
      expect(res.obtainable, name).toBe(true);
      expect(res.warning).toBeUndefined();
    }
  });

  it("returns unknown for uncatalogued gems and filters out Tier = 0 gems", () => {
    const unknown = validateSupportGemTier("Some Hypothetical Support");
    expect(unknown.status).toBe("unknown");
    expect(unknown.tier).toBeNull();
    expect(unknown.obtainable).toBeNull();

    const filtered = filterObtainableSupports([
      "Armour Break III",
      "Brutality II",
      "Blindside",
      "Heft",
      "Armour Break",
    ]);
    expect(filtered.allowed).toEqual(["Brutality II", "Heft"]);
    expect(filtered.blocked.map((b) => b.name)).toEqual([
      "Armour Break III",
      "Blindside",
      "Armour Break",
    ]);
  });
});

describe("PoE2 1.0 guardrail knowledge entries", () => {
  it("keeps all guardrail entries free of banned glossary phrasing and with valid links", () => {
    const allIds = new Set([
      ...POE2_MECHANICS_1_0.map((e) => e.id),
      ...POE2_GUARDRAIL_MECHANICS_1_0.map((e) => e.id),
    ]);
    for (const entry of POE2_GUARDRAIL_MECHANICS_1_0) {
      const text = [entry.topic, entry.summary, ...entry.rules, ...entry.poe1Traps].join("\n");
      const check = checkPoe2Copy(text);
      expect(check.issues, `Glossary violation in ${entry.id}: ${JSON.stringify(check.issues)}`).toEqual([]);
      for (const rel of entry.related ?? []) {
        expect(allIds.has(rel.id), `Invalid related link ${entry.id} -> ${rel.id}`).toBe(true);
      }
    }
  });

  it("warns against Tier = 0 legacy supports for 'Armour Break III', 'Armour Break II', and 'Blindside'", () => {
    for (const q of ["Armour Break III", "Armour Break II", "Armour Break Support", "Blindside"]) {
      const s = searchKnowledge(q);
      expect(s.results[0]?.id, `searchKnowledge("${q}")`).toBe("legacy-tier-zero-support-gems-1-0");
      expect(s.coverage_gap).toBeUndefined();

      const e = explainMechanic(q);
      expect(e.matched?.id, `explainMechanic("${q}")`).toBe("legacy-tier-zero-support-gems-1-0");
      const text = joinedEntryText(e.matched);
      expect(text).toMatch(/Tier = 0/);
      expect(text).toMatch(/Armour Break II/);
      expect(text).toMatch(/Armour Break III/);
      expect(text).toMatch(/Blindside/);
      expect(text).toMatch(/Short Fuse II \(T4\)/);
      expect(text).toMatch(/Multishot II \(T2\)/);
      expect(text).toMatch(/Magnified Area II \(T3\)/);
      expect(text).toMatch(/Maim \(T2\)/);
      expect(text).toMatch(/Life Leech III \(T5\)/);
      expect(text).toMatch(/Brutality II \(T2\)/);
      expect(text).toMatch(/Heft \(T5\)/);
      expect(text).toMatch(/Cooldown Recovery II \(T4\)/);
      expect(text).toMatch(/Second Wind III \(T5\)/);
      expect(text).toMatch(/Rapid Attacks II \(T4\)/);
      expect(text).toMatch(/Efficiency II \(T4\)/);
    }

    const base = searchKnowledge("Armour Break");
    expect(joinedEntryText(base.results[0])).toMatch(/Tier = 0|Armour Break/);
    expect(
      base.results.some((r) => /Tier = 0/i.test(joinedEntryText(r))),
      "searchKnowledge('Armour Break') must surface the Tier = 0 warning",
    ).toBe(true);
  });

  it("explains Brutality II vs Pure Brutality accurately", () => {
    for (const q of ["Brutality II", "Pure Brutality"]) {
      const s = searchKnowledge(q);
      expect(s.results[0]?.id, `searchKnowledge("${q}")`).toBe("brutality-ii-vs-pure-brutality-1-0");
      const e = explainMechanic(q);
      expect(e.matched?.id, `explainMechanic("${q}")`).toBe("brutality-ii-vs-pure-brutality-1-0");
      const text = joinedEntryText(e.matched);
      expect(text).toMatch(/30%/);
      expect(text).toMatch(/non_skill_base_all_damage_%_to_gain_as_physical/);
      expect(text).toMatch(/50% less Elemental damage/i);
      expect(text).toMatch(/does NOT disable or zero out Elemental/i);
      expect(text).toMatch(/Pure Brutality/);
      expect(text).toMatch(/deal_no_elemental_damage/);
      expect(text).toMatch(/base_deal_no_chaos_damage/);
    }
  });

  it("explains Momentum teleportation exclusion for Eviscerate", () => {
    for (const q of ["Momentum Eviscerate", "Momentum"]) {
      const s = searchKnowledge(q);
      expect(s.results[0]?.id, `searchKnowledge("${q}")`).toBe("momentum-teleport-eviscerate-1-0");
      const e = explainMechanic(q);
      expect(e.matched?.id, `explainMechanic("${q}")`).toBe("momentum-teleport-eviscerate-1-0");
      const text = joinedEntryText(e.matched);
      expect(text).toMatch(/Teleportation does not count towards the distance travelled/);
      expect(text).toMatch(/Eviscerate/);
    }
  });

  it("explains Astrid's Creativity socket-bound rune and Iron Rune slot tradeoff", () => {
    const s = searchKnowledge("Astrid's Creativity");
    expect(s.results[0]?.id).toBe("astrids-creativity-socket-bound-rune-1-0");
    const e = explainMechanic("Astrid's Creativity");
    expect(e.matched?.id).toBe("astrids-creativity-socket-bound-rune-1-0");
    const text = joinedEntryText(e.matched);
    expect(text).toMatch(/socket-bound/i);
    expect(text).toMatch(/Can have 1 additional Crafted Modifier/);
    expect(text).toMatch(/0% Physical Damage/i);
    expect(text).toMatch(/locks 1 weapon socket/i);
    expect(text).toMatch(/Iron Rune slots/i);
  });

  it("explains item-granted and Ascendancy skills vs 9 base Skill Gem slots", () => {
    for (const q of ["Flesh Chunks", "Tear Through Reality", "Blood of the Arena", "Unset Ring"]) {
      const s = searchKnowledge(q);
      expect(s.results[0]?.id, `searchKnowledge("${q}")`).toBe("item-ascendancy-granted-skills-slots-1-0");
      const e = explainMechanic(q);
      expect(e.matched?.id, `explainMechanic("${q}")`).toBe("item-ascendancy-granted-skills-slots-1-0");
      const text = joinedEntryText(e.matched);
      expect(text).toMatch(/Flesh Chunks/);
      expect(text).toMatch(/Tear Through Reality/);
      expect(text).toMatch(/Parry/);
      expect(text).toMatch(/Raise Shield/);
      expect(text).toMatch(/Sword Slash/);
      expect(text).toMatch(/Blood of the Arena/);
      expect(text).toMatch(/9 base Skill Gem slots/);
      expect(text).toMatch(/Unset Ring grants \+1 Skill Slot/);
    }
  });

  it("annotates Tier = 0 and live Tier 1–5 supports in generated entries and lookupEntity", () => {
    const generated = buildGeneratedEntries(loadEntitiesPack10());
    const ab3 = generated.find((e) => e.topic === "Armour Break III");
    expect(ab3?.summary).toMatch(/LEGACY Tier = 0/i);
    expect(ab3?.poe1Traps[0]).toMatch(/Do NOT recommend Armour Break III/i);

    const brut2 = generated.find((e) => e.topic === "Brutality II");
    expect(brut2?.summary).toMatch(/Tier 2/i);

    const entityLegacy = lookupEntity({ kind: "gem", query: "Armour Break III" });
    expect(entityLegacy.results[0]).toMatchObject({
      kind: "gem",
      name: "Armour Break III",
      tier: 0,
      obtainable: false,
    });
    expect("warning" in entityLegacy.results[0]! && entityLegacy.results[0]!.warning).toMatch(/Tier = 0/i);

    const entityLive = lookupEntity({ kind: "gem", query: "Brutality II" });
    expect(entityLive.results[0]).toMatchObject({
      kind: "gem",
      name: "Brutality II",
      tier: 2,
      obtainable: true,
    });
  });

  it("blocks suggesting Divining a Mageblood in PoE2 1.0", () => {
    const s = searchKnowledge("divine mageblood");
    expect(s.results[0]?.id).toBe("mageblood-divine-orb-trap-1-0");
    const e = explainMechanic("divine mageblood");
    expect(e.matched?.id).toBe("mageblood-divine-orb-trap-1-0");
    const text = joinedEntryText(e.matched);
    expect(text).toMatch(/NEVER suggest using a Divine Orb on a Mageblood/i);
    expect(text).toMatch(/rerolls all 4 Legacy/i);
  });

  it("includes and indexes all session-learned guardrail IDs with clean glossary copy", () => {
    const cases: Array<{ id: string; query: string; patterns: RegExp[] }> = [
      {
        id: "conquerors-multi-fractured-base-audit-1-0",
        query: "multi-fractured crafting base",
        patterns: [/audit every fractured line/i, /Conquerors of Wraeclast/i, /Life per enemy killed/i, /affix slot/i],
      },
      {
        id: "armour-low-int-es-base-mismatch-1-0",
        query: "Sirenscale Gloves Iron Reflexes",
        patterns: [/Bound Cuffs/i, /Vaal Gloves/i, /Sirenscale Gloves/i, /Intelligence/i, /Armour-to-Elemental/i],
      },
      {
        id: "manifold-master-weapon-set-budget-1-0",
        query: "Manifold Master weapon set points",
        patterns: [/\+6 Weapon Set points/, /24 campaign \+ 6 = 30/, /1 free Weapon Mastery/, /31 nodes/, /strictly disjoint/i],
      },
      {
        id: "charge-regulation-level-14-int-tech-1-0",
        query: "Charge Regulation level 14",
        patterns: [/Level 14/, /Level 20/, /Intelligence/i, /per-Frenzy/i, /Skill Speed/i],
      },
      {
        id: "acts-5-6-no-interludes-1-0",
        query: "Qimah Seven Pillars Interlude",
        patterns: [/Acts 5 and 6/i, /Oriath/i, /Interlude 1\/2\/3/i, /Qimah Seven Pillars/i],
      },
      {
        id: "rare-jewels-no-flat-resist-1-0",
        query: "rare jewel flat resistance",
        patterns: [/Ruby\/Emerald\/Sapphire/i, /\+1% Max Res/i, /enchant\.stat_/i, /Against the Darkness/i, /Small Passive Skills in Radius/i],
      },
      {
        id: "soul-core-tacati-jiquani-raven-touched-1-0",
        query: "Soul Core of Tacati Jiquani Raven-Touched Shard",
        patterns: [/Soul Core of Jiquani/i, /Limited to: 1/i, /Soul Core of Tacati/i, /NO limit/i, /Raven-Touched Shard/i, /2nd Anoint slot/i],
      },
      {
        id: "ring-search-diversity-kalandra-1-0",
        query: "ring search Gold Ring Breach Ring min_rune_sockets",
        patterns: [/Gold Rings/i, /Breach Rings/i, /40% max Catalyst Quality/i, /Prismatic Rings/i, /Amethyst Rings/i, /Kalandra's Touch/i, /min_rune_sockets/i],
      },
      {
        id: "mageblood-legacy-of-silver-not-onslaught-1-0",
        query: "legacy of silver onslaught silver charm mageblood",
        patterns: [/30% increased Skill Speed/i, /NOT grant Onslaught/i, /Silver Charm/i, /NOT redundant/i],
      },
      {
        id: "cradle-of-blood-karui-artefacts-guard-1-0",
        query: "Cradle of Blood Karui Artefacts Guard",
        patterns: [/No Mana Recovery/i, /Karui Artefacts/i, /0 Guard/i, /Uhtred's Chalice/i],
      },
      {
        id: "abundance-life-leech-weapon-swap-restraint-1-0",
        query: "Abundance weapon swap Atalui's Bloodletting LifeLeechGainRate",
        patterns: [/LifePerSecondCost/i, /LifeLeechGainRate/i, /-80% less Life Leech/i, /Restraint/i],
      },
      {
        id: "exposure-overcap-ailment-charms-1-0",
        query: "thin elemental overcap Dousing Charm Grounding Charm",
        patterns: [/-30%/i, /Dousing Charm/i, /Grounding Charm/i, /The Black Cat/i, /Iron Reflexes/i],
      },
      {
        id: "hyrris-draw-bow-only-lineage-1-0",
        query: "Hyrri's Draw bow only",
        patterns: [/Bow-only Lineage Support/i, /Shock and Awe/i, /Eviscerate/i],
      },
      {
        id: "satiated-blood-ground-time-of-need-1-0",
        query: "Sanguine Rite Vampiric Embrace Time of Need Second Wind",
        patterns: [/Sanguine Rite/i, /Vampiric Embrace/i, /Blood Ground/i, /Cooldown Recovery II/i],
      },
    ];

    const byId = new Map(POE2_GUARDRAIL_MECHANICS_1_0.map((entry) => [entry.id, entry]));
    for (const c of cases) {
      const entry = byId.get(c.id);
      expect(entry, `missing guardrail entry: ${c.id}`).toBeDefined();
      const glossaryCheck = checkPoe2Copy(
        [entry!.topic, entry!.summary, ...entry!.rules, ...entry!.poe1Traps].join("\n"),
      );
      expect(glossaryCheck.issues, `glossary issues in ${c.id}`).toEqual([]);

      const s = searchKnowledge(c.query);
      expect(s.results[0]?.id, `searchKnowledge("${c.query}")`).toBe(c.id);
      const e = explainMechanic(c.query);
      expect(e.matched?.id, `explainMechanic("${c.query}")`).toBe(c.id);
      const text = joinedEntryText(e.matched);
      for (const re of c.patterns) {
        expect(text, `${c.id} should match ${re}`).toMatch(re);
      }
    }
  });
});
