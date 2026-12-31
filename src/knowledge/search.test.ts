import { describe, expect, it, vi } from "vitest";
import { POE2_MECHANICS_1_0 } from "../data/mechanics-1.0.js";
import { lookupEntity } from "./entities.js";
import { checkPoe2Copy } from "./glossary.js";
import { explainMechanic, KnowledgeQueryError, scanMechanismScaling, searchKnowledge } from "./search.js";

describe("knowledge search & explainMechanic", () => {
  describe("demo bug regressions", () => {
    it("handles compound build query (bleed scaling; Kalandra's Touch; spear + buckler) without returning energy-shield-chaos-ci", () => {
      const q = "bleeding magnitude from physical hit damage; Kalandra's Touch reflect; spear off-hand buckler";
      const res = explainMechanic(q);

      expect(res.matched).not.toBeNull();
      expect(res.matched?.id).toBe("bleed-ailment-scaling");
      expect(res.matched?.id).not.toBe("energy-shield-chaos-ci");

      const matchedIds = res.matches.map((m) => m.id);
      expect(matchedIds).toEqual([
        "bleed-ailment-scaling",
        "kalandras-touch-ring-reflection",
        "spears-offhand-weapon-sets",
      ]);

      expect(res.subqueries).toHaveLength(3);
      expect(res.subqueries?.map((s) => s.matched_id)).toEqual([
        "bleed-ailment-scaling",
        "kalandras-touch-ring-reflection",
        "spears-offhand-weapon-sets",
      ]);

      const relatedIds = res.related.map((r) => r.id);
      expect(relatedIds).toContain("kalandras-touch-ring-reflection");
      expect(relatedIds).toContain("spears-offhand-weapon-sets");
      expect(res.coverage_gap).toBeUndefined();

      // searchKnowledge also surfaces all three entries for the compound query
      const search = searchKnowledge(q);
      expect(search.results.slice(0, 3).map((r) => r.id)).toEqual([
        "bleed-ailment-scaling",
        "kalandras-touch-ring-reflection",
        "spears-offhand-weapon-sets",
      ]);
    });

    it("resolves 'Omen of Whittling / Annulment with fractured mod' to whittling-crystallisation-catalysing-omens (not crafting-removed-levers-tiers)", () => {
      const q = "Omen of Whittling / Annulment with fractured mod";
      const res = explainMechanic(q);

      expect(res.matched?.id).toBe("whittling-crystallisation-catalysing-omens");
      expect(res.matched?.id).not.toBe("crafting-removed-levers-tiers");

      const combined = `${res.matched?.summary ?? ""} ${(res.matched?.rules ?? []).join(" ")}`;
      expect(combined).toMatch(/fractured/i);
      expect(combined).toMatch(/lowest required item level/i);
      expect(combined).toMatch(/Projectile Skills/i);
      expect(combined).toMatch(/Dextral Erasure/i);
      expect(combined).toMatch(/Catalysing Exaltation/i);

      const search = searchKnowledge(q);
      expect(search.results[0]?.id).toBe("whittling-crystallisation-catalysing-omens");
    });
  });

  describe("new PoE2 1.0 mechanics entries", () => {
    it("explains Bleed & Damaging Ailment Magnitude scaling accurately", () => {
      const res = explainMechanic("bleeding magnitude from physical hit damage");
      expect(res.matched?.id).toBe("bleed-ailment-scaling");
      const text = `${res.matched?.summary ?? ""} ${(res.matched?.rules ?? []).join(" ")}`;
      expect(text).toMatch(/physical damage of the hit/i);
      expect(text).toMatch(/flat cold, lightning, or fire damage does NOT scale standard Bleeding/i);
      expect(text).toMatch(/Damaging Ailments deal damage faster/i);
      expect(text).toMatch(/bypasses Energy Shield/i);
    });

    it("explains Kalandra's Touch reflected ring mechanics accurately", () => {
      const res = explainMechanic("Kalandra's Touch reflect");
      expect(res.matched?.id).toBe("kalandras-touch-ring-reflection");
      const text = `${res.matched?.summary ?? ""} ${(res.matched?.rules ?? []).join(" ")}`;
      expect(text).toMatch(/opposite ring slot/i);
      expect(text).toMatch(/twice/i);
    });

    it("explains Spears, off-hand Bucklers/Shields & Weapon Set 2 swap rules accurately", () => {
      const res = explainMechanic("Can I use a spear with an off-hand buckler and weapon set 2 sceptre?");
      expect(res.matched?.id).toBe("spears-offhand-weapon-sets");
      const text = `${res.matched?.summary ?? ""} ${(res.matched?.rules ?? []).join(" ")}`;
      expect(text).toMatch(/one-handed martial weapons/i);
      expect(text).toMatch(/Buckler/i);
      expect(text).toMatch(/Weapon Set 2/i);
      expect(text).toMatch(/ONLY apply while Weapon Set 2 is active/i);
    });

    it("explains Omen of Catalysing Exaltation combining with Dextral/Sinistral Exaltation", () => {
      const res = explainMechanic("Does Omen of Catalysing Exaltation stack with Dextral Exaltation?");
      expect(res.matched?.id).toBe("whittling-crystallisation-catalysing-omens");
      const rules = (res.matched?.rules ?? []).join(" ");
      expect(rules).toMatch(/Catalysing Exaltation/i);
      expect(rules).toMatch(/Dextral \/ Sinistral Exaltation/i);
    });
  });

  describe("PoE2 1.0.0 official patch notes accuracy", () => {
    const joinedText = (res: ReturnType<typeof explainMechanic>) =>
      [res.matched?.summary ?? "", ...(res.matched?.rules ?? []), ...(res.matched?.poe1Traps ?? [])].join(" ");

    it("updates Bleed to 30% pre-mitigation physical hit damage, 8s duration on Monsters, and Ritualist Wildwood Persistence", () => {
      const res = explainMechanic("bleeding magnitude 30% 8s wildwood persistence");
      expect(res.matched?.id).toBe("bleed-ailment-scaling");
      const text = joinedText(res);
      expect(text).toMatch(/30%/);
      expect(text).toMatch(/pre-mitigation/i);
      expect(text).toMatch(/8[- ]second|8 seconds/i);
      expect(text).toMatch(/Wildwood Persistence/i);
      expect(text).toMatch(/Corrupted Blood immunity/i);

      const sr = searchKnowledge("bleed 30% 8s");
      expect(sr.results[0]?.id).toBe("bleed-ailment-scaling");
    });

    it("updates Poison to 4s + Necrotic Poison, Exposure to -30%, Ignite 5s, Arcane Surge 8s, Withered DoT, Volatility removed, and Core Atlas 75 points", () => {
      const poison = explainMechanic("poison 4s necrotic poison gas cloud");
      expect(poison.matched?.id).toBe("ailments-exposure-atlas-1-0");
      const poisonText = joinedText(poison);
      expect(poisonText).toMatch(/Poison 4 seconds/i);
      expect(poisonText).toMatch(/Necrotic Poison/i);
      expect(poisonText).toMatch(/Ignite 5 seconds/i);
      expect(poisonText).toMatch(/Arcane Surge lasts 8 seconds/i);
      expect(poisonText).toMatch(/Withered inflicts 5% increased Damage over Time taken/i);
      expect(poisonText).toMatch(/Volatility has been removed/i);

      const exposure = explainMechanic("exposure -30% elemental resistance");
      expect(exposure.matched?.id).toBe("ailments-exposure-atlas-1-0");
      expect(joinedText(exposure)).toMatch(/-30%/);

      const atlas = explainMechanic("core atlas 75 points pinnacle boss fail on death");
      expect(atlas.matched?.id).toBe("ailments-exposure-atlas-1-0");
      const atlasText = joinedText(atlas);
      expect(atlasText).toMatch(/75 total points/i);
      expect(atlasText).toMatch(/3 Atlas points/i);
      expect(atlasText).toMatch(/fail on death/i);

      expect(searchKnowledge("Core Atlas 75 points").results[0]?.id).toBe("ailments-exposure-atlas-1-0");
    });

    it("explains Spell Gem level prefix flip (+3/+4 wand, +4/+5 staff, +1 focus), more spell damage, and Sinistral vs Dextral omens", () => {
      const res = explainMechanic("spell gem level prefix flip wand staff focus sinistral exaltation");
      expect(res.matched?.id).toBe("spell-gem-levels-prefix-flip-1-0");
      const text = joinedText(res);
      expect(text).toMatch(/PREFIXES instead of SUFFIXES/i);
      expect(text).toMatch(/Staves up to \+4 to all Spell Gems.*?\+5 to specific/i);
      expect(text).toMatch(/Wands up to \+3 to all Spell Gems.*?\+4 to specific/i);
      expect(text).toMatch(/Foci \+1 to all Spell Gems/i);
      expect(text).toMatch(/MORE damage/i);
      expect(text).toMatch(/Omen of Sinistral Exaltation/i);
      expect(text).toMatch(/NEVER Omen of Dextral Exaltation/i);

      expect(searchKnowledge("wand +3 spell gems prefix").results[0]?.id).toBe("spell-gem-levels-prefix-flip-1-0");
    });

    it("explains 50% Quality cap, Essence of the Breach fractured quality, Alloys, and Fluxes", () => {
      const quality = explainMechanic("quality cap 50% essence of the breach");
      expect(quality.matched?.id).toBe("alloys-fluxes-quality-breach-1-0");
      const qText = joinedText(quality);
      expect(qText).toMatch(/50%/);
      expect(qText).toMatch(/\+20% to Maximum Quality as a Fractured Modifier/i);

      const alloys = explainMechanic("celestial alloy swift alloy chilling flux void flux");
      expect(alloys.matched?.id).toBe("alloys-fluxes-quality-breach-1-0");
      const aText = joinedText(alloys);
      expect(aText).toMatch(/Celestial Alloy grants 5–8% increased Critical Hit Chance/i);
      expect(aText).toMatch(/Swift Alloy no longer grants/i);
      expect(aText).toMatch(/Chilling Flux, Blazing Flux, Crackling Flux, and Void Flux/i);
      expect(aText).toMatch(/Sinistral Crystallisation.*Alloys/i);

      expect(searchKnowledge("Essence of the Breach 50% quality").results[0]?.id).toBe(
        "alloys-fluxes-quality-breach-1-0",
      );
    });

    it("explains Removed Ritual Omens and Amanamu's Void drop change", () => {
      const res = explainMechanic("removed ritual omens chaotic rarity quantity monsters effectiveness amanamu");
      expect(res.matched?.id).toBe("removed-ritual-omens-abyss-1-0");
      const text = joinedText(res);
      expect(text).toMatch(/Omen of Chaotic Rarity/i);
      expect(text).toMatch(/Omen of Chaotic Quantity/i);
      expect(text).toMatch(/Omen of Chaotic Monsters/i);
      expect(text).toMatch(/Omen of Chaotic Effectiveness/i);
      expect(text).toMatch(/Amanamu's Void Omens no longer have a 100% drop chance/i);

      expect(searchKnowledge("Omen of Chaotic Rarity").results[0]?.id).toBe("removed-ritual-omens-abyss-1-0");
    });

    it("explains Jewel Crit Chance removal, Gloves Crit swap, Weapon local Crit, and Body Armour T1 Life", () => {
      const jewel = explainMechanic("jewel critical hit chance removal against the darkness radius 63");
      expect(jewel.matched?.id).toBe("crit-jewels-gloves-armour-overhaul-1-0");
      const jText = joinedText(jewel);
      expect(jText).toMatch(/Jewels can NO LONGER roll Critical Hit Chance/i);
      expect(jText).toMatch(/Bleeding on Hit, Blind on Hit, Daze on Hit, Incision on Hit, or Poison Chance/i);
      expect(jText).toMatch(/decreased by 30%/i);
      expect(jText).toMatch(/\+6–8 Spirit/i);
      expect(jText).toMatch(/63 Jewel Sockets/i);

      const gloves = explainMechanic("gloves critical hit chance critical damage bonus body armour life 225-250");
      expect(gloves.matched?.id).toBe("crit-jewels-gloves-armour-overhaul-1-0");
      const gText = joinedText(gloves);
      expect(gText).toMatch(/Gloves can now roll Critical Hit Chance and can NO LONGER roll Critical Damage Bonus/i);
      expect(gText).toMatch(/57–66% at Tier 1/i);
      expect(gText).toMatch(/\+225–250/i);

      expect(searchKnowledge("Gloves Critical Damage Bonus removed").results[0]?.id).toBe(
        "crit-jewels-gloves-armour-overhaul-1-0",
      );
    });

    it("explains Shield 3-way split, Bladed Spear, Duelist/Shadow, and Acolyte of Chayula Herald of the Dreamer", () => {
      const shield = explainMechanic("shield 3-way split tower shield crest shield targe parry");
      expect(shield.matched?.id).toBe("shields-weapons-classes-1-0");
      const text = joinedText(shield);
      expect(text).toMatch(/Tower Shields, Crest Shields, and Targes/i);
      expect(text).toMatch(/Targes grant Parry/i);
      expect(text).toMatch(/Bladed Spear/i);
      expect(text).toMatch(/Herald of the Dreamer/i);
      expect(text).toMatch(/Undead tag/i);
      expect(text).toMatch(/Ravenous Swarm/i);

      expect(searchKnowledge("Targes Parry Crest Shields").results[0]?.id).toBe("shields-weapons-classes-1-0");
    });

    it("explains 1.0.0 Combat Debuffs (Corrupted Blood, Decay, Opening Blows, Critical Weakness, Armour Break, Impale, 6 Charms)", () => {
      const res = explainMechanic("corrupted blood decay opening blows critical weakness armour break impale 6 charms");
      expect(res.matched?.id).toBe("combat-debuffs-charms-spirits-1-0");
      const text = joinedText(res);
      expect(text).toMatch(/Corrupted Blood Rework/i);
      expect(text).toMatch(/65% \(Normal\), 80% \(Magic\), 90% \(Rare\), or 95% \(Unique\)/i);
      expect(text).toMatch(/\+1% to Total Critical Hit Chance/i);
      expect(text).toMatch(/15s \(was 12s\).*25%/i);
      expect(text).toMatch(/Impale max stacks reduced to 20/i);
      expect(text).toMatch(/Festering Wounds/i);
      expect(text).toMatch(/Max Charm Slots raised to 6/i);
    });

    it("answers Conquerors progression, Stronghold Supplies priority, and caveats Castle Waystone-tier scaling", () => {
      const res = explainMechanic("conquerors supplies; conquerors progression; castle warlords; commanders unlock");
      expect(res.matched?.id).toBe("conquerors-1-0-factions-commanders-treasury");
      expect(res.coverage_gap).toBeUndefined();
      expect(res.subqueries?.every((s) => s.matched_id !== null)).toBe(true);

      const text = joinedText(res);
      expect(text).toMatch(/Last Bastion/);
      expect(text).toMatch(/Besieged Village/);
      expect(text).toMatch(/Laukoto.*Morukoa/);
      expect(text).toMatch(/Rithva.*Lazarin/);
      expect(text).toMatch(/Eldra.*Rathmire/);
      expect(text).toMatch(/building costs Supplies/i);
      expect(text).toMatch(/troops costs Gold/i);
      expect(text).toMatch(/unconfirmed/i);
      expect(text).toMatch(/Waystone tier/i);

      const search = searchKnowledge("castle siege waystone tier");
      expect(search.results[0]?.id).toBe("conquerors-1-0-factions-commanders-treasury");
      expect(search.coverage_gap).toBeUndefined();
    });

    it("confirms Conquerors Forgemark/Bloodvial names as live 1.0/1.0.0c alongside official Reforging", () => {
      const res = explainMechanic("conquerors reforging treasury forgemark bloodvial");
      expect(res.matched?.id).toBe("conquerors-1-0-factions-commanders-treasury");
      const text = joinedText(res);
      expect(text).toMatch(/reforges gear by replacing unwanted modifiers with locked random fractured modifiers/i);
      expect(text).toMatch(/confirmed live in 1\.0\/1\.0\.0c/i);
    });

    it("documents Conquerors 2-row army deployment grid and guards against hallucinating a middle row", () => {
      const search = searchKnowledge("conquerors army deployment rows");
      expect(search.results[0]?.id).toBe("conquerors-1-0-factions-commanders-treasury");
      expect(search.coverage_gap).toBeUndefined();

      const entry = search.results[0]!;
      const rulesText = entry.rules.join("\n");
      const trapsText = entry.poe1Traps.join("\n");

      expect(rulesText).toMatch(/2-row grid/i);
      expect(rulesText).toMatch(/Front Row and Back Row/i);
      expect(rulesText).toMatch(/4 slots per row/i);
      expect(rulesText).toMatch(/8 slots max/i);
      expect(rulesText).toMatch(/scales dynamically with deployed player Army Power/i);
      expect(rulesText).toMatch(/Ezomyte River Keep/i);
      expect(rulesText).toMatch(/Royal Knight/i);
      expect(rulesText).toMatch(/Ezomyte Champion/i);
      expect(rulesText).toMatch(/Druidic Spriggans/i);
      expect(rulesText).toMatch(/Cultist Soothsayer/i);
      expect(rulesText).toMatch(/Ezomyte Longbowman\/Sharpshooter/i);
      expect(rulesText).toMatch(/Iron Pyromancer/i);
      expect(rulesText).toMatch(/Seraph of Blind Devotion/i);

      expect(trapsText).toMatch(/Do NOT invent a 'middle row'/i);
      expect(trapsText).toMatch(/ONLY 2 rows \(Front Row and Back Row, 4 slots each = 8 total\)/i);
    });

    it("resolves 1.0.0 Passive Skill Tree overhaul, crit/ailment/charge removals, 63 Jewel Sockets & new Keystones", () => {
      const crit = explainMechanic("Passive tree crit chance");
      expect(crit.matched?.id).toBe("passive-tree-keystones-1-0");
      const critText = joinedText(crit);
      expect(critText).toMatch(/almost all sources of increased Critical Hit Chance were removed/i);
      expect(critText).toMatch(/63 Jewel Sockets/i);
      expect(critText).toMatch(/\/reclaimjewels/i);

      const arcane = explainMechanic("Arcane Archery");
      expect(arcane.matched?.id).toBe("passive-tree-keystones-1-0");
      expect(joinedText(arcane)).toMatch(/equip a Wand while wielding a Bow, 50% reduced bonuses/i);

      const night = explainMechanic("Embrace the Night");
      expect(night.matched?.id).toBe("passive-tree-keystones-1-0");
      expect(joinedText(night)).toMatch(/Nightguard reserve shield/i);

      expect(searchKnowledge("Arcane Archery").results[0]?.id).toBe("passive-tree-keystones-1-0");
      expect(searchKnowledge("Embrace the Night").results[0]?.id).toBe("passive-tree-keystones-1-0");
      expect(searchKnowledge("Passive tree crit chance").results[0]?.id).toBe("passive-tree-keystones-1-0");
    });

    it("resolves 1.0.0 Ascendancy reworks and nerfs (Blood Mage Gore Spike, Witch Hunter Sorcery Ward cap, Infernalist, Chayula, Martial Artist)", () => {
      const goreSpike = explainMechanic("Gore Spike");
      expect(goreSpike.matched?.id).toBe("ascendancy-reworks-1-0");
      expect(joinedText(goreSpike)).toMatch(/Gore Spike has been removed/i);

      const bloodMage = explainMechanic("Blood Mage 1.0");
      expect(bloodMage.matched?.id).toBe("ascendancy-reworks-1-0");
      const bmText = joinedText(bloodMage);
      expect(bmText).toMatch(/Exsanguinate/i);
      expect(bmText).toMatch(/Blood Reservoir/i);
      expect(bmText).toMatch(/Dominion of Blood/i);

      const sorceryWard = explainMechanic("Sorcery Ward cap");
      expect(sorceryWard.matched?.id).toBe("ascendancy-reworks-1-0");
      expect(joinedText(sorceryWard)).toMatch(/capped at 5,000 \(down from 32,000\)/i);

      expect(searchKnowledge("Gore Spike").results[0]?.id).toBe("ascendancy-reworks-1-0");
      expect(searchKnowledge("Blood Mage 1.0").results[0]?.id).toBe("ascendancy-reworks-1-0");
      expect(searchKnowledge("Sorcery Ward cap").results[0]?.id).toBe("ascendancy-reworks-1-0");
    });

    it("resolves 1.0.0 Forgemaster's Bench, Hooded One gem reshaping, Totem skill costs & Poison cloud ignite changes", () => {
      const forgemaster = explainMechanic("Forgemaster's Bench");
      expect(forgemaster.matched?.id).toBe("skills-totems-minions-qol-1-0");
      expect(joinedText(forgemaster)).toMatch(/Reforging Bench has been renamed to Forgemaster's Bench/i);

      const reforging = explainMechanic("Reforging Bench");
      expect(reforging.matched?.id).toBe("skills-totems-minions-qol-1-0");

      const hoodedOne = explainMechanic("Hooded One reshape gem");
      expect(hoodedOne.matched?.id).toBe("skills-totems-minions-qol-1-0");
      expect(joinedText(hoodedOne)).toMatch(/reshape Skill and Support Gems in exchange for Gold/i);

      const totem = explainMechanic("Totem skill cost");
      expect(totem.matched?.id).toBe("skills-totems-minions-qol-1-0");
      expect(joinedText(totem)).toMatch(/spend the cost of skills used by Totems/i);

      const poisonCloud = explainMechanic("Poison cloud ignite detonation");
      expect(poisonCloud.matched?.id).toBe("skills-totems-minions-qol-1-0");
      expect(joinedText(poisonCloud)).toMatch(/Poison clouds no longer detonate when touching Ignited enemies/i);

      expect(searchKnowledge("Forgemaster's Bench").results[0]?.id).toBe("skills-totems-minions-qol-1-0");
      expect(searchKnowledge("Reforging Bench").results[0]?.id).toBe("skills-totems-minions-qol-1-0");
      expect(searchKnowledge("Hooded One reshape gem").results[0]?.id).toBe("skills-totems-minions-qol-1-0");
      expect(searchKnowledge("Totem skill cost").results[0]?.id).toBe("skills-totems-minions-qol-1-0");
      expect(searchKnowledge("Poison cloud ignite detonation").results[0]?.id).toBe("skills-totems-minions-qol-1-0");
    });

    it("resolves 1.0.0 Unique nerfs, reworks & renames (Sacred Flame, Melting Maelstrom, Beetlebite, Pledge of Absolution) and Rite of Passage", () => {
      for (const query of ["Sacred Flame", "Melting Maelstrom", "Beetlebite", "Pledge of Absolution"]) {
        const res = explainMechanic(query);
        expect(res.matched?.id, `explainMechanic("${query}")`).toBe("unique-items-1-0");
      }

      const sacredText = joinedText(explainMechanic("Sacred Flame"));
      expect(sacredText).toMatch(/50% reduced Spirit/i);
      expect(sacredText).toMatch(/Alpha's Howl.*60 Spirit/i);
      expect(sacredText).toMatch(/Melting Maelstrom.*1 active/i);
      expect(sacredText).toMatch(/Beetlebite.*Act 2/i);
      expect(sacredText).toMatch(/Aerisvane's Wings -> Pledge of Absolution/i);

      const rite = explainMechanic("Rite of Passage");
      expect(rite.matched?.id).toBe("combat-debuffs-charms-spirits-1-0");
      expect(joinedText(rite)).toMatch(/Rite of the Passage/i);

      const molten = explainMechanic("Molten Forge Blood Rage");
      expect(molten.matched?.id).toBe("shields-weapons-classes-1-0");
      expect(joinedText(molten)).toMatch(/Molten Forge/i);
      expect(joinedText(molten)).toMatch(/Blood Rage/i);
      expect(joinedText(molten)).toMatch(/Spirits of Solerai/i);
      expect(joinedText(molten)).toMatch(/Soul Extraction/i);
    });
  });

  describe("confidence threshold & coverage gap detection", () => {
    it("returns matched: null with note and coverage_gap for unknown uniques or unrelated topics", () => {
      const unknownQueries = [
        "Harvest horticrafting seed enchantment",
        "Voidforge unique attributes",
        "Heist blueprints and Rogue Markers",
        "UnknownUniqueXYZ with damage",
        "   ",
      ];

      for (const q of unknownQueries) {
        const res = explainMechanic(q);
        expect(res.matched, `expected null match for "${q}"`).toBeNull();
        expect(res.matches).toEqual([]);
        expect(res.related).toEqual([]);
        expect(res.note).toBeTruthy();
        expect(res.coverage_gap).toBeTruthy();

        if (q.trim()) {
          const sr = searchKnowledge(q);
          expect(sr.results, `expected empty searchKnowledge for "${q}"`).toEqual([]);
          expect(sr.coverage_gap).toBeTruthy();
        }
      }
    });

    it("refuses unknown named skill queries instead of guessing from generic/partial overlap", () => {
      for (const q of [
        "what does the Bloodsoaked Banner skill do?",
        "what does the bloodsoaked banner skill do?",
      ]) {
        const res = explainMechanic(q);
        expect(res.matched, `expected null match for "${q}"`).toBeNull();
        expect(res.matches).toEqual([]);
        expect(res.coverage_gap).toBeTruthy();

        const sr = searchKnowledge(q);
        expect(sr.confidence, `searchKnowledge should not report high confidence for "${q}"`).not.toBe("high");
      }
    });

    it("reports partial coverage gaps in compound queries while returning matched sub-queries", () => {
      const res = explainMechanic("Kalandra's Touch reflect; Harvest horticrafting seed enchantment");
      expect(res.matched?.id).toBe("kalandras-touch-ring-reflection");
      expect(res.matches.map((m) => m.id)).toEqual(["kalandras-touch-ring-reflection"]);
      expect(res.subqueries).toEqual([
        expect.objectContaining({
          query: "Kalandra's Touch reflect",
          matched_id: "kalandras-touch-ring-reflection",
        }),
        expect.objectContaining({
          query: "Harvest horticrafting seed enchantment",
          matched_id: null,
        }),
      ]);
      expect(res.note).toContain("Harvest horticrafting seed enchantment");
      expect(res.coverage_gap).toContain("Harvest horticrafting seed enchantment");
    });
  });

  describe("specificity, ranking & backward compatibility", () => {
    it("ranks canonical single-topic mechanics accurately", () => {
      expect(explainMechanic("block cap glancing blows deflection").matched?.id).toBe("block-glancing-deflection");
      expect(explainMechanic("Does Chaos damage bypass Energy Shield in PoE2?").matched?.id).toBe("energy-shield-chaos-ci");
      expect(explainMechanic("CI").matched?.id).toBe("energy-shield-chaos-ci");
      expect(explainMechanic("scouring alteration crafting bench").matched?.id).toBe("crafting-removed-levers-tiers");
      expect(explainMechanic("quality multiplicative").matched?.id).toBe("damage-conversion-quality-lineage");
      expect(explainMechanic("omen of light").matched?.id).toBe("desecrate-fracture-omen-of-light");
      expect(explainMechanic("putrefaction").matched?.id).toBe("putrefaction-and-ilvl-breakpoints");
      expect(explainMechanic("sanctification recombinator").matched?.id).toBe("sanctification-recombinator-exceptional-bases");
      expect(explainMechanic("forgemark bloodvial commanders").matched?.id).toBe("conquerors-1-0-factions-commanders-treasury");
      expect(explainMechanic("Cluster Trap Rearm Calculated Traps").matched?.id).toBe("shadow-traps-1-0-gamedata");
      expect(explainMechanic("Why did Whittling highlight my +3 Projectile Skills instead of junk?").matched?.id).toBe(
        "whittling-crystallisation-catalysing-omens",
      );
    });

    it("routes canonical 1.0.1 defence, ailment threshold, trigger energy & resistance penalty queries accurately", () => {
      const armour = explainMechanic("how does armour formula work against big hits?");
      expect(armour.matched?.id).toBe("armour-formula-mitigation");
      expect(armour.matched?.id).not.toBe("crit-jewels-gloves-armour-overhaul-1-0");
      expect(explainMechanic("how does armor formula work against big hits?").matched?.id).toBe(
        "armour-formula-mitigation",
      );

      const threshold = explainMechanic("how does elemental ailment threshold work?");
      expect(threshold.matched?.id).toBe("elemental-ailment-threshold");
      expect(threshold.matched?.id).not.toBe("bleed-ailment-scaling");
      expect(threshold.matched?.id).not.toBe("ailments-exposure-atlas-1-0");

      const trigger = explainMechanic("how does cast on freeze trigger energy work?");
      expect(trigger.matched?.id).toBe("cast-on-elemental-ailment-trigger-energy");
      expect(trigger.matched?.id).not.toBe("skills-totems-minions-qol-1-0");
      expect(explainMechanic("how does cast on shock work?").matched?.id).toBe(
        "cast-on-elemental-ailment-trigger-energy",
      );
      expect(explainMechanic("how does cast on ignite work?").matched?.id).toBe(
        "cast-on-elemental-ailment-trigger-energy",
      );

      const resPenalty = explainMechanic("how much elemental resistance penalty do you get in endgame maps?");
      expect(resPenalty.matched?.id).toBe("endgame-map-resistance-penalty");
      expect(searchKnowledge("map res penalty 135%").results[0]?.id).toBe("endgame-map-resistance-penalty");
    });

    it("routes verified 1.0.1 rune, ascendancy skill, weapon set, tag, jewel cap & stun buildup queries accurately", () => {
      const bonded = explainMechanic("Bonded rune modifiers Master at Arms Shaman");
      expect(bonded.matched?.id).toBe("bonded-rune-modifiers-shaman-only-1-0-1");
      expect(bonded.matched?.rules.join(" ")).toMatch(/CanUseBonded = false/);
      expect(bonded.matched?.rules.join(" ")).toMatch(/Shaman-only/i);

      const sand = explainMechanic("Sand of the Dunes Slumborn Cunning Melee Skills");
      expect(sand.matched?.id).toBe("sand-of-the-dunes-slumborn-cunning-1-0-1");
      const sandText = [sand.matched?.summary ?? "", ...(sand.matched?.rules ?? [])].join(" ");
      expect(sandText).toMatch(/Tree:30726/);
      expect(sandText).toMatch(/cannot be qualitied/i);
      expect(sandText).toMatch(/\+Level of all Attack Skills/);
      expect(sandText).toMatch(/\+Level of all Melee Skills.*does \*\*NOT\*\*/i);

      const rigwald = explainMechanic("Rigwald's Ferocity Manifold Master Weapon Set II");
      expect(rigwald.matched?.id).toBe("rigwalds-ferocity-manifold-master-weapon-sets-1-0-1");
      const rigwaldText = [rigwald.matched?.summary ?? "", ...(rigwald.matched?.rules ?? [])].join(" ");
      expect(rigwaldText).toMatch(/100 Dex/);
      expect(rigwaldText).toMatch(/\+30% more Attack Speed \/ -15% less Damage/);
      expect(rigwaldText).toMatch(/\+30% more Damage/);
      expect(rigwaldText).toMatch(/31.*node IDs/);

      const pursuit = explainMechanic("Pursuit III Shock and Awe Flesh Chunks");
      expect(pursuit.matched?.id).toBe("pursuit-iii-shock-and-awe-flesh-chunks-1-0-1");
      const pursuitText = [pursuit.matched?.summary ?? "", ...(pursuit.matched?.rules ?? [])].join(" ");
      expect(pursuitText).toMatch(/Charged Bolts/);
      expect(pursuitText).toMatch(/Attack.*Projectile/);

      // Ensure bare "Flesh Chunks" continues to route to the skill-slot guardrail entry
      expect(searchKnowledge("Flesh Chunks").results[0]?.id).toBe("item-ascendancy-granted-skills-slots-1-0");

      const jewelCap = explainMechanic("rare jewel affix cap 2 prefixes 2 suffixes");
      expect(jewelCap.matched?.id).toBe("jewel-affix-cap-1-0-1");
      expect(jewelCap.matched?.rules.join(" ")).toMatch(/\+1 Prefix Modifier allowed/);

      const stun = explainMechanic("Stun Buildup scaling Greater Stone Rune");
      expect(stun.matched?.id).toBe("stun-buildup-scaling-1-0-1");
      const stunText = [stun.matched?.summary ?? "", ...(stun.matched?.rules ?? [])].join(" ");
      expect(stunText).toMatch(/\+50%.*more.*Physical/i);
      expect(stunText).toMatch(/\+50%.*more.*Melee/i);
      expect(stunText).toMatch(/\+40%.*per weapon/i);
      expect(stunText).toMatch(/\+80%.*dual-wielded/i);
    });

    it("rejects empty and whitespace-only queries with a validation error", () => {
      for (const q of ["", "   ", "\t\n"]) {
        expect(() => searchKnowledge(q)).toThrow(KnowledgeQueryError);
        expect(() => searchKnowledge(q, { category: "crafting", limit: 10 })).toThrow(/non-empty query/i);
      }
      expect(explainMechanic("   ").matched).toBeNull();
    });

    it("builds the knowledge index lazily on first use", async () => {
      vi.resetModules();
      const mod = await import("./search.js");
      expect(mod.knowledgeIndexBuildStatus()).toEqual({ handBuilt: false, generatedBuilt: false });
      mod.searchKnowledge("crafting");
      expect(mod.knowledgeIndexBuildStatus().handBuilt).toBe(true);
    });
  });

  describe("glossary compliance", () => {
    it("keeps every POE2_MECHANICS_1_0 entry free of banned copy phrasings", () => {
      for (const entry of POE2_MECHANICS_1_0) {
        const text = [entry.topic, entry.summary, ...entry.rules, ...entry.poe1Traps].join("\n");
        const check = checkPoe2Copy(text);
        expect(check.issues, `Glossary violation in ${entry.id}: ${JSON.stringify(check.issues)}`).toEqual([]);
      }
    });

    it("does not claim 1.0 Quivers lost flat Fire/Cold/Lightning damage to Attacks", () => {
      const entry = POE2_MECHANICS_1_0.find((e) => e.id === "crit-jewels-gloves-armour-overhaul-1-0");
      expect(entry).toBeDefined();
      const text = [entry!.summary, ...entry!.rules, ...entry!.poe1Traps, ...entry!.keywords].join("\n");
      expect(text).not.toMatch(/lost flat/i);
      expect(text).not.toMatch(/Cremating|Entombing|Electrocuting/);
      expect(text).toMatch(/Quivers can still roll flat added Fire\/Cold\/Lightning/);
    });

    it("allows Omen of Catalysing Exaltation in checkPoe2Copy", () => {
      const res = checkPoe2Copy("Use Omen of Catalysing Exaltation with Omen of Dextral Exaltation and a Perfect Exalted Orb.");
      expect(res.ok).toBe(true);
      expect(res.issues).toEqual([]);
    });

    it("explains Herald of Ice + Elemental Focus, Mirage Deadeye Jeweller's Orb guard, and Quiver +1 Projectile Skills cap cleanly", () => {
      for (const topic of [
        "Herald of Ice Elemental Focus",
        "Mirage Deadeye Jeweller's Orb",
        "Quiver +1 Projectile Skills",
      ]) {
        const res = explainMechanic(topic);
        expect(res.matches.length).toBeGreaterThan(0);
        expect(res.matches[0]?.id).toBe("herald-of-ice-granted-skills-quivers-1-0");
        expect(checkPoe2Copy(JSON.stringify(res)).ok).toBe(true);
      }
    });
  });

  describe("1.0 pinnacle boss entities, links, typos and low-confidence fallback", () => {
    const ids = (q: string) => searchKnowledge(q).results.map((r) => r.id);

    it("resolves 'Origin Cradle boss' to the Arbiter of Divinity and Hall entries (was an empty coverage gap)", () => {
      const res = searchKnowledge("Origin Cradle boss");
      expect(res.coverage_gap).toBeUndefined();
      expect(res.confidence).toBe("high");
      expect(res.results.map((r) => r.id)).toEqual(
        expect.arrayContaining(["arbiter-of-divinity-origin-tower", "matriarch-patriarch-halls-phya-phyx"]),
      );
    });

    it.each([
      ["origin core", "arbiter-of-divinity-origin-tower"],
      ["phya", "matriarch-patriarch-halls-phya-phyx"],
      ["phyx origin spark", "matriarch-patriarch-halls-phya-phyx"],
      ["arbiter", "arbiter-of-divinity-origin-tower"],
      ["sevira signets", "sevira-sovereign-of-silas"],
      ["crisis fragments", "arbiter-of-ash-burning-monolith"],
      ["arbitor of divinty", "arbiter-of-divinity-origin-tower"],
      ["sevira signits", "sevira-sovereign-of-silas"],
    ])("finds %s -> %s", (q, id) => {
      expect(ids(q)).toContain(id);
    });

    it("adds linked entries with a 'via' explanation", () => {
      const res = searchKnowledge("phya");
      expect(res.results[0]?.id).toBe("matriarch-patriarch-halls-phya-phyx");
      const link = res.result_meta?.find((m) => m.confidence === "linked");
      expect(link?.id).toBe("arbiter-of-divinity-origin-tower");
      expect(link?.via).toMatch(/Origin Core/);
      expect(link?.linked_from).toBe("matriarch-patriarch-halls-phya-phyx");
    });

    it("records sources, and a caveat where sources disagree", () => {
      const halls = POE2_MECHANICS_1_0.find((e) => e.id === "matriarch-patriarch-halls-phya-phyx");
      expect(halls?.caveat).toMatch(/reverses/);
      for (const e of POE2_MECHANICS_1_0.filter((x) => x.category === "bosses")) {
        expect(e.sources?.length).toBeGreaterThan(0);
        for (const link of e.related ?? []) expect(POE2_MECHANICS_1_0.some((x) => x.id === link.id)).toBe(true);
      }
    });

    it("does not map a stray 'weather' query to Arbiter of Ash through 'weathered' stemming", () => {
      const res = searchKnowledge("weather");
      expect(res.results.map((r) => r.id)).not.toContain("arbiter-of-ash-burning-monolith");
      expect(explainMechanic("weather").matched?.id).not.toBe("arbiter-of-ash-burning-monolith");
      const crisis = searchKnowledge("weathered crisis fragment");
      expect(crisis.results.map((r) => r.id)).toContain("arbiter-of-ash-burning-monolith");
    });

    it("returns low-confidence candidates instead of an empty list for a weak query", () => {
      const res = searchKnowledge("chaos xylophone");
      expect(res.confidence).toBe("low");
      expect(res.coverage_gap).toBeUndefined();
      expect(res.results.length).toBeGreaterThan(0);
      expect(res.result_meta?.every((m) => m.confidence === "low")).toBe(true);
    });

    it("keeps coverage_gap for truly unrelated queries", () => {
      const res = searchKnowledge("world of warcraft mythic rating");
      expect(res.results).toEqual([]);
      expect(res.coverage_gap).toBeTruthy();
    });

    it("explainMechanic resolves item names and typos to the boss entry", () => {
      expect(explainMechanic("Origin Cradle boss").matched?.category).toBe("bosses");
      expect(explainMechanic("arbitor of divinty").matched?.id).toBe("arbiter-of-divinity-origin-tower");
    });
  });

  describe("1.0 Expedition, Strongbox and Temple of Atziri knowledge entries", () => {
    it.each([
      ["grand expedition saga", "grand-expedition-logbooks-sagas-1-0"],
      ["Uncharted Waters Logbook", "grand-expedition-logbooks-sagas-1-0"],
      ["Olroth's Saga Shattered Triskelion", "grand-expedition-logbooks-sagas-1-0"],
      ["strongbox", "strongboxes-1-0-behaviour-types-drops"],
      ["strongbox farming drops", "strongboxes-1-0-behaviour-types-drops"],
      ["temple of atziri", "temple-of-atziri-1-0-access-rooms-rewards"],
      ["Xipocado Royal Access Chamber", "temple-of-atziri-1-0-access-rooms-rewards"],
    ])("resolves %s to %s", (query, id) => {
      const res = searchKnowledge(query);
      expect(res.coverage_gap).toBeUndefined();
      expect(res.results.map((r) => r.id)).toContain(id);
      expect(explainMechanic(query).matched?.id).toBe(id);
    });

    it("labels community-reported values as unconfirmed and cites sources", () => {
      const expedition = POE2_MECHANICS_1_0.find((e) => e.id === "grand-expedition-logbooks-sagas-1-0");
      const strongbox = POE2_MECHANICS_1_0.find((e) => e.id === "strongboxes-1-0-behaviour-types-drops");
      const atziri = POE2_MECHANICS_1_0.find((e) => e.id === "temple-of-atziri-1-0-access-rooms-rewards");
      for (const entry of [expedition, strongbox, atziri]) {
        expect(entry?.patch).toBe("1.0.0");
        expect(entry?.sources?.length).toBeGreaterThan(0);
        expect(entry?.rules.some((r) => /unconfirmed/i.test(r))).toBe(true);
      }
      expect(strongbox?.rules.join(" ")).toMatch(/25\.6%.*UNCONFIRMED/i);
    });
  });

  describe("inverted index and bounded LRU result cache", () => {
    it("caches repeated explainMechanic and searchKnowledge misses and hits accurately", () => {
      const miss1 = explainMechanic("fracturable mods");
      const t0 = performance.now();
      const miss2 = explainMechanic("fracturable mods");
      const warmMissMs = performance.now() - t0;
      expect(miss2).toEqual(miss1);
      expect(warmMissMs).toBeLessThan(5);

      const s1 = searchKnowledge("fracturable mods");
      const s2 = searchKnowledge("fracturable mods");
      expect(s2).toEqual(s1);

      const h1 = explainMechanic("bleeding magnitude from physical hit damage");
      const h2 = explainMechanic("bleeding magnitude from physical hit damage");
      expect(h2).toEqual(h1);
      expect(h2.matched?.id).toBe("bleed-ailment-scaling");
    });

    it("supports generated category searches through the inverted token index", () => {
      const res = searchKnowledge("Abyssus", { category: "unique", limit: 5 });
      expect(res.results.length).toBeGreaterThan(0);
      expect(res.results.every((r) => r.category === "unique")).toBe(true);
    });

    it("handles fuzzy/typo queries via SearchableMap without false-matching gibberish", () => {
      expect(explainMechanic("whittlng catalysing exaltaton").matched?.id).toBe(
        "whittling-crystallisation-catalysing-omens",
      );
      expect(explainMechanic("sanctificaton recombinatr").matched?.id).toBe(
        "sanctification-recombinator-exceptional-bases",
      );
      expect(searchKnowledge("arbitor of divinty").results[0]?.id).toBe(
        "arbiter-of-divinity-origin-tower",
      );
      expect(explainMechanic("zxqwertyp").matched).toBeNull();
      expect(searchKnowledge("zxqwertyp").results).toEqual([]);
    });

    it("resolves PoE2 US/UK spelling and domain aliases cleanly", () => {
      expect(explainMechanic("crystallization catalyzing omens").matched?.id).toBe(
        "whittling-crystallisation-catalysing-omens",
      );
      expect(explainMechanic("scepter offhand buckler weapon set 2").matched?.id).toBe(
        "spears-offhand-weapon-sets",
      );
      expect(explainMechanic("defenses armor formula big hits").matched?.id).toBe(
        "armour-formula-mitigation",
      );
      expect(explainMechanic("kalandras ring reflect").matched?.id).toBe(
        "kalandras-touch-ring-reflection",
      );
    });

    it("prioritizes exact PoE2 1.0 essence and hand-written alias/phrase matches (Issue #274)", () => {
      const essence = searchKnowledge("Lesser Essence of Electricity", { limit: 4 });
      expect(essence.confidence).toBe("high");
      expect(essence.results[0]?.id).toBe("essence-lesser-essence-of-electricity");
      expect(essence.results[0]?.category).toBe("essence");
      expect(essence.results[0]?.summary).toMatch(/Magic item to Rare/i);
      expect(essence.results[0]?.rules.join("\n")).toMatch(/Lightning Damage/i);

      const bareFlesh = searchKnowledge("Flesh Chunks");
      expect(bareFlesh.confidence).toBe("high");
      expect(bareFlesh.results[0]?.id).toBe("item-ascendancy-granted-skills-slots-1-0");

      const pursuitFlesh = searchKnowledge("Pursuit III Shock and Awe Flesh Chunks");
      expect(pursuitFlesh.confidence).toBe("high");
      expect(pursuitFlesh.results[0]?.id).toBe("pursuit-iii-shock-and-awe-flesh-chunks-1-0-1");

      const filteredEssence = searchKnowledge("Electricity", { category: "essence" });
      expect(filteredEssence.results.some((r) => r.id === "essence-lesser-essence-of-electricity")).toBe(true);
    });
  });

  describe("scanMechanismScaling", () => {
    it("throws KnowledgeQueryError on empty or whitespace coreStat", () => {
      expect(() => scanMechanismScaling("")).toThrow(KnowledgeQueryError);
      expect(() => scanMechanismScaling("   ")).toThrow(KnowledgeQueryError);
    });

    it("expands PoE 2 1.0 synonyms and finds deterministic scaling/conversion/cost hits", () => {
      const es = scanMechanismScaling("es", { limit: 20 });
      expect(es.expanded_terms).toContain("energy shield");
      expect(es.matches.length).toBeGreaterThan(0);
      expect(es.matches.some((m) => m.name === "Atziri's Disdain" && m.kinds.includes("conversion"))).toBe(true);
      expect(es.matches.some((m) => m.name === "Demon Stitcher" && m.kinds.includes("cost_sacrifice"))).toBe(true);

      const str = scanMechanismScaling("str", { limit: 20 });
      expect(str.expanded_terms).toContain("strength");
      expect(str.matches.some((m) => m.name === "Brutus' Lead Sprinkler" && m.kinds.includes("scaling"))).toBe(true);
      expect(str.matches.some((m) => m.name === "Facebreaker")).toBe(true);

      const armor = scanMechanismScaling("armor", { limit: 20 });
      expect(armor.expanded_terms).toContain("armour");
      expect(armor.matches.some((m) => m.name === "Decree of Acuity")).toBe(true);

      // Deterministic across calls
      expect(scanMechanismScaling("es", { limit: 20 })).toEqual(es);
    });

    it("filters out noise lines and ranks self-scaling/conversion above enemy-debuff hits", () => {
      const life = scanMechanismScaling("life", { limit: 100 });
      const noiseRe =
        /life leech|mana leech|regenerat(?:ed|ion) per second|regenerate |on kill|on hit|recouped as life/i;
      for (const hit of life.matches) {
        expect(hit.text, `Unexpected noise hit: ${hit.text}`).not.toMatch(noiseRe);
      }

      const esAll = scanMechanismScaling("energy shield", { limit: 50 });
      const firstSelfIdx = esAll.matches.findIndex((m) => m.target === "self");
      const firstEnemyIdx = esAll.matches.findIndex((m) => m.target === "enemy");
      expect(firstSelfIdx).toBeGreaterThanOrEqual(0);
      if (firstEnemyIdx >= 0) {
        expect(firstSelfIdx).toBeLessThan(firstEnemyIdx);
      }

      // Mod-pool tiers are deduped by group/level/text
      const modPoolKeys = esAll.matches
        .filter((m) => m.source === "mod_pool")
        .map((m) => `${m.group}|${m.ilvl}|${m.text.toLowerCase()}`);
      expect(new Set(modPoolKeys).size).toBe(modPoolKeys.length);
    });

    it("honors scope: 'equipment' and 'skills'", () => {
      const eq = scanMechanismScaling("life", { scope: "equipment", limit: 25 });
      expect(eq.scope).toBe("equipment");
      expect(eq.counts.gem).toBe(0);
      expect(eq.matches.every((m) => m.source === "unique" || m.source === "mod_pool")).toBe(true);

      const skills = scanMechanismScaling("minion", { scope: "skills", limit: 25 });
      expect(skills.scope).toBe("skills");
      expect(skills.counts.unique).toBe(0);
      expect(skills.counts.mod_pool).toBe(0);
      expect(skills.matches.some((m) => m.source === "gem" && m.name === "Sacrifice")).toBe(true);
    });
  });

  describe("i18n localized query resolution", () => {
    it("resolves non-English localized terms via data/i18n-aliases-1.0.json while preserving original query", () => {
      const ci = explainMechanic("异灵之体");
      expect(ci.query).toBe("异灵之体");
      expect(ci.matched?.id).toBe("energy-shield-chaos-ci");

      const whittle = explainMechanic("깎아내기의 징조");
      expect(whittle.query).toBe("깎아내기의 징조");
      expect(whittle.matched?.id).toBe("whittling-crystallisation-catalysing-omens");

      const light = searchKnowledge("光明之兆");
      expect(light.query).toBe("光明之兆");
      expect(light.results[0]?.id).toBe("desecrate-fracture-omen-of-light");

      const gem = lookupEntity({ kind: "gem", query: "アイスショット" });
      expect(gem.query).toBe("アイスショット");
      expect(gem.results.some((r) => "name" in r && r.name === "Ice Shot")).toBe(true);

      // Mixed localized + English query still resolves cleanly.
      const mixed = explainMechanic("能量护盾 chaos bypass");
      expect(mixed.matched?.id).toBe("energy-shield-chaos-ci");
    });
  });

  describe("Issues #378 and #351 knowledge regression fixes", () => {
    it("corrects Origin Tower repeat Arbiter fortress auto-completion claim (#378)", () => {
      const sr = searchKnowledge("Origin Tower Arbiter non-quest complete fortress");
      expect(sr.coverage_gap).toBeUndefined();
      const arbiter = sr.results.find((r) => r.id === "arbiter-of-divinity-origin-tower");
      expect(arbiter).toBeDefined();
      const rulesText = arbiter!.rules.join("\n");
      expect(rulesText).not.toMatch(/reportedly completes the whole Precursor Fortress/i);
      expect(rulesText).toMatch(/does NOT automatically complete the entire Precursor Fortress/i);
      expect(rulesText).toMatch(/1\.0\.0/);
      expect(arbiter!.poe1Traps.join("\n")).toMatch(/does NOT|Do NOT claim[\s\S]*automatically completes/i);

      const ex = explainMechanic("arbiter of divinity origin tower");
      expect(ex.matched?.id).toBe("arbiter-of-divinity-origin-tower");
      expect(ex.matched?.rules.join("\n")).not.toMatch(/reportedly completes the whole Precursor Fortress/i);
    });

    it("returns The Withered Willow / Decanter of Madness amulet instilling steps (#351)", () => {
      const query = "how to anoint instill amulet Liquid Emotion PoE2";
      const sr = searchKnowledge(query);
      expect(sr.coverage_gap).toBeUndefined();
      expect(sr.results[0]?.id).toBe("amulet-instilling-withered-willow-decanter-1-0");

      const entry = sr.results[0]!;
      const body = [entry.topic, entry.summary, ...entry.rules, ...entry.poe1Traps].join("\n");
      expect(body).toMatch(/The Withered Willow/i);
      expect(body).toMatch(/Decanter of Madness/i);
      expect(body).toMatch(/3 Liquid Emotions/i);
      expect(body).toMatch(/right-clicking Liquid Emotions/i);
      expect(body).toMatch(/0\.4\.0/);

      const ex = explainMechanic(query);
      expect(ex.matched?.id).toBe("amulet-instilling-withered-willow-decanter-1-0");
    });
  });
});
