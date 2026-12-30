import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { runCraftCoach } from "./coach.js";
import {
  ALDUR_TRANSFORM_RUNES,
  RUNE_INFLUENCE_SPECS,
  STRUCTURAL_CRAFTING_RUNES,
} from "./craftingRunes.js";
import { adviseMidCraft } from "./midcraft.js";
import { parsePoe2Item } from "./parser.js";
import { attributeItemModSources } from "./sourceAttribution.js";
import { itemStateFromText, validateCraftSequence, validateCraftStep } from "./validate.js";

describe("Stage 6B: crafting-modifying runes in parser, midcraft, coach, validate & sourceAttribution", () => {
  describe("parser.ts rune detection", () => {
    it("omits rune fields cleanly on plain items with no crafting runes", () => {
      const raw = `Item Class: Boots
Rarity: Rare
Storm Stride
Bastion Sabatons
--------
Item Level: 82
Sockets: S
--------
+85 to maximum Life
+35% to Fire Resistance`;
      const parsed = parsePoe2Item(raw);
      expect(parsed.activeInfluences).toBeUndefined();
      expect(parsed.serleTriumph).toBeUndefined();
      expect(parsed.astridCreativity).toBeUndefined();
      expect(parsed.aldurRune).toBeUndefined();
      expect(parsed.cadiganEpiphany).toBeUndefined();
      expect(parsed.detectedCraftingRunes).toBeUndefined();
    });

    it("detects Uhtred's Sidereus from PoB2 Rune: header (including XML &apos;) and stat text", () => {
      const pobBoots = `Item Class: Boots
Rarity: Rare
Chrono Stride
Bastion Sabatons
Item Level: 82
Sockets: S
Rune: Uhtred&apos;s Sidereus
Implicits: 1
{enchant}{rune}Can roll Chronomancy modifiers
+85 to maximum Life`;
      const parsed = parsePoe2Item(pobBoots);
      expect(parsed.activeInfluences).toEqual(["Chronomancy"]);
      expect(parsed.detectedCraftingRunes).toEqual(["Uhtred's Sidereus"]);
    });

    it("detects Serle's Triumph, Astrid's Creativity, Kolr's Hunt, Passion of Aldur, Cadigan's Epiphany, and Masterwork Rune", () => {
      const serle = parsePoe2Item(`Item Class: Boots
Rarity: Rare
Wind Stride
Bastion Sabatons
Item Level: 82
Sockets: S
Rune: Serle's Triumph
Implicits: 0
+85 to maximum Life`);
      expect(serle.serleTriumph).toBe(true);
      expect(serle.detectedCraftingRunes).toContain("Serle's Triumph");

      const astrid = parsePoe2Item(`Item Class: Wands
Rarity: Rare
Mind Spire
Attuned Wand
Item Level: 82
Sockets: S
Rune: Astrid's Creativity
Implicits: 0
+5 to Level of all Fire Spell Skills`);
      expect(astrid.astridCreativity).toBe(true);
      expect(astrid.detectedCraftingRunes).toContain("Astrid's Creativity");

      const kolr = parsePoe2Item(`Item Class: Gloves
Rarity: Rare
Eagle Grip
Barbed Bracers
Item Level: 82
Sockets: S
Rune: Kolr's Hunt
Implicits: 0
+70 to maximum Life`);
      expect(kolr.activeInfluences).toEqual(["Marksman"]);
      expect(kolr.detectedCraftingRunes).toContain("Kolr's Hunt");

      const aldur = parsePoe2Item(`Item Class: Wands
Rarity: Rare
Ember Rod
Attuned Wand
Item Level: 82
Sockets: S
--------
{ Rune Modifier }
Transforms all Cold and Lightning modifiers on the item into equivalent Fire modifiers
--------
+5 to Level of all Fire Spell Skills`);
      expect(aldur.aldurRune).toBe("Passion of Aldur");
      expect(aldur.detectedCraftingRunes).toContain("Passion of Aldur");

      const cadigan = parsePoe2Item(`Item Class: Gloves
Rarity: Rare
Jewel Grip
Barbed Bracers
Item Level: 82
--------
{ Rune Modifier }
Destroys all Augment Sockets on the item to create a Jewel Socket
--------
+70 to maximum Life`);
      expect(cadigan.cadiganEpiphany).toBe(true);
      expect(cadigan.detectedCraftingRunes).toContain("Cadigan's Epiphany");

      const masterwork = parsePoe2Item(`Item Class: Boots
Rarity: Rare
Gilded Stride
Bastion Sabatons
Item Level: 82
Sockets: S
Rune: Masterwork Rune
Implicits: 0
+85 to maximum Life`);
      expect(masterwork.detectedCraftingRunes).toContain("Masterwork Rune");
    });
  });

  describe("midcraft.ts & coach.ts integration", () => {
    const bootsPool = resolveBundledModPool("Bastion Sabatons")!;
    const glovesPool = resolveBundledModPool("Barbed Bracers")!;
    const wandPool = resolveBundledModPool("Attuned Wand")!;

    it("recommends socketing Uhtred's Sidereus BEFORE further exalting/chaosing on unsocketed Boots targeting Skill Effect Duration", () => {
      const unsocketedBoots = `Item Class: Boots
Rarity: Rare
Speed Step
Bastion Sabatons
--------
Item Level: 82
Sockets: S
--------
35% increased Movement Speed
+85 to maximum Life
+35% to Fire Resistance`;

      const advice = adviseMidCraft({
        item_text: unsocketedBoots,
        pool: bootsPool,
        targets: ["35% increased Movement Speed", "#% increased Skill Effect Duration"],
      });

      expect(advice.recommended_action).toMatch(/Socket Uhtred's Sidereus/i);
      expect(advice.recommended_action).toMatch(/socket-bound/i);
      expect(advice.recommended_action).toMatch(/Limited to: 1/i);
      expect(advice.next_step_hit_prob).toBe(1);
      expect(advice.strategic_notes?.some((n) => /Uhtred's Sidereus/.test(n) && /BEFORE/i.test(n))).toBe(true);
      for (const note of advice.strategic_notes ?? []) {
        expect(checkPoe2Copy(note)).toEqual({ ok: true, issues: [] });
      }

      const coach = runCraftCoach({
        itemText: unsocketedBoots,
        targets: ["35% increased Movement Speed", "#% increased Skill Effect Duration"],
      });
      expect(coach.recommended?.action).toMatch(/Uhtred's Sidereus/i);
      expect(coach.recommended?.validation.status).toBe("ok");
      expect(coach.blocked_alternatives).toHaveLength(0);
    });

    it("warns clearly when Corrupted Boots or socket-locked Gloves cannot unlock a Runeforged influence mod", () => {
      const corruptedBoots = `Item Class: Boots
Rarity: Rare
Locked Step
Bastion Sabatons
--------
Item Level: 82
Sockets: S
--------
35% increased Movement Speed
+85 to maximum Life
--------
Corrupted`;
      const corruptAdvice = adviseMidCraft({
        item_text: corruptedBoots,
        pool: bootsPool,
        targets: ["35% increased Movement Speed", "#% increased Skill Effect Duration"],
      });
      expect(corruptAdvice.next_step_hit_prob).toBe(0);
      expect(
        corruptAdvice.strategic_notes?.some((n) => /Uhtred's Sidereus/.test(n) && /Corrupted/i.test(n)),
      ).toBe(true);

      const lockedGloves = `Item Class: Gloves
Rarity: Rare
Gloom Grip
Barbed Bracers
Item Level: 82
Sockets: S
Rune: Katla's Gloom
Implicits: 1
{enchant}{rune}Can roll Decay modifiers
+70 to maximum Life`;
      const lockedAdvice = adviseMidCraft({
        item_text: lockedGloves,
        pool: glovesPool,
        targets: ["#% increased Projectile Damage"],
      });
      expect(lockedAdvice.next_step_hit_prob).toBe(0);
      expect(lockedAdvice.recommended_action).toMatch(/Cannot unlock/i);
      expect(lockedAdvice.strategic_notes?.some((n) => /Kolr's Hunt/.test(n))).toBe(true);
    });

    it("activates Chronomancy pool with exact weighted odds once Uhtred's Sidereus is socketed", () => {
      const chronoBoots = `Item Class: Boots
Rarity: Rare
Chrono Step
Bastion Sabatons
Item Level: 82
Sockets: S
Rune: Uhtred's Sidereus
Implicits: 1
{enchant}{rune}Can roll Chronomancy modifiers
35% increased Movement Speed
+85 to maximum Life
+35% to Fire Resistance`;

      const advice = adviseMidCraft({
        item_text: chronoBoots,
        pool: bootsPool,
        targets: ["35% increased Movement Speed", "#% increased Skill Effect Duration"],
      });
      expect(advice.next_step_hit_prob).toBeGreaterThan(0);
      expect(advice.next_step_hit_prob).toBeLessThan(1);
      expect(advice.recommended_action).not.toMatch(/Socket Uhtred's Sidereus/i);
      expect(advice.strategic_notes?.some((n) => /Active Runeforged Influence.*Chronomancy/i.test(n))).toBe(true);

      const coach = runCraftCoach({
        itemText: chronoBoots,
        targets: ["35% increased Movement Speed", "#% increased Skill Effect Duration"],
      });
      expect(coach.odds?.greater?.hitProbability).toBeGreaterThan(0);
      expect(coach.odds?.perfect?.hitProbability).toBeGreaterThan(0);
    });

    it("honors Serle's Triumph (+1 Suffix Modifier allowed) on a 4-suffix item without double-counting", () => {
      const serleBoots3Suf = `Item Class: Boots
Rarity: Rare
Serle Step
Bastion Sabatons
Item Level: 82
Sockets: S
Rune: Serle's Triumph
Implicits: 1
{enchant}{rune}+1 Suffix Modifier allowed
35% increased Movement Speed
+35% to Fire Resistance
+35% to Cold Resistance
+35% to Lightning Resistance`;

      const advice3 = adviseMidCraft({
        item_text: serleBoots3Suf,
        pool: bootsPool,
        targets: ["35% increased Movement Speed", "Chaos Resistance"],
      });
      expect(advice3.open_suffixes).toBe(1);
      expect(advice3.strategic_notes?.some((n) => /Serle's Triumph active.*cap 4/i.test(n))).toBe(true);

      const serleBoots4Suf = `Item Class: Boots
Rarity: Rare
Serle Full
Bastion Sabatons
Item Level: 82
Sockets: S
Rune: Serle's Triumph
Implicits: 0
35% increased Movement Speed
+35% to Fire Resistance
+35% to Cold Resistance
+35% to Lightning Resistance
+25% to Chaos Resistance`;

      const advice4 = adviseMidCraft({
        item_text: serleBoots4Suf,
        pool: bootsPool,
        targets: ["35% increased Movement Speed", "+# to Strength"],
      });
      expect(advice4.open_suffixes).toBe(0);
      expect(advice4.classified_mods.filter((m) => m.side === "suffix")).toHaveLength(4);
    });

    it("surfaces deterministic Passion of Aldur finisher on a Fire Wand with T1 Cold Spell Skills", () => {
      const coldWand = `Item Class: Wands
Rarity: Rare
Frost Spire
Attuned Wand
--------
Item Level: 82
Sockets: S
--------
+5 to Level of all Cold Spell Skills
30% increased Cold Damage
+35% to Cast Speed`;

      const advice = adviseMidCraft({
        item_text: coldWand,
        pool: wandPool,
        targets: ["+5 to Level of all Fire Spell Skills"],
      });

      expect(advice.recommended_action).toMatch(/Passion of Aldur/i);
      expect(advice.next_step_hit_prob).toBe(1);
      expect(advice.collateral_risk).toMatch(/socket-bound/i);
      expect(advice.collateral_risk).toMatch(/ALL Cold & Lightning/i);
      expect(advice.strategic_notes?.some((n) => /Passion of Aldur/.test(n) && /30% increased Cold Damage/.test(n))).toBe(
        true,
      );

      const coach = runCraftCoach({
        itemText: coldWand,
        targets: ["+5 to Level of all Fire Spell Skills"],
      });
      expect(coach.recommended?.action).toMatch(/Passion of Aldur/i);
      expect(coach.recommended?.validation.status).toBe("ok");
    });

    it("surfaces Cadigan's Epiphany and Masterwork Rune notes when detected", () => {
      const cadiganGloves = `Item Class: Gloves
Rarity: Rare
Socket Grip
Barbed Bracers
Item Level: 82
Rune: Cadigan's Epiphany
Implicits: 0
+70 to maximum Life`;
      const cadAdvice = adviseMidCraft({
        item_text: cadiganGloves,
        pool: glovesPool,
        targets: ["+70 to maximum Life", "#% increased Projectile Damage"],
      });
      expect(cadAdvice.strategic_notes?.some((n) => /Cadigan's Epiphany.*Jewel Socket/i.test(n))).toBe(true);
      expect(cadAdvice.next_step_hit_prob).toBe(0);

      const mwBoots = `Item Class: Boots
Rarity: Rare
Master Step
Bastion Sabatons
Item Level: 82
Sockets: S
Rune: Masterwork Rune
Implicits: 0
+85 to maximum Life`;
      const mwAdvice = adviseMidCraft({
        item_text: mwBoots,
        pool: bootsPool,
        targets: ["35% increased Movement Speed"],
      });
      expect(mwAdvice.strategic_notes?.some((n) => /Masterwork Rune detected/i.test(n))).toBe(true);
    });
  });

  describe("validate.ts all 15 crafting runes & Runeforged target gating", () => {
    it("recognizes all 15 crafting-modifying runes as legal PoE 2 1.0 actions", () => {
      const allRunes = [...RUNE_INFLUENCE_SPECS, ...ALDUR_TRANSFORM_RUNES, ...STRUCTURAL_CRAFTING_RUNES];
      expect(allRunes).toHaveLength(15);

      for (const spec of allRunes) {
        const isUniqueOnly = spec.runeName === "Aldur's Legacy";
        const itemClass =
          spec.runeName === "Uhtred's Sidereus"
            ? "Boots"
            : spec.runeName === "Medved's Tending"
              ? "Body Armours"
              : spec.runeName === "Vorana's Carnage"
                ? "Helmets"
                : spec.runeName === "Kolr's Hunt" || spec.runeName === "Katla's Gloom" || spec.runeName === "Cadigan's Epiphany"
                  ? "Gloves"
                  : "Wands";
        const res = validateCraftStep(
          {
            itemClass,
            ilvl: 82,
            rarity: isUniqueOnly ? "unique" : "rare",
            sockets: 1,
            mods: [],
          },
          { action: `Socket ${spec.runeName}` },
        ).result;
        expect(res.status, `${spec.runeName} failed: ${res.reasons.join("; ")}`).toBe("ok");
      }
    });

    it("blocks Chronomancy target without Uhtred's Sidereus and allows it after socketing", () => {
      const unsocketed = itemStateFromText(`Item Class: Boots
Rarity: Rare
Plain Step
Bastion Sabatons
--------
Item Level: 82
Sockets: S
--------
+85 to maximum Life`);

      const blocked = validateCraftStep(unsocketed, {
        action: "Exalted Orb",
        target: "#% increased Skill Effect Duration",
      }).result;
      expect(blocked.status).toBe("blocked");
      expect(blocked.reasons.join(" ")).toContain("requires socketing Uhtred's Sidereus (Chronomancy) first");

      const seq = validateCraftSequence(unsocketed, [
        "Socket Uhtred's Sidereus",
        { action: "Exalted Orb", target: "#% increased Skill Effect Duration" },
      ]);
      expect(seq.verdict).toBe("valid");
      expect(seq.final_state.activeInfluences).toEqual(["Chronomancy"]);
    });

    it("blocks incompatible slots and handles Cadigan's Epiphany socket destruction", () => {
      const helmCheck = validateCraftStep(
        { itemClass: "Helmets", baseType: "Greathelm", ilvl: 82, rarity: "rare", sockets: 1, mods: [] },
        { action: "Socket Uhtred's Sidereus" },
      ).result;
      expect(helmCheck.status).toBe("blocked");

      const nonGlovesCad = validateCraftStep(
        { itemClass: "Boots", baseType: "Bastion Sabatons", ilvl: 82, rarity: "rare", sockets: 1, mods: [] },
        { action: "Socket Cadigan's Epiphany" },
      ).result;
      expect(nonGlovesCad.status).toBe("blocked");

      const glovesSeq = validateCraftSequence(
        { itemClass: "Gloves", baseType: "Barbed Bracers", ilvl: 82, rarity: "rare", sockets: 1, mods: [] },
        ["Socket Cadigan's Epiphany", "Socket Kolr's Hunt"],
      );
      expect(glovesSeq.verdict).toBe("invalid");
      expect(glovesSeq.blocked[0]?.reasons.join(" ")).toMatch(/Cadigan's Epiphany destroyed all Augment Sockets/i);
    });
  });

  describe("sourceAttribution.ts Runeforged influence attribution", () => {
    it("attributes Chronomancy, Marksman, and Destruction mods cleanly to their corresponding runes", () => {
      const boots = parsePoe2Item(`Item Class: Boots
Rarity: Rare
Chrono Step
Bastion Sabatons
Item Level: 82
Sockets: S
Rune: Uhtred's Sidereus
Implicits: 1
{enchant}{rune}Can roll Chronomancy modifiers
35% increased Skill Effect Duration`);
      const bootsAttr = attributeItemModSources(boots, resolveBundledModPool("Bastion Sabatons")!);
      expect(bootsAttr.summary.hasRuneforged).toBe(true);
      const durMod = bootsAttr.mods.find((m) => m.line === "35% increased Skill Effect Duration");
      expect(durMod?.sourceKind).toBe("runeforged");
      expect(durMod?.influence).toBe("Chronomancy");
      expect(durMod?.candidates[0]?.name).toBe("Uhtred's Sidereus (Chronomancy)");

      const gloves = parsePoe2Item(`Item Class: Gloves
Rarity: Rare
Marksman Grip
Barbed Bracers
Item Level: 82
Sockets: S
Rune: Kolr's Hunt
Implicits: 1
{enchant}{rune}Can roll Marksman modifiers
25% increased Projectile Damage`);
      const glovesAttr = attributeItemModSources(gloves, resolveBundledModPool("Barbed Bracers")!);
      const projMod = glovesAttr.mods.find((m) => m.line === "25% increased Projectile Damage");
      expect(projMod?.sourceKind).toBe("runeforged");
      expect(projMod?.influence).toBe("Marksman");
      expect(projMod?.candidates[0]?.name).toBe("Kolr's Hunt (Marksman)");

      const wand = parsePoe2Item(`Item Class: Wands
Rarity: Rare
Destruction Spire
Attuned Wand
Item Level: 82
Sockets: S
Rune: Thrud's Might
Implicits: 1
{enchant}{rune}Can roll Destruction modifiers
25% increased Explicit Fire Modifier magnitudes`);
      const wandAttr = attributeItemModSources(wand, resolveBundledModPool("Attuned Wand")!);
      const destrMod = wandAttr.mods.find((m) => m.line === "25% increased Explicit Fire Modifier magnitudes");
      expect(destrMod?.sourceKind).toBe("runeforged");
      expect(destrMod?.influence).toBe("Destruction");
      expect(destrMod?.candidates[0]?.name).toBe("Thrud's Might (Destruction)");
    });
  });
});
