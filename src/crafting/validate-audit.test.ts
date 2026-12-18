import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import type { CraftPlanResult } from "../types.js";
import { guardMidCraft, guardPlan, runCraftValidate } from "./guard.js";
import type { MidCraftResultWithClassifiedMods } from "./midcraft.js";
import { parsePoe2Item } from "./parser.js";
import { actionKeys, itemStateFromText, validateCraftSequence, validateCraftStep, type CraftItemState } from "./validate.js";

const FEATHERED_RAIMENT_TEXT = `Item Class: Body Armours
Rarity: Rare
Damnation Curtain
Feathered Raiment
--------
Item Level: 82
--------
6% of Damage is taken from Mana before Life (implicit)
--------
+102 to maximum Life (fractured)
+116 to maximum Energy Shield
39% increased Energy Shield
Hits against you have 90% reduced Critical Damage Bonus
+41% to Fire Resistance
+36% to Lightning Resistance (desecrated)`;

const SIRENSCALE_GLOVES_FRACTURED_ONLY = `Item Class: Gloves
Rarity: Rare
Empyrean Claw
Sirenscale Gloves
--------
Item Level: 80
--------
+2 to Level of all Melee Skills (fractured)`;

const BREACH_RING_TEXT = `Item Class: Rings
Rarity: Rare
Tempest Circle
Breach Ring
--------
Item Level: 79
--------
+20% to Maximum Quality (implicit)
--------
20% increased Critical Spell Damage Bonus (fractured)
+221 to maximum Mana
18% increased Cast Speed
33% increased Mana Cost Efficiency of Spells
+9% to all Elemental Resistances (desecrated)`;

const SOLAR_AMULET_TEXT = `Item Class: Amulets
Rarity: Rare
Loath Idol
Solar Amulet
--------
Item Level: 83
--------
Allocates Arcane Intensity (enchant)
+10 to Spirit (implicit)
--------
Grants Skill: Spellslinger (fractured)
+20% to Maximum Quality (fractured)
+78 to maximum Energy Shield
+160 to maximum Mana
+4 to Level of all Spell Skills
26% increased Cast Speed (desecrated)`;

const LONG_BELT_TEXT = `Item Class: Belts
Rarity: Rare
Hypnotic Lash
Long Belt
--------
Item Level: 80
--------
16% increased Charm Effect Duration (implicit)
Has 2 Charm Slots (implicit)
--------
+339 to Armour (fractured)
+98 to maximum Mana (fractured)
Grants Skill: Purity of Ice (fractured)
129 to 179 Physical Thorns damage (fractured)
+2 to Level of all Minion Skills
+38% to Lightning Resistance (desecrated)`;

const LONG_BELT_4FRAC_TEXT = `Item Class: Belts
Rarity: Rare
Hypnotic Lash
Long Belt
--------
Item Level: 80
--------
+339 to Armour (fractured)
+98 to maximum Mana (fractured)
Grants Skill: Purity of Ice (fractured)
129 to 179 Physical Thorns damage (fractured)`;

describe("PoE2 1.0 crafting audit fixes in validate.ts", () => {
  describe("P0 (#7 Feathered Raiment): unreachable targets and hit_prob === 0", () => {
    it("blocks any Exalt/orb step carrying hit_prob === 0", () => {
      const rareBody: CraftItemState = {
        itemClass: "Body Armours",
        baseType: "Feathered Raiment",
        ilvl: 82,
        rarity: "rare",
        mods: [{ text: "+102 to maximum Life", side: "prefix", fractured: true }],
      };
      const stepRes = validateCraftStep(rareBody, { action: "Exalted Orb", hit_prob: 0 });
      expect(stepRes.result.status).toBe("blocked");
      expect(stepRes.result.reasons.join(" ")).toMatch(/hit_prob 0|unreachable/i);

      const seqRes = validateCraftSequence(
        { itemClass: "Body Armours", baseType: "Feathered Raiment", ilvl: 82, rarity: "normal", mods: [] },
        [{ action: "Orb of Transmutation -> Exalted Orb", hit_prob: 0 }],
      );
      expect(seqRes.verdict).toBe("invalid");
      expect(seqRes.blocked).toHaveLength(1);
    });

    it("blocks Exalt steps targeting Essence-only or missing 1.0 mods (0 reachable tiers in pool)", () => {
      const seq = validateCraftSequence(
        { itemClass: "Body Armours", baseType: "Feathered Raiment", ilvl: 82, rarity: "magic", mods: [{ text: "+116 to maximum Energy Shield", side: "prefix" }] },
        [
          "Regal Orb",
          'Exalted Orb for "Hits against you have #% reduced Critical Damage Bonus"',
        ],
      );
      expect(seq.verdict).toBe("invalid");
      expect(seq.steps[1]!.status).toBe("blocked");
      expect(seq.steps[1]!.reasons.join(" ")).toMatch(/0 matching tiers|cannot roll target/i);

      const amuOut = runCraftValidate({
        item: { itemClass: "Amulets", baseType: "Solar Amulet", ilvl: 83, rarity: "rare", mods: [] },
        steps: ['Exalted Orb for "+4 to Level of all Spell Skills"'],
      });
      expect(amuOut.verdict).toBe("invalid");

      const beltOut = runCraftValidate({
        item: { itemClass: "Belts", baseType: "Long Belt", ilvl: 80, rarity: "rare", mods: [] },
        steps: ['Exalted Orb for "+2 to Level of all Minion Skills"'],
      });
      expect(beltOut.verdict).toBe("invalid");
    });

    it("blocks targets gated out by ilvl or minModLevel while allowing reachable multi-target union labels", () => {
      const lowBoots: CraftItemState = {
        itemClass: "Boots",
        baseType: "Ornate Greaves",
        ilvl: 75,
        rarity: "rare",
        mods: [],
      };
      expect(
        validateCraftStep(lowBoots, { action: 'Exalted Orb for "35% increased Movement Speed"' }).result.status,
      ).toBe("blocked");
      expect(
        validateCraftStep({ ...lowBoots, ilvl: 83 }, { action: 'Exalted Orb for "35% increased Movement Speed"' }).result.status,
      ).toBe("ok");

      const focus: CraftItemState = {
        itemClass: "Foci",
        baseType: "Sacred Focus",
        ilvl: 82,
        rarity: "rare",
        mods: [],
      };
      expect(
        validateCraftStep(focus, { action: 'Perfect Exalted Orb for "+1 to Level of all Spell Skills"' }).result.status,
      ).toBe("blocked");
      expect(
        validateCraftStep(focus, { action: 'Exalted Orb for "+1 to Level of all Spell Skills + +# to maximum Mana"' }).result.status,
      ).toBe("ok");
    });
  });

  describe("P1 (#10, #11, #12): total affix cap (maxP + maxS) and Serle's Triumph", () => {
    it("blocks Exalts on full 6-mod items (#11 Solar Amulet, #12 Long Belt) even when mods have side: unknown", () => {
      const amuOut = runCraftValidate({
        item_text: SOLAR_AMULET_TEXT,
        steps: [
          "Exalted Orb",
          "Omen of Dextral Exaltation + Perfect Exalted Orb",
          "Omen of Sinistral Exaltation + Perfect Exalted Orb",
        ],
      });
      expect(amuOut.verdict).toBe("invalid");
      expect(amuOut.blocked).toHaveLength(3);
      expect(amuOut.blocked[0]!.reasons.join(" ")).toMatch(/6\/6 modifiers/);

      const beltOut = runCraftValidate({
        item_text: LONG_BELT_TEXT,
        steps: [
          "Exalted Orb",
          "Omen of Dextral Exaltation + Perfect Exalted Orb",
          "Omen of Sinistral Exaltation + Perfect Exalted Orb",
        ],
      });
      expect(beltOut.verdict).toBe("invalid");
      expect(beltOut.blocked).toHaveLength(3);
    });

    it("blocks Sinistral Exalt on #12 4-fractured Long Belt (3P+1S) while allowing Dextral Exalt", () => {
      const belt4 = runCraftValidate({
        item_text: LONG_BELT_4FRAC_TEXT,
        steps: [
          "Omen of Sinistral Exaltation + Exalted Orb",
          "Omen of Dextral Exaltation + Exalted Orb",
        ],
      });
      expect(belt4.steps[0]!.status).toBe("blocked");
      expect(belt4.steps[0]!.reasons.join(" ")).toMatch(/open prefix slot/);
      expect(belt4.steps[1]!.status).toBe("ok");
    });

    it("respects serle_triumph / Serle's Triumph (+1 Suffix Modifier allowed) for total cap and 4th suffix", () => {
      const sixModWithSerle: CraftItemState = {
        itemClass: "Bows",
        ilvl: 82,
        rarity: "rare",
        serle_triumph: true,
        mods: [
          { text: "+150% increased Physical Damage", side: "prefix" },
          { text: "Adds 20 to 40 Physical Damage", side: "prefix" },
          { text: "+100 to Accuracy Rating", side: "prefix" },
          { text: "15% increased Attack Speed", side: "suffix" },
          { text: "+35% to Fire Resistance", side: "suffix" },
          { text: "Mystery mod", side: "unknown" },
        ],
      };
      // Prefixes are full (3), total is 6/7 (serle_triumph raises suffix cap to 4, total cap to 7)
      expect(validateCraftStep(sixModWithSerle, { action: "Omen of Sinistral Exaltation + Exalted Orb" }).result.status).toBe("blocked");
      const seventh = validateCraftStep(sixModWithSerle, { action: "Omen of Dextral Exaltation + Exalted Orb" });
      expect(seventh.result.status).toBe("ok");
      // 8th mod is blocked at 7/7
      expect(validateCraftStep(seventh.next, { action: "Omen of Dextral Exaltation + Exalted Orb" }).result.status).toBe("blocked");

      const pastedSerle = `Item Class: Bows
Rarity: Rare
Test Bow
Warmonger Bow
--------
Item Level: 82
--------
+1 Suffix Modifier allowed (rune)
--------
+150% increased Physical Damage
Adds 20 to 40 Physical Damage
Adds 10 to 20 Cold Damage
15% increased Attack Speed
+35% to Fire Resistance
+35% to Cold Resistance`;
      const serleOut = runCraftValidate({
        item_text: pastedSerle,
        steps: ["Omen of Dextral Exaltation + Exalted Orb", "Exalted Orb"],
      });
      expect(serleOut.steps[0]!.status).toBe("ok");
      expect(serleOut.steps[1]!.status).toBe("blocked");
    });

    it("blocks Orb of Augmentation on a 2-mod Magic item even if one mod is side: unknown", () => {
      const magicFull: CraftItemState = {
        itemClass: "Rings",
        ilvl: 82,
        rarity: "magic",
        mods: [
          { text: "+80 to maximum Mana", side: "prefix" },
          { text: "Unknown Magic Suffix", side: "unknown" },
        ],
      };
      const aug = validateCraftStep(magicFull, { action: "Orb of Augmentation" });
      expect(aug.result.status).toBe("blocked");
      expect(aug.result.reasons.join(" ")).toMatch(/2\/2 modifiers/);
    });
  });

  describe("P1 (#10 Breach Ring): full-suffix blocking with Dextral Exaltation", () => {
    it("blocks Omen of Dextral Exaltation when suffixes >= maxS or total affixes hit cap", () => {
      const fullSuffixRing: CraftItemState = {
        itemClass: "Rings",
        baseType: "Breach Ring",
        ilvl: 79,
        rarity: "rare",
        mods: [
          { text: "+221 to maximum Mana", side: "prefix" },
          { text: "20% increased Critical Spell Damage Bonus", side: "suffix", fractured: true },
          { text: "18% increased Cast Speed", side: "suffix" },
          { text: "+9% to all Elemental Resistances", side: "suffix", desecrated: true },
        ],
      };
      const res = validateCraftStep(fullSuffixRing, { action: "Omen of Dextral Exaltation + Exalted Orb" });
      expect(res.result.status).toBe("blocked");
      expect(res.result.reasons.join(" ")).toMatch(/open suffix slot/);

      // Pasted 5-mod Breach Ring resolves to 2P + 3S (Crit Spell Damage Bonus = suffix, Ring Mana Cost Efficiency of Spells = prefix)
      const parsedRing = itemStateFromText(BREACH_RING_TEXT);
      expect(parsedRing.mods.find((m) => /Critical Spell Damage Bonus/i.test(m.text))?.side).toBe("suffix");
      expect(parsedRing.mods.find((m) => /Mana Cost Efficiency of Spells/i.test(m.text))?.side).toBe("prefix");

      // Dextral Exaltation (and suffix targets) are immediately blocked on 2P + 3S Breach Ring
      const dexImmediate = runCraftValidate({
        item_text: BREACH_RING_TEXT,
        steps: [
          "Omen of Dextral Exaltation + Exalted Orb",
          'Exalted Orb for "+#% to all Elemental Resistances"',
        ],
      });
      expect(dexImmediate.verdict).toBe("invalid");
      expect(dexImmediate.steps[0]!.status).toBe("blocked");
      expect(dexImmediate.steps[0]!.reasons.join(" ")).toMatch(/open suffix slot/);
      expect(dexImmediate.steps[1]!.status).toBe("blocked");

      // Prefix Exalt fills 6/6 (3P + 3S), after which both Sinistral & Dextral Exaltation block
      const seqOut = runCraftValidate({
        item_text: BREACH_RING_TEXT,
        steps: [
          'Omen of Sinistral Exaltation + Exalted Orb for "+# to maximum Life"',
          'Omen of Sinistral Exaltation + Perfect Exalted Orb for "+# to maximum Mana"',
          'Omen of Dextral Exaltation + Perfect Exalted Orb for "#% increased Cast Speed"',
        ],
      });
      expect(seqOut.steps[0]!.status).toBe("ok");
      expect(seqOut.steps[1]!.status).toBe("blocked");
      expect(seqOut.steps[2]!.status).toBe("blocked");
    });
  });

  describe("P1 (#8 Sirenscale Gloves): fractured duplicate blocking and sole fractured removal", () => {
    it("blocks rolling/adding a mod or mod group already present as fractured", () => {
      const out = runCraftValidate({
        item_text: SIRENSCALE_GLOVES_FRACTURED_ONLY,
        steps: ['Omen of Dextral Exaltation + Greater Exalted Orb for "+2 to Level of all Melee Skills"'],
      });
      expect(out.verdict).toBe("invalid");
      expect(out.blocked[0]!.reasons.join(" ")).toMatch(/fractured modifier/i);

      // Lower-tier fractured mod in same group also blocks rolling higher tier
      const t2FracGloves: CraftItemState = {
        itemClass: "Gloves",
        baseType: "Sirenscale Gloves",
        ilvl: 80,
        rarity: "rare",
        mods: [{ text: "+1 to Level of all Melee Skills", side: "suffix", fractured: true }],
      };
      expect(
        validateCraftStep(t2FracGloves, { action: "Omen of Dextral Exaltation + Exalted Orb", target: "+2 Melee Skills" }).result.status,
      ).toBe("blocked");

      // Unpooled fractured mod on Breach Ring blocks rolling that same mod
      const ringState = itemStateFromText(BREACH_RING_TEXT);
      expect(
        validateCraftStep(ringState, { action: "Chaos Orb", target: "#% increased Critical Spell Damage Bonus" }).result.status,
      ).toBe("blocked");

      // Essence duplicating a fractured mod is blocked
      const fracAttackBow: CraftItemState = {
        itemClass: "Bows",
        ilvl: 82,
        rarity: "rare",
        mods: [
          { text: "+2 to Level of all Attack Skills", side: "suffix", fractured: true },
          { text: "+50 to maximum Life", side: "prefix" },
        ],
      };
      const essDup = validateCraftStep(fracAttackBow, { action: "Perfect Essence of Battle" });
      expect(essDup.result.status).toBe("blocked");
      expect(essDup.result.reasons.join(" ")).toMatch(/fractured/i);
    });

    it("blocks Annul/Chaos on a sole fractured mod (directly and after removing the last non-fractured mod)", () => {
      const soleFrac = itemStateFromText(SIRENSCALE_GLOVES_FRACTURED_ONLY);
      for (const action of [
        "Orb of Annulment",
        "Omen of Dextral Annulment + Orb of Annulment",
        "Chaos Orb",
        "Omen of Whittling + Chaos Orb",
      ]) {
        const res = validateCraftStep(soleFrac, { action });
        expect(res.result.status, action).toBe("blocked");
        expect(res.result.reasons.join(" ")).toMatch(/non-fractured/i);
      }

      const oneNonFracPlusSoleFrac: CraftItemState = {
        itemClass: "Gloves",
        baseType: "Sirenscale Gloves",
        ilvl: 80,
        rarity: "rare",
        mods: [
          { text: "+2 to Level of all Melee Skills", side: "suffix", fractured: true },
          { text: "+25 to maximum Life", side: "prefix" },
        ],
      };
      const seq = validateCraftSequence(oneNonFracPlusSoleFrac, ["Orb of Annulment", "Chaos Orb"]);
      expect(seq.steps[0]!.status).toBe("ok");
      expect(seq.steps[0]!.deterministic).toBe(true);
      expect(seq.steps[1]!.status).toBe("blocked");
      expect(seq.steps[1]!.reasons.join(" ")).toMatch(/non-fractured/i);
    });
  });

  describe("P1 (#6, #7): PoE2 1.0 Magic-only & Rare-replace Essence rules", () => {
    it("enforces Magic starting rarity on Lesser/Normal/Greater Essences with clear messages", () => {
      const normalHelm: CraftItemState = { itemClass: "Helmets", baseType: "Guardian Greathelm", ilvl: 82, rarity: "normal", mods: [] };
      const rareHelm: CraftItemState = { itemClass: "Helmets", baseType: "Guardian Greathelm", ilvl: 82, rarity: "rare", mods: [{ text: "+38% to Fire Resistance", side: "suffix", fractured: true }] };
      const magicHelm: CraftItemState = { itemClass: "Helmets", baseType: "Guardian Greathelm", ilvl: 82, rarity: "magic", mods: [{ text: "+38% to Fire Resistance", side: "suffix" }] };

      for (const essence of ["Lesser Essence of the Body", "Normal Essence of the Body", "Greater Essence of the Body"]) {
        const onNorm = validateCraftStep(normalHelm, { action: essence });
        expect(onNorm.result.status).toBe("blocked");
        expect(onNorm.result.reasons.join(" ")).toMatch(/Magic only.*needs magic starting rarity/i);

        const onRare = validateCraftStep(rareHelm, { action: essence });
        expect(onRare.result.status).toBe("blocked");
        expect(onRare.result.reasons.join(" ")).toMatch(/Magic only.*needs magic starting rarity/i);

        const onMagic = validateCraftStep(magicHelm, { action: essence });
        expect(onMagic.result.status).toBe("ok");
        expect(onMagic.next.rarity).toBe("rare");
      }

      const transmuteThenEss = validateCraftStep(normalHelm, { action: "Orb of Transmutation -> Greater Essence of the Body" });
      expect(transmuteThenEss.result.status).toBe("ok");
      expect(transmuteThenEss.next.rarity).toBe("rare");
    });

    it("enforces PoE2 1.0 Perfect Essence Rare-replace rules on #7 Feathered Raiment", () => {
      const normalBody: CraftItemState = { itemClass: "Body Armours", baseType: "Feathered Raiment", ilvl: 82, rarity: "normal", mods: [] };
      const magicBody: CraftItemState = { itemClass: "Body Armours", baseType: "Feathered Raiment", ilvl: 82, rarity: "magic", mods: [{ text: "+116 to maximum Energy Shield", side: "prefix" }] };
      const blankRareBody: CraftItemState = { itemClass: "Body Armours", baseType: "Feathered Raiment", ilvl: 82, rarity: "rare", mods: [] };

      for (const st of [normalBody, magicBody]) {
        const r = validateCraftStep(st, { action: "Perfect Essence of Seeking" });
        expect(r.result.status).toBe("blocked");
        expect(r.result.reasons.join(" ")).toMatch(/Rare only.*needs rare starting rarity/i);
      }

      const blankRes = validateCraftStep(blankRareBody, { action: "Perfect Essence of Seeking" });
      expect(blankRes.result.status).toBe("blocked");
      expect(blankRes.result.reasons.join(" ")).toMatch(/non-fractured/i);

      // Rare with 1 non-fractured suffix -> Dextral Crystallisation + Perfect Essence of Seeking succeeds deterministically
      const bodyWithJunkSuffix: CraftItemState = {
        itemClass: "Body Armours",
        baseType: "Feathered Raiment",
        ilvl: 82,
        rarity: "rare",
        mods: [
          { text: "+102 to maximum Life", side: "prefix", fractured: true },
          { text: "+116 to maximum Energy Shield", side: "prefix" },
          { text: "+36% to Lightning Resistance", side: "suffix" },
        ],
      };
      const okSeeking = validateCraftStep(bodyWithJunkSuffix, {
        action: "Omen of Dextral Crystallisation + Perfect Essence of Seeking",
      });
      expect(okSeeking.result.status).toBe("ok");
      expect(okSeeking.next.mods.some((m) => /reduced Critical Damage Bonus/i.test(m.text))).toBe(true);

      // Full 3 suffixes + Sinistral Crystallisation (removes prefix) cannot fit Seeking's suffix mod
      const fullSuffixBody: CraftItemState = {
        itemClass: "Body Armours",
        baseType: "Feathered Raiment",
        ilvl: 82,
        rarity: "rare",
        mods: [
          { text: "+102 to maximum Life", side: "prefix", fractured: true },
          { text: "+116 to maximum Energy Shield", side: "prefix" },
          { text: "+41% to Fire Resistance", side: "suffix" },
          { text: "+36% to Lightning Resistance", side: "suffix" },
          { text: "+36% to Cold Resistance", side: "suffix" },
        ],
      };
      const wrongCryst = validateCraftStep(fullSuffixBody, {
        action: "Omen of Sinistral Crystallisation + Perfect Essence of Seeking",
      });
      expect(wrongCryst.result.status).toBe("blocked");
      expect(wrongCryst.result.reasons.join(" ")).toMatch(/open suffix slot/);

      // Full 6-mod Feathered Raiment pasted item still allows Perfect Essence + Dextral Crystallisation (removes 1 suffix, adds 1 suffix)
      const pastedBody = itemStateFromText(FEATHERED_RAIMENT_TEXT);
      expect(
        validateCraftStep(pastedBody, { action: "Omen of Dextral Crystallisation + Perfect Essence of Seeking" }).result.status,
      ).toBe("ok");
    });
  });

  describe("P1 (#18 Slipstrike Vest, #23 Sekhema Sandals) & P2 (#21 Ancestral Tiara): 1.0 suffix inference and baseType schema", () => {
    it("infers suffix for unpooled 1.0 mods (#18 Evasion->Ele DR, #23 Immune to Chill, Cost Efficiency, Per Enemy Killed) and blocks Dextral Exaltation", () => {
      const slipstrike5ModText = `Item Class: Body Armours
Rarity: Rare
Armageddon Ward
Slipstrike Vest
--------
Item Level: 82
--------
13% of Evasion Rating also grants Elemental Damage reduction (fractured)
+320 to Evasion Rating
35% increased Evasion Rating
+41% to Fire Resistance
Gain Deflection Rating equal to 25% of Evasion Rating`;
      const slipState = itemStateFromText(slipstrike5ModText);
      expect(slipState.mods.find((m) => /also grants Elemental Damage reduction/i.test(m.text))?.side).toBe("suffix");

      // 2P + 3S: Dextral Exaltation must block, Sinistral Exaltation must pass
      const slipVal = runCraftValidate({
        item_text: slipstrike5ModText,
        steps: ["Omen of Dextral Exaltation + Exalted Orb"],
      });
      expect(slipVal.verdict).toBe("invalid");
      expect(slipVal.blocked[0]!.reasons.join(" ")).toMatch(/open suffix slot/);
      expect(
        validateCraftStep(slipState, { action: "Omen of Sinistral Exaltation + Exalted Orb" }).result.status,
      ).toBe("ok");

      const sekhema5ModText = `Item Class: Boots
Rarity: Rare
Vengeance Track
Sekhema Sandals
--------
Item Level: 82
--------
Immune to Chill (fractured)
35% increased Movement Speed
+60 to maximum Energy Shield
+42% to Cold Resistance
+18% to Chaos Resistance (desecrated)`;
      const sekState = itemStateFromText(sekhema5ModText);
      expect(sekState.mods.find((m) => /Immune to Chill/i.test(m.text))?.side).toBe("suffix");
      expect(
        validateCraftStep(sekState, { action: "Omen of Dextral Exaltation + Exalted Orb" }).result.status,
      ).toBe("blocked");
      expect(
        validateCraftStep(sekState, { action: 'Omen of Sinistral Exaltation + Exalted Orb for "#% increased Energy Shield"' }).result.status,
      ).toBe("ok");

      // Structured item with explicit side: "unknown" also infers suffix for missing 1.0 suffix patterns
      const structured2P3S: CraftItemState = {
        itemClass: "Rings",
        ilvl: 80,
        rarity: "rare",
        mods: [
          { text: "+80 to maximum Life", side: "prefix" },
          { text: "+120 to maximum Mana", side: "prefix" },
          { text: "12% increased Cost Efficiency of Attacks", side: "unknown" },
          { text: "Gain 13 Mana per enemy killed", side: "unknown" },
          { text: "Immune to Bleeding", side: "unknown" },
        ],
      };
      expect(
        validateCraftStep(structured2P3S, { action: "Omen of Dextral Exaltation + Exalted Orb" }).result.status,
      ).toBe("blocked");
      expect(
        validateCraftStep(structured2P3S, { action: "Omen of Sinistral Exaltation + Exalted Orb" }).result.status,
      ).toBe("ok");
    });

    it("P2 #21 (Ancestral Tiara): exposes baseType in poe2_craft_validate schema and resolves Helmets (INT) instead of Helmets (BASE)", async () => {
      const handle = createExileMcpMcpHandler({ profile: "full" });
      const listRes = await handle({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
      const tools = (listRes?.result as { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> }).tools;
      const validateTool = tools.find((t) => t.name === "poe2_craft_validate");
      const itemProps = ((validateTool?.inputSchema as { properties?: Record<string, unknown> })?.properties?.item as {
        properties?: Record<string, unknown>;
      })?.properties;
      expect(itemProps).toHaveProperty("baseType");

      // With baseType: "Ancestral Tiara", Step 4 #% increased Energy Shield passes valid
      const okRes = await handle({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "poe2_craft_validate",
          arguments: {
            item: {
              itemClass: "Helmets",
              baseType: "Ancestral Tiara",
              ilvl: 81,
              rarity: "rare",
              mods: [
                { text: "+430 to Accuracy Rating", side: "suffix", fractured: true },
                { text: "+66 to maximum Energy Shield", side: "prefix" },
                { text: "+30% to Cold Resistance", side: "suffix" },
              ],
            },
            steps: ['Omen of Sinistral Exaltation + Exalted Orb for "#% increased Energy Shield"'],
          },
        },
      });
      const okBody = JSON.parse((okRes?.result as { content: Array<{ text: string }> }).content[0]!.text);
      expect(okBody.verdict).toBe("valid");

      // Without baseType, Helmets (BASE) still blocks #% increased Energy Shield with a clear baseType hint
      const baseOnlyOut = runCraftValidate({
        item: {
          itemClass: "Helmets",
          ilvl: 81,
          rarity: "rare",
          mods: [],
        },
        steps: ['Omen of Sinistral Exaltation + Exalted Orb for "#% increased Energy Shield"'],
      });
      expect(baseOnlyOut.verdict).toBe("invalid");
      expect(baseOnlyOut.blocked[0]!.reasons.join(" ")).toMatch(/Helmets \(BASE\).*baseType/i);
    });
  });

  describe("Set C #27 (Honed Dagger) hybrid merge & Conquerors 1.0.0c / Runeforged legality", () => {
    it("merges 2-line hybrid Physical%/Accuracy into 1 prefix on #27 Honed Dagger midText (5 mods, 0P/1S open, not 6/6)", () => {
      const honedDaggerMidText = `Item Class: Daggers
Rarity: Rare
Gloom Song
Honed Dagger
--------
Item Level: 80
--------
31% increased Physical Damage
Adds 29 to 44 Cold Damage
Adds 2 to 55 Lightning Damage
+71 to Accuracy Rating
+1 to Shade Limit
+5 to Maximum Darkness`;

      const state = itemStateFromText(honedDaggerMidText);
      expect(state.mods).toHaveLength(5);
      expect(state.mods.some((m) => /31% increased Physical Damage \/ \+71 to Accuracy Rating/i.test(m.text) && m.side === "prefix")).toBe(true);

      const okExalt = runCraftValidate({
        item_text: honedDaggerMidText,
        steps: ["Omen of Dextral Exaltation + Exalted Orb"],
      });
      expect(okExalt.verdict).toBe("valid");
      expect(okExalt.steps[0]!.status).toBe("ok");

      const okDesecrate = runCraftValidate({
        item_text: honedDaggerMidText,
        steps: ["Desecrate (Preserved Bone)"],
      });
      expect(okDesecrate.verdict).toBe("valid");

      const blockedSinistral = runCraftValidate({
        item_text: honedDaggerMidText,
        steps: ["Omen of Sinistral Exaltation + Exalted Orb"],
      });
      expect(blockedSinistral.verdict).toBe("invalid");
      expect(blockedSinistral.blocked[0]!.reasons.join(" ")).toMatch(/open prefix slot/);
    });

    it("enforces Sanguar Resin/Thread/Oil ilvl <= 35 and rejects Normal->Rare or fracturing expectations", () => {
      const rareLowBelt: CraftItemState = {
        itemClass: "Belts",
        baseType: "Long Belt",
        ilvl: 35,
        rarity: "rare",
        mods: [{ text: "+35 to maximum Life", side: "prefix" }],
      };
      expect(validateCraftStep(rareLowBelt, { action: "Sanguar Thread" }).result.status).toBe("ok");
      expect(validateCraftStep({ ...rareLowBelt, ilvl: 36 }, { action: "Sanguar Thread" }).result.status).toBe("blocked");
      expect(validateCraftStep({ ...rareLowBelt, rarity: "normal", mods: [] }, { action: "Sanguar Thread" }).result.status).toBe("blocked");

      const badExpectation = validateCraftStep(rareLowBelt, { action: "Sanguar Thread to fracture mod" });
      expect(badExpectation.result.status).toBe("blocked");
      expect(badExpectation.result.reasons.join(" ")).toMatch(/do not fracture/i);
    });

    it("allows stacking N Forgemarks + 1 Bloodvial before Reforge, and blocks already-fractured Forgemark or 2nd Reforge", () => {
      const unfracturedBelt: CraftItemState = {
        itemClass: "Belts",
        baseType: "Long Belt",
        ilvl: 80,
        rarity: "rare",
        mods: [
          { text: "+339 to Armour", side: "prefix" },
          { text: "+98 to maximum Mana", side: "prefix" },
          { text: "129 to 179 Physical Thorns damage", side: "prefix" },
          { text: "+30% to Fire Resistance", side: "suffix" },
        ],
      };

      // Combined batch: 3 Forgemarks + 1 Bloodvial + Reforge on 4 distinct non-fractured, non-Desecrated mods
      const batchRes = validateCraftStep(unfracturedBelt, {
        action: "3x Incurable Hide Forgemark + Bloodvial of Sevira + Reforge",
      });
      expect(batchRes.result.status).toBe("ok");
      expect(batchRes.next.reforgedOnce).toBe(true);

      // 2nd Reforge / Forgemark after reforgedOnce is blocked
      const secondFm = validateCraftStep(batchRes.next, { action: "Incurable Hide Forgemark" });
      expect(secondFm.result.status).toBe("blocked");
      expect(secondFm.result.reasons.join(" ")).toMatch(/already been reforged/i);

      // Sequential pre-reforge stacking: N Forgemarks + 1 Bloodvial -> Reforge, then 2nd Reforge blocked
      const seq = validateCraftSequence(unfracturedBelt, [
        "Incurable Hide Forgemark",
        "Incurable Hide Forgemark",
        "Bloodvial of Sevira",
        "Reforge at Varric's Reforging Bench",
        "Reforge",
      ]);
      expect(seq.steps[0]!.status).toBe("ok");
      expect(seq.steps[1]!.status).toBe("ok");
      expect(seq.steps[2]!.status).toBe("ok");
      expect(seq.steps[3]!.status).toBe("ok");
      expect(seq.steps[4]!.status).toBe("blocked");

      // Already-fractured item blocks fracturing Forgemarks
      const fracturedBelt = itemStateFromText(LONG_BELT_4FRAC_TEXT);
      const fracFm = validateCraftStep(fracturedBelt, { action: "Incurable Hide Forgemark" });
      expect(fracFm.result.status).toBe("blocked");
      expect(fracFm.result.reasons.join(" ")).toMatch(/already has a Fractured modifier/i);

      // Bloodvial targeting exclusive Bloodforged mod does not fail base pool lookup
      const bvTarget = validateCraftStep(unfracturedBelt, {
        action: 'Bloodvial of Sevira for "Grants Skill: Purity of Ice"',
      });
      expect(bvTarget.result.status).toBe("ok");
    });

    it("emits a non-blocking Runeforged warning (Runic Ward / Verisium Anvil un-fracture risk) when fractured or Bloodforged Grants Skill mods are present", () => {
      const runeforgedGloves: CraftItemState = {
        itemClass: "Gloves",
        baseType: "Runeforged Grim Gloves",
        ilvl: 82,
        rarity: "rare",
        mods: [
          { text: "+120 to maximum Life", side: "prefix", fractured: true },
          { text: "Grants Skill: Spellslinger", side: "suffix", fractured: true },
        ],
      };

      const stepRes = validateCraftStep(runeforgedGloves, { action: "Omen of Dextral Exaltation + Exalted Orb" });
      expect(stepRes.result.status).toBe("ok");
      expect(
        stepRes.result.risks.some(
          (r) =>
            r.severity === "warn" &&
            /Runic Ward/i.test(r.text) &&
            /Verisium Anvil/i.test(r.text) &&
            /un-fracture/i.test(r.text) &&
            /Grants Skill:/i.test(r.text),
        ),
      ).toBe(true);
    });
  });

  describe("PoE2 1.0 creator guide & Set D validator/guard fixes", () => {
    const rareStaff = (over: Partial<CraftItemState> = {}): CraftItemState => ({
      itemClass: "Staves",
      baseType: "Chiming Staff",
      ilvl: 82,
      rarity: "rare",
      mods: [
        { text: "+4 to Level of all Spell Skills", side: "prefix", keep: true },
        { text: "+25% to Fire Resistance", side: "suffix" },
      ],
      ...over,
    });

    it("P0: blocks removed 1.0.0 Omens (Homogenising, Coronation, Sinistral/Dextral Alchemy, Greater Annulment, and Chaotic Ritual)", () => {
      const removed = [
        "Omen of Homogenising Exaltation + Exalted Orb",
        "Omen of Homogenising Coronation + Regal Orb",
        "Omen of Homogenising Exaltation",
        "Omen of Sinistral Coronation + Regal Orb",
        "Omen of Dextral Coronation + Regal Orb",
        "Omen of Sinistral Alchemy + Orb of Alchemy",
        "Omen of Dextral Alchemy + Orb of Alchemy",
        "Omen of Greater Annulment + Orb of Annulment",
        "Omen of Chaotic Rarity + Chaos Orb",
        "Omen of Chaotic Quantity",
        "Omen of Chaotic Monsters",
        "Omen of Chaotic Effectiveness",
        "Omen of Corruption + Vaal Orb",
        "Omen of Corruption",
        "Omen of Recombination",
        "Expedition Recombinator",
      ];
      for (const action of removed) {
        const start = /Coronation/.test(action)
          ? rareStaff({ rarity: "magic" })
          : /Alchemy/.test(action)
            ? rareStaff({ rarity: "normal", mods: [] })
            : rareStaff();
        const res = validateCraftStep(start, { action });
        expect(res.result.status, action).toBe("blocked");
        expect(res.result.reasons.join(" "), action).toMatch(/removed|disabled|no longer obtainable/i);
      }
    });

    it("P0: recognizes all 13 Verisium Remnant Alloys as rare_replace (crafted) and allows Crystallisation on Alloys", () => {
      const alloys = [
        "Adaptive Alloy",
        "Celestial Alloy",
        "Cyclonic Alloy",
        "Expansive Alloy",
        "Mystic Alloy",
        "Prismatic Alloy",
        "Protective Alloy",
        "Runic Alloy",
        "Sovereign Alloy",
        "Swift Alloy",
        "The Runebinder's Alloy",
        "The Runefather's Alloy",
        "Transcendent Alloy",
      ];
      for (const alloy of alloys) {
        const res = validateCraftStep(rareStaff(), { action: alloy });
        expect(res.result.status, alloy).toBe("ok");
        expect(res.next.mods.some((m) => m.crafted), alloy).toBe(true);
        expect(validateCraftStep(rareStaff({ rarity: "magic" }), { action: alloy }).result.status, alloy).toBe("blocked");
      }

      // Lexyu Chiming Staff: Omen of Dextral Crystallisation + Transcendent Alloy replaces suffix cleanly
      const dexTrans = validateCraftStep(rareStaff(), {
        action: 'Omen of Dextral Crystallisation + Transcendent Alloy for "Cast Speed"',
      });
      expect(dexTrans.result.status).toBe("ok");
      expect(dexTrans.next.mods.some((m) => /Cast Speed/i.test(m.text) && m.side === "suffix" && m.crafted)).toBe(true);
      expect(dexTrans.next.mods.some((m) => m.text === "+4 to Level of all Spell Skills")).toBe(true);

      // Sinistral Crystallisation on full 3-suffix item blocks Transcendent Alloy (no open suffix)
      const fullSuffixStaff = rareStaff({
        mods: [
          { text: "+4 to Level of all Spell Skills", side: "prefix", keep: true },
          { text: "+25% to Fire Resistance", side: "suffix" },
          { text: "+25% to Cold Resistance", side: "suffix" },
          { text: "+25% to Lightning Resistance", side: "suffix" },
        ],
      });
      const wrongSide = validateCraftStep(fullSuffixStaff, {
        action: "Omen of Sinistral Crystallisation + Transcendent Alloy",
      });
      expect(wrongSide.result.status).toBe("blocked");
      expect(wrongSide.result.reasons.join(" ")).toMatch(/open suffix slot/);
    });

    it("P0: enforces 1-Crafted-Modifier cap, models Astrid's Creativity (Socket-bound), and parses maxCraftedMods", () => {
      // Greater Essence marks crafted: true -> 2nd crafted mod (Transcendent Alloy) is blocked without Astrid's Creativity
      const magicStaff = rareStaff({
        rarity: "magic",
        mods: [
          { text: "+4 to Level of all Spell Skills", side: "prefix", keep: true },
          { text: "+25% to Fire Resistance", side: "suffix" },
        ],
      });
      const seqNoAstrid = validateCraftSequence(magicStaff, [
        "Greater Essence of Sorcery",
        "Omen of Dextral Crystallisation + Transcendent Alloy",
      ]);
      expect(seqNoAstrid.verdict).toBe("invalid");
      expect(seqNoAstrid.steps[0]!.status).toBe("ok");
      expect(seqNoAstrid.steps[0]!.item_after.mods.some((m) => m.crafted && m.essence)).toBe(true);
      expect(seqNoAstrid.steps[1]!.status).toBe("blocked");
      expect(seqNoAstrid.steps[1]!.reasons.join(" ")).toMatch(/1 crafted modifier|Astrid's Creativity/i);

      // Anime princess flow: Greater Essence -> fill suffixes -> Socket Astrid's Creativity -> Transcendent Alloy -> overwrite blocked (Socket-bound)
      const seqWithAstrid = validateCraftSequence(magicStaff, [
        "Greater Essence of Sorcery",
        "Omen of Dextral Exaltation + Perfect Exalted Orb",
        "Omen of Dextral Exaltation + Perfect Exalted Orb",
        "Socket Astrid's Creativity",
        "Omen of Dextral Crystallisation + Transcendent Alloy",
        "Overwrite Astrid's Creativity with Iron Rune",
      ]);
      expect(seqWithAstrid.steps[0]!.status).toBe("ok");
      expect(seqWithAstrid.steps[1]!.status).toBe("ok");
      expect(seqWithAstrid.steps[2]!.status).toBe("ok");
      expect(seqWithAstrid.steps[3]!.status).toBe("ok");
      expect(seqWithAstrid.steps[3]!.item_after.astridCreativity).toBe(true);
      expect(seqWithAstrid.steps[3]!.item_after.maxCraftedMods).toBe(2);
      expect(seqWithAstrid.steps[4]!.status).toBe("ok");
      expect(seqWithAstrid.steps[4]!.item_after.mods.filter((m) => m.crafted)).toHaveLength(2);
      expect(seqWithAstrid.steps[5]!.status).toBe("blocked");
      expect(seqWithAstrid.steps[5]!.reasons.join(" ")).toMatch(/Socket-bound|2 crafted modifiers/i);

      // #68 Balanced Longsword text parsing extracts maxCraftedMods: 2 and astridCreativity: true
      const astridText = `Item Class: One Hand Swords
Rarity: Rare
Doom Edge
Balanced Longsword
--------
Item Level: 83
--------
Can have 1 additional Crafted Modifier (rune)
--------
150% increased Physical Damage (crafted)
Adds 20 to 40 Cold Damage`;
      const parsed = itemStateFromText(astridText);
      expect(parsed.astridCreativity).toBe(true);
      expect(parsed.maxCraftedMods).toBe(2);
      expect(validateCraftStep(parsed, { action: "Perfect Essence of Haste" }).result.status).toBe("ok");
    });

    it("P1: un-omened rare_replace on full 3P/3S Rare or 2P/2S Jewel removes from target side ONLY (0% collateral risk)", () => {
      const fullSword: CraftItemState = {
        itemClass: "Two Hand Swords",
        baseType: "Ancestral Sword",
        ilvl: 82,
        rarity: "rare",
        mods: [
          { text: "+160% increased Physical Damage", side: "prefix", keep: true },
          { text: "Adds 30 to 60 Physical Damage", side: "prefix", keep: true },
          { text: "+120 to Accuracy Rating", side: "prefix", keep: true },
          { text: "18% increased Attack Speed", side: "suffix" },
          { text: "+35% to Fire Resistance", side: "suffix" },
          { text: "+35% to Cold Resistance", side: "suffix" },
        ],
      };
      const essBattle = validateCraftStep(fullSword, { action: "Perfect Essence of Battle" });
      expect(essBattle.result.status).toBe("ok");
      expect(essBattle.result.risks.some((r) => r.severity === "high")).toBe(false);
      expect(essBattle.result.risks.some((r) => /no open suffix slot/i.test(r.text))).toBe(false);

      // If all 3 suffixes are fractured on 3P/3S, un-omened suffix Essence must block rather than touch prefixes
      const allFracSuffixSword = {
        ...fullSword,
        mods: fullSword.mods.map((m) => (m.side === "suffix" ? { ...m, fractured: true } : m)),
      };
      expect(validateCraftStep(allFracSuffixSword, { action: "Perfect Essence of Battle" }).result.status).toBe("blocked");
    });

    it("P1: allows 6-mod Rare Desecrate save (honoring Sinistral/Dextral Necromancy) while still blocking if already Desecrated", () => {
      const fullRare: CraftItemState = {
        itemClass: "Bows",
        baseType: "Warmonger Bow",
        ilvl: 82,
        rarity: "rare",
        mods: [
          { text: "+160% increased Physical Damage", side: "prefix" },
          { text: "Adds 25 to 50 Physical Damage", side: "prefix" },
          { text: "Adds 15 to 30 Cold Damage", side: "prefix" },
          { text: "18% increased Attack Speed", side: "suffix", keep: true },
          { text: "+35% to Fire Resistance", side: "suffix", keep: true },
          { text: "+4 to Level of all Projectile Skills", side: "suffix", keep: true },
        ],
      };
      const unomened = validateCraftStep(fullRare, { action: "Desecrate (Preserved Jawbone)" });
      expect(unomened.result.status).toBe("ok");
      expect(unomened.result.deterministic).toBe(false);
      expect(unomened.result.risks.some((r) => r.severity === "high")).toBe(true);

      // Sinistral Necromancy restricts removal to Prefix only (0% risk to Suffix keepers!)
      const sinistral = validateCraftStep(fullRare, {
        action: 'Omen of Sinistral Necromancy + Preserved Jawbone for "increased Physical Damage"',
      });
      expect(sinistral.result.status).toBe("ok");
      expect(sinistral.result.risks.some((r) => r.severity === "high")).toBe(false);

      // Already desecrated 6-mod item remains blocked
      const alreadyDes = {
        ...fullRare,
        mods: fullRare.mods.map((m, i) => (i === 0 ? { ...m, desecrated: true } : m)),
      };
      expect(validateCraftStep(alreadyDes, { action: "Desecrate (Preserved Jawbone)" }).result.status).toBe("blocked");
    });

    it("P1: defaults Jewels to 2P/2S, recognizes Liquid Emotions & Raw Bloodstone, and preserves 3P/3S on Sapphire Ring", () => {
      const fullJewel: CraftItemState = {
        itemClass: "Sapphire",
        ilvl: 82,
        rarity: "rare",
        mods: [
          { text: "12% increased Spell Damage", side: "prefix", keep: true },
          { text: "10% increased maximum Energy Shield", side: "prefix", keep: true },
          { text: "4% increased Cast Speed", side: "suffix" },
          { text: "15% increased Critical Damage Bonus for Spells", side: "suffix" },
        ],
      };
      expect(validateCraftStep(fullJewel, { action: "Exalted Orb" }).result.status).toBe("blocked");
      expect(validateCraftStep(fullJewel, { action: "Omen of Dextral Exaltation + Exalted Orb" }).result.status).toBe("blocked");

      // Sapphire Ring is NOT a jewel and stays 3P/3S
      const ring4Mod: CraftItemState = { ...fullJewel, itemClass: "Rings", baseType: "Sapphire Ring" };
      expect(validateCraftStep(ring4Mod, { action: "Exalted Orb" }).result.status).toBe("ok");

      // Un-omened Liquid Disgust (Suffix) on 2P/2S Jewel replaces Suffix only (0% risk to Prefix keepers)
      for (const liq of [
        "Liquid Emotion",
        "Liquid Disgust",
        "Liquid Paranoia",
        "Liquid Envy",
        "Liquid Fear",
        "Liquid Despair",
        "Liquid Guilt",
        "Liquid Greed",
        "Liquid Ire",
        "Liquid Suffering",
        "Liquid Isolation",
      ]) {
        expect(validateCraftStep(fullJewel, { action: liq }).result.status, liq).toBe("ok");
        expect(validateCraftStep({ ...fullJewel, rarity: "magic" }, { action: liq }).result.status, liq).toBe("blocked");
        expect(validateCraftStep(ring4Mod, { action: liq }).result.status, liq).toBe("blocked");
      }
      const disgust = validateCraftStep(fullJewel, { action: "Liquid Disgust" });
      expect(disgust.result.risks.some((r) => r.severity === "high")).toBe(false);

      // Raw Bloodstone Jewel Forgemark
      expect(validateCraftStep(fullJewel, { action: "Raw Bloodstone + Reforge" }).result.status).toBe("ok");
      expect(validateCraftStep(ring4Mod, { action: "Raw Bloodstone" }).result.status).toBe("blocked");
      expect(
        validateCraftStep(
          { ...fullJewel, mods: fullJewel.mods.map((m, i) => (i === 0 ? { ...m, fractured: true } : m)) },
          { action: "Raw Bloodstone" },
        ).result.status,
      ).toBe("blocked");
    });

    it("P1/P2: validates Flux, Omen of Putrefaction, Hinekora's Lock, and Omen of Sanctification", () => {
      for (const flux of ["Blazing Flux", "Chilling Flux", "Crackling Flux", "Void Flux", "Perfect Flux"]) {
        const res = validateCraftStep(rareStaff(), { action: flux });
        expect(res.result.status, flux).toBe("ok");
      }

      const lockRes = validateCraftStep(rareStaff(), { action: "Hinekora's Lock" });
      expect(lockRes.result.status).toBe("ok");
      expect(lockRes.next.corrupted).toBeUndefined();

      const putreSeq = validateCraftSequence(rareStaff(), [
        "Omen of Putrefaction + Preserved Rib",
        "Exalted Orb",
      ]);
      expect(putreSeq.steps[0]!.status).toBe("ok");
      expect(putreSeq.steps[0]!.risks.some((r) => /Quality and Sockets BEFORE/i.test(r.text))).toBe(true);
      expect(putreSeq.steps[0]!.item_after.corrupted).toBe(true);
      expect(putreSeq.steps[1]!.status).toBe("blocked");

      const sanctSeq = validateCraftSequence(rareStaff(), [
        "Omen of Sanctification + Divine Orb",
        "Divine Orb",
      ]);
      expect(sanctSeq.steps[0]!.status).toBe("ok");
      expect(sanctSeq.steps[0]!.item_after.corrupted).toBe(true);
      expect(sanctSeq.steps[1]!.status).toBe("blocked");
    });

    it("guardPlan P0 & P1: honors starting_rarity (catches illegal Normal-start Exalt) and forwards Serle's Triumph 4-suffix capacity", () => {
      const bowPool = resolveBundledModPool("Warmonger Bow")!;
      const illegalNormalPlan = {
        base: "Warmonger Bow",
        ilvl: 82,
        targets: ["increased Attack Speed"],
        starting_rarity: "normal",
        recommended_strategy: "Exalted Orb",
        steps: [{ step: 1, action: "Exalted Orb", cost_exalted: 1, hit_prob: 0.1, notes: "" }],
        expected_cost_exalted: 10,
        p10_exalted: 5,
        p50_exalted: 10,
        p80_exalted: 15,
        p95_exalted: 20,
        buy_exalted: null,
        bailout_exalted: 15,
        trade_vs_craft: "UNPRICED",
        sims: 50,
        provenance: "test",
      } as CraftPlanResult & { starting_rarity: "normal" };
      const guardedIllegal = guardPlan(bowPool, 82, illegalNormalPlan);
      expect(guardedIllegal.validation.blocked).toBe(1);
      expect(guardedIllegal.validation.verdict).toBe("invalid-steps-removed");

      // Unfractured plan without starting_rarity also blocks Exalted Orb Step 1
      const noRarityPlan = { ...illegalNormalPlan };
      delete (noRarityPlan as { starting_rarity?: string }).starting_rarity;
      expect(guardPlan(bowPool, 82, noRarityPlan).validation.blocked).toBe(1);

      // Plan starting with Orb of Alchemy passes cleanly
      const alchemyPlan = {
        ...illegalNormalPlan,
        steps: [{ step: 1, action: "Orb of Alchemy", cost_exalted: 1, hit_prob: 0.1, notes: "" }],
      };
      expect(guardPlan(bowPool, 82, alchemyPlan).validation.blocked).toBe(0);

      // Serle's Triumph 4-suffix plan forwards slot_capacity.max_suffixes = 4
      const xbowPool = resolveBundledModPool("Siege Crossbow")!;
      const serlePlan = {
        ...illegalNormalPlan,
        base: "Siege Crossbow",
        starting_rarity: "normal" as const,
        mechanics_used: ["serle_triumph"],
        slot_capacity: { max_prefixes: 3, max_suffixes: 4, max_crafted_mods: 1 },
        steps: [
          { step: 1, action: "Orb of Transmutation -> Greater Essence of Haste", cost_exalted: 3, hit_prob: 1, notes: "" },
          { step: 2, action: "Omen of Dextral Exaltation + Exalted Orb", cost_exalted: 10, hit_prob: 0.2, notes: "" },
          { step: 3, action: "Omen of Dextral Exaltation + Exalted Orb", cost_exalted: 10, hit_prob: 0.2, notes: "" },
          { step: 4, action: "Omen of Dextral Exaltation + Exalted Orb", cost_exalted: 10, hit_prob: 0.2, notes: "" },
        ],
      };
      const guardedSerle = guardPlan(xbowPool, 82, serlePlan);
      expect(guardedSerle.validation.blocked).toBe(0);
      expect(guardedSerle.validation.verdict).toBe("valid");
    });
  });

  describe("Wave 3 validator, guard & parser audit fixes (#85, #94, #95, #96, #98, #101, #104, #106)", () => {
    it("P0 (#85, #106): does not hijack Desecrate/other steps targeting Chaos or orb-named quoted mods", () => {
      const ghazzyStep =
        'Desecrate (Omen of Dextral Necromancy + Preserved Collarbone + Well of Souls reveal) for "+#% to Chaos Resistance"';
      expect(actionKeys({ action: ghazzyStep }).keys).toEqual(["desecrate"]);

      const hybridStep = 'Desecrate (Preserved Rib + Omen of Dextral Necromancy) for "+#% to Fire and Chaos Resistances"';
      expect(actionKeys({ action: hybridStep }).keys).toEqual(["desecrate"]);

      expect(actionKeys({ action: 'Echoing Bone for "+#% to Chaos Resistance"' }).keys).toEqual(["desecrate"]);

      const bootsState: CraftItemState = {
        itemClass: "Boots",
        baseType: "Tasalian Greaves",
        ilvl: 82,
        rarity: "rare",
        mods: [
          { text: "35% increased Movement Speed", side: "prefix" },
          { text: "+120 to Armour", side: "prefix" },
        ],
      };
      expect(validateCraftStep(bootsState, { action: hybridStep }).result.status).toBe("ok");

      const ringState: CraftItemState = {
        itemClass: "Rings",
        baseType: "Breach Ring",
        ilvl: 82,
        rarity: "rare",
        mods: [{ text: "+115 to maximum Life", side: "prefix" }],
      };
      expect(validateCraftStep(ringState, { action: ghazzyStep }).result.status).toBe("ok");

      // Quoted target names containing other orb words must never hijack actionKeys
      const orbNamesInTargets = [
        "Regal",
        "Exalt",
        "Annul",
        "Divine",
        "Alchemy",
        "Transmute",
        "Augment",
        "Vaal",
        "Fracture",
        "Chaos",
      ];
      for (const word of orbNamesInTargets) {
        expect(actionKeys({ action: `Desecrate (Preserved Rib) for "${word} Resistance"` }).keys, word).toEqual(["desecrate"]);
        expect(actionKeys({ action: `Divine Orb for "${word} Modifier"` }).keys, word).toEqual(["orb:divine"]);
        expect(actionKeys({ action: `Orb of Annulment for "${word} Modifier"` }).keys, word).toEqual(["orb:annul"]);
      }
      expect(actionKeys({ action: 'Chaos Orb for "+#% to Chaos Resistance"' }).keys).toEqual(["orb:chaos"]);
    });

    it("P0 (#94): enforces EXCLUSIVE_MOD_FAMILIES (IncreaseSocketedGemLevel) unless explicitly removed/replaced", () => {
      const wandWithAllSpell: CraftItemState = {
        itemClass: "Wands",
        baseType: "Runic Fork",
        ilvl: 81,
        rarity: "rare",
        mods: [
          { text: "+3 to Level of all Spell Skills", side: "prefix" },
          { text: "48% more Spell Damage", side: "prefix" },
          { text: "27% increased Cast Speed", side: "suffix" },
        ],
      };
      const sinistralFire = validateCraftStep(wandWithAllSpell, {
        action: "Omen of Sinistral Exaltation + Exalted Orb",
        target: "+# to Level of all Fire Spell Skills",
      });
      expect(sinistralFire.result.status).toBe("blocked");
      expect(sinistralFire.result.reasons.join(" ")).toMatch(/exclusive mod family|IncreaseSocketedGemLevel/i);

      const desecrateCold = validateCraftStep(wandWithAllSpell, {
        action: 'Omen of Sinistral Necromancy + Preserved Jawbone for "+# to Level of all Cold Spell Skills"',
      });
      expect(desecrateCold.result.status).toBe("blocked");

      // Dextral Erasure removes suffix, NOT +All Spell prefix -> still blocked
      const dexErasureFire = validateCraftStep(wandWithAllSpell, {
        action: 'Omen of Dextral Erasure + Chaos Orb for "+# to Level of all Fire Spell Skills"',
      });
      expect(dexErasureFire.result.status).toBe("blocked");

      // Explicit removal of the sole conflicting prefix via Sinistral Erasure + Chaos Orb is allowed
      const onlyAllSpellPrefix: CraftItemState = {
        itemClass: "Wands",
        baseType: "Runic Fork",
        ilvl: 81,
        rarity: "rare",
        mods: [
          { text: "+3 to Level of all Spell Skills", side: "prefix" },
          { text: "27% increased Cast Speed", side: "suffix" },
        ],
      };
      const explicitReplace = validateCraftStep(onlyAllSpellPrefix, {
        action: 'Omen of Sinistral Erasure + Chaos Orb for "+# to Level of all Fire Spell Skills"',
      });
      expect(explicitReplace.result.status).toBe("ok");

      // Fractured +All Spell cannot be removed by anything -> still blocked
      const fracAllSpell: CraftItemState = {
        ...onlyAllSpellPrefix,
        mods: [
          { text: "+3 to Level of all Spell Skills", side: "prefix", fractured: true },
          { text: "27% increased Cast Speed", side: "suffix" },
        ],
      };
      expect(
        validateCraftStep(fracAllSpell, {
          action: 'Omen of Sinistral Erasure + Chaos Orb for "+# to Level of all Fire Spell Skills"',
        }).result.status,
      ).toBe("blocked");
    });

    it("P1 (#95, #101, #104): removeRandom preserves exact mods.length on rare_replace and 6-mod Desecrate", () => {
      // #95: 3P/3S Sword + Perfect Essence of Battle stays 6 mods (not 7), blocks follow-up Exalt, gives 1/6 (16.7%) Fracture
      const sword6: CraftItemState = {
        itemClass: "Two Hand Swords",
        baseType: "Flamberge",
        ilvl: 82,
        rarity: "rare",
        mods: [
          { text: "174% increased Physical Damage", side: "prefix", keep: true },
          { text: "Adds 45 to 78 Physical Damage", side: "prefix", keep: true },
          { text: "+180 to Accuracy Rating", side: "prefix", keep: true },
          { text: "27% increased Attack Speed", side: "suffix" },
          { text: "+31 to Strength", side: "suffix" },
          { text: "Gain 40 Life per enemy killed", side: "suffix" },
        ],
      };
      const battleStep = validateCraftStep(sword6, { action: "Perfect Essence of Battle" });
      expect(battleStep.result.status).toBe("ok");
      expect(battleStep.next.mods).toHaveLength(6);
      expect(battleStep.next.uncertain).toBe(true);

      const postBattleExalt = validateCraftStep(battleStep.next, { action: "Exalted Orb" });
      expect(postBattleExalt.result.status).toBe("blocked");

      const postBattleFracture = validateCraftStep(battleStep.next, { action: "Fracturing Orb" });
      expect(postBattleFracture.result.status).toBe("ok");
      expect(postBattleFracture.result.risks.some((r) => /out of 6 fracturable modifiers \(16\.7%/.test(r.text))).toBe(true);

      // #101: 2P/3S Chiming Staff + Transcendent Alloy stays 5 mods so Preserved Jawbone emits no false 6/6 warning
      const staff5: CraftItemState = {
        itemClass: "Staves",
        baseType: "Chiming Staff",
        ilvl: 81,
        rarity: "rare",
        mods: [
          { text: "+4 to Level of all Spell Skills", side: "prefix", keep: true },
          { text: "70% more Spell Damage", side: "prefix", crafted: true },
          { text: "+30% to Fire Resistance", side: "suffix" },
          { text: "+30% to Cold Resistance", side: "suffix" },
          { text: "+30% to Lightning Resistance", side: "suffix" },
        ],
        astridCreativity: true,
        maxCraftedMods: 2,
      };
      const alloyStep = validateCraftStep(staff5, { action: "Transcendent Alloy" });
      expect(alloyStep.result.status).toBe("ok");
      expect(alloyStep.next.mods).toHaveLength(5);
      const jawboneAfterAlloy = validateCraftStep(alloyStep.next, { action: "Preserved Jawbone" });
      expect(jawboneAfterAlloy.result.status).toBe("ok");
      expect(jawboneAfterAlloy.result.risks.some((r) => /6\/6 modifiers/.test(r.text))).toBe(false);

      // #104: 6-mod Boots + Sinistral Necromancy + Preserved Rib stays 6 mods
      const boots6: CraftItemState = {
        itemClass: "Boots",
        baseType: "Drakeskin Boots",
        ilvl: 80,
        rarity: "rare",
        mods: [
          { text: "+142 to maximum Life", side: "prefix" },
          { text: "94% increased Evasion Rating", side: "prefix" },
          { text: "+150 to Evasion Rating", side: "prefix" },
          { text: "+40% to Cold Resistance", side: "suffix" },
          { text: "+38% to Lightning Resistance", side: "suffix" },
          { text: "+29 to Dexterity", side: "suffix" },
        ],
      };
      const desSave = validateCraftStep(boots6, {
        action: 'Omen of Sinistral Necromancy + Preserved Rib for "30% increased Movement Speed"',
      });
      expect(desSave.result.status).toBe("ok");
      expect(desSave.next.mods).toHaveLength(6);
    });

    it("P1 (#85): Flux emits hybrid Chaos preservation and no-duplicate notes", () => {
      const bootsWithHybridFireChaos: CraftItemState = {
        itemClass: "Boots",
        baseType: "Tasalian Greaves",
        ilvl: 82,
        rarity: "rare",
        mods: [
          { text: "35% increased Movement Speed", side: "prefix" },
          { text: "+42% to Cold Resistance", side: "suffix" },
          { text: "+15% to Fire and Chaos Resistances", side: "suffix", desecrated: true },
        ],
      };
      const blazing = validateCraftStep(bootsWithHybridFireChaos, { action: "Blazing Flux" });
      expect(blazing.result.status).toBe("ok");
      const blazingText = blazing.result.risks.map((r) => r.text).join(" ");
      expect(blazingText).toMatch(/preserving any hybrid Chaos/i);
      expect(blazingText).toMatch(/Fire and Chaos Resistances/i);
      expect(blazingText).toMatch(/cannot be duplicated|cannot duplicate/i);

      const crackling = validateCraftStep(bootsWithHybridFireChaos, { action: "Crackling Flux" });
      expect(crackling.result.status).toBe("ok");
      expect(crackling.result.risks.map((r) => r.text).join(" ")).toMatch(/preserving any hybrid Chaos/i);
    });

    it("P2 (#96): infers Essence-added +2/+3 Attack Skills as suffix on PoB2 3-suffix Bow", () => {
      const pobBow3S = `Rarity: RARE
Doom Arc
Warbow
Quality: 23
Sockets: S S
LevelReq: 75
Item Level: 82
Implicits: 1
{range:0.5}25% increased Projectile Speed
{fractured}{range:0.5}175% increased Physical Damage
{range:0.5}Adds 32 to 55 Physical Damage
{crafted}+2 to Level of all Attack Skills
{desecrated}{range:0.5}27% increased Attack Speed
{range:0.5}+32% to Critical Damage Bonus`;
      const state = itemStateFromText(pobBow3S);
      expect(state.mods.find((m) => /\+2 to Level of all Attack Skills/i.test(m.text))?.side).toBe("suffix");
      const dexExalt = validateCraftStep(state, { action: "Omen of Dextral Exaltation + Exalted Orb" });
      expect(dexExalt.result.status).toBe("blocked");
      expect(dexExalt.result.reasons.join(" ")).toMatch(/open suffix slot/);
    });

    it("P2 (guard.ts): treats 'Stop crafting' as valid terminal advice and seeds fractured_mods_applied in guardPlan", () => {
      const bowPool = resolveBundledModPool("Warmonger Bow")!;
      const paste = `Item Class: Bows\nRarity: Normal\nWarmonger Bow\n--------\nItem Level: 1\n`;
      const fakeAdvice: MidCraftResultWithClassifiedMods = {
        item_summary: "Warmonger Bow (ilvl 1)",
        open_prefixes: 0,
        open_suffixes: 0,
        matched_targets: [],
        missing_targets: ["T1 Physical Damage"],
        recommended_action: 'Stop crafting: target(s) unreachable at ilvl 1 ("T1 Physical Damage" requires higher ilvl).',
        next_step_hit_prob: 0,
        collateral_risk: "None",
        expected_remaining_exalted: 0,
        bailout_exalted: null,
        alternatives: [],
        classified_mods: [],
        provenance: "test",
      };
      const guarded = guardMidCraft(paste, bowPool, undefined, fakeAdvice);
      expect(guarded.validation.recommended.status).toBe("ok");
      expect(guarded.validation.verdict).toBe("valid");

      // guardPlan seeds fractured_mods_applied so 4 Exalted Orbs on a 3-fractured start blocks the 4th
      const syntheticFracPlan = {
        base: "Warmonger Bow",
        ilvl: 82,
        targets: ["increased Attack Speed"],
        starting_rarity: "rare" as const,
        recommended_strategy: "Exalt x4",
        fractured_mods_applied: [
          { line: "+150% increased Physical Damage", side: "prefix" as const },
          { line: "Adds 20 to 40 Physical Damage", side: "prefix" as const },
          { line: "+35% to Fire Resistance", side: "suffix" as const },
        ],
        steps: [
          { step: 1, action: "Exalted Orb", cost_exalted: 1, hit_prob: 0.1, notes: "" },
          { step: 2, action: "Exalted Orb", cost_exalted: 1, hit_prob: 0.1, notes: "" },
          { step: 3, action: "Exalted Orb", cost_exalted: 1, hit_prob: 0.1, notes: "" },
          { step: 4, action: "Exalted Orb", cost_exalted: 1, hit_prob: 0.1, notes: "" },
        ],
        expected_cost_exalted: 4,
        p10_exalted: 2,
        p50_exalted: 4,
        p80_exalted: 6,
        p95_exalted: 8,
        buy_exalted: null,
        bailout_exalted: null,
        trade_vs_craft: "UNPRICED",
        sims: 50,
        provenance: "test",
      } as CraftPlanResult & {
        starting_rarity: "rare";
        fractured_mods_applied: Array<{ line: string; side: "prefix" | "suffix" }>;
      };
      const guardedFrac = guardPlan(bowPool, 82, syntheticFracPlan);
      expect(guardedFrac.validation.blocked).toBe(1);
      expect(guardedFrac.steps).toHaveLength(3);
    });

    it("P2 (parser.ts): skips 'Socketed: ...' from explicits and strips Magic affixes without breaking 'Heavy Belt'", () => {
      const socketedSword = `Item Class: Two Hand Swords
Rarity: Rare
Doom Edge
Ancestral Sword
--------
Item Level: 82
--------
Sockets: S S
Socketed: Astrid's Creativity
--------
+3 to Level of all Attack Skills (crafted)`;
      const parsedSword = parsePoe2Item(socketedSword);
      expect(parsedSword.explicits).toEqual(["+3 to Level of all Attack Skills"]);
      expect(parsedSword.runes).toEqual(["Astrid's Creativity"]);
      const stateSword = itemStateFromText(socketedSword);
      expect(stateSword.mods).toHaveLength(1);
      expect(stateSword.astridCreativity).toBe(true);
      expect(stateSword.maxCraftedMods).toBe(2);

      const magicBow = parsePoe2Item(`Item Class: Bows\nRarity: Magic\nHeavy Warden Bow of the Fox\n--------\nItem Level: 80\n--------\n+50% increased Physical Damage`);
      expect(magicBow.baseType).toBe("Warden Bow");

      const magicTrap = parsePoe2Item(`Item Class: Traps\nRarity: Magic\nCruel Masterwork Trap\n--------\nItem Level: 80\n--------\n160% increased Physical Damage`);
      expect(magicTrap.baseType).toBe("Masterwork Trap");

      const heavyBelt = parsePoe2Item(`Item Class: Belts\nRarity: Magic\nHeavy Belt\n--------\nItem Level: 80\n--------\n+50 to maximum Life`);
      expect(heavyBelt.baseType).toBe("Heavy Belt");

      const heavyBeltSuffix = parsePoe2Item(`Item Class: Belts\nRarity: Magic\nHeavy Belt of the Fox\n--------\nItem Level: 80\n--------\n+25 to Dexterity`);
      expect(heavyBeltSuffix.baseType).toBe("Heavy Belt");
    });
  });
});
