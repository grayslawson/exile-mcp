import { describe, expect, it } from "vitest";
import { ALLOY_CATALOG_1_0 } from "../data/alloys-1.0.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import { guardMidCraft, guardPlan, runCraftValidate } from "./guard.js";
import { DEFAULT_CRAFTING_RULES, extractOmens, itemStateFromText, validateCraftSequence, validateCraftStep, type CraftItemState, type CraftingRule } from "./validate.js";
import { adviseMidCraft } from "./midcraft.js";
import { computeCraftPlan } from "./mdp.js";
import { computeCraftOdds } from "./odds.js";
import { computeIlvlSweetspot } from "./sweetspot.js";
import { solveCraftSspMdp, sspStateKey } from "./ssp.js";
import { resolveBundledModPool } from "../data/pools.js";
import type { ModPoolSpec } from "../types.js";

const bow = (over: Partial<CraftItemState> = {}): CraftItemState => ({
  itemClass: "Bows",
  ilvl: 79,
  rarity: "rare",
  mods: [
    { text: "+50 to maximum Life", side: "prefix" },
    { text: "Adds 10 to 20 Physical Damage", side: "prefix", fractured: true },
    { text: "15% increased Attack Speed", side: "suffix", keep: true },
    { text: "+20% to Fire Resistance", side: "suffix" },
  ],
  ...over,
});

describe("validateCraftStep", () => {
  it("blocks Crimson Copper Forgemark on an ilvl 79 bow with the exact rule text", () => {
    const { result } = validateCraftStep(bow(), { action: "Crimson Copper Forgemark" });
    expect(result.status).toBe("blocked");
    expect(result.reasons.join(" ")).toMatch(/item level 35 or lower/);
    expect(result.reasons.join(" ")).toMatch(/79/);
    expect(validateCraftStep(bow({ ilvl: 30 }), { action: "Crimson Copper" }).result.status).toBe("ok");
  });

  it("blocks a Greater Essence on a rare (Magic only)", () => {
    const { result } = validateCraftStep(bow(), { action: "Greater Essence of Haste" });
    expect(result.status).toBe("blocked");
    expect(result.reasons.join(" ")).toMatch(/Magic only/);
  });

  it("reports removal risk for Perfect Essence + Dextral Crystallisation with a keeper suffix", () => {
    const { result, next } = validateCraftStep(bow(), { action: "Perfect Essence of Haste + Omen of Dextral Crystallisation" });
    expect(result.status).toBe("ok");
    const risk = result.risks.find((r) => r.severity === "high");
    expect(risk?.text).toMatch(/50% chance to remove '15% increased Attack Speed'/);
    expect(result.deterministic).toBe(false);
    expect(next.uncertain).toBe(true);
  });

  it("annulling the only non-fractured prefix with Sinistral Annulment is valid and deterministic", () => {
    const { result, next } = validateCraftStep(bow(), { action: "Orb of Annulment", omens: ["Omen of Sinistral Annulment"] });
    expect(result.status).toBe("ok");
    expect(result.deterministic).toBe(true);
    expect(result.risks).toEqual([]);
    expect(next.mods.map((m) => m.text)).not.toContain("+50 to maximum Life");
    expect(next.mods).toHaveLength(3);
  });

  it("blocks a mismatched omen, a full side, and corrupted items", () => {
    expect(validateCraftStep(bow(), { action: "Exalted Orb + Omen of Whittling" }).result.status).toBe("blocked");
    const full = bow({ mods: ["a", "b", "c"].map((t) => ({ text: t, side: "prefix" as const })) });
    expect(validateCraftStep(full, { action: "Exalted Orb + Omen of Sinistral Exaltation" }).result.status).toBe("blocked");
    expect(validateCraftStep(bow({ corrupted: true }), { action: "Orb of Annulment" }).result.status).toBe("blocked");
  });

  it("blocks Perfect Exalted Orb below the mod-level floor and unrecognised steps stay unvalidated", () => {
    expect(validateCraftStep(bow({ ilvl: 40 }), { action: "Perfect Exalted Orb" }).result.status).toBe("blocked");
    expect(validateCraftStep(bow(), { action: "Whisper to the Orb" }).result.status).toBe("unrecognized");
  });

  it("blocks removed PoE 1 orbs/benches/fossils/harvest with replacement guidance instead of unrecognized", () => {
    const removedActions: Array<[string, RegExp]> = [
      ["Orb of Alteration", /Transmutation|Essences|Chaos/i],
      ["Orb of Scouring", /Forgemaster|fresh|Annulment/i],
      ["Orb of Regret", /Gold|Hooded One/i],
      ["Chromatic Orb", /Jeweller's Orbs|Runes/i],
      ["Blessed Orb", /Omen of the Blessed|Divine Orb/i],
      ["Crafting Bench - Prefixes Cannot Be Changed", /Omens/i],
      ["Dense Fossil + Primitive Resonator", /Essences|Alloys/i],
      ["Harvest Reforge Fire", /Omens|Reforging Bench/i],
    ];
    for (const [action, hintRe] of removedActions) {
      const { result } = validateCraftStep(bow(), { action });
      expect(result.status, `${action} must be blocked`).toBe("blocked");
      expect(result.reasons.join(" "), `${action} missing replacement guidance`).toMatch(hintRe);
    }
    // Ensure valid PoE 2 Divine Orb + Omen of the Blessed is NOT falsely blocked as Blessed Orb
    expect(validateCraftStep(bow(), { action: "Divine Orb + Omen of the Blessed" }).result.status).toBe("ok");
  });

  it("honours injected rules", () => {
    const strict: CraftingRule = { id: "t", appliesTo: ["orb:annul"], rarity: ["magic"], effect: "Test rule.", source: "t", verified: false };
    const r = validateCraftStep(bow(), { action: "Orb of Annulment" }, [strict]);
    expect(r.result.status).toBe("blocked");
    expect(r.result.reasons[0]).toMatch(/Test rule/);
  });
});

describe("validateCraftSequence verdicts", () => {
  it("is invalid when any step is blocked and valid when all rules are verified", () => {
    expect(validateCraftSequence(bow(), ["Crimson Copper Forgemark"]).verdict).toBe("invalid");
    expect(validateCraftSequence(bow(), [{ action: "Orb of Annulment", omens: ["Omen of Sinistral Annulment"] }]).verdict).toBe("valid");
  });
  it("flags unverified rules (Whittling)", () => {
    const seq = validateCraftSequence(bow(), ["Chaos Orb + Omen of Whittling"]);
    expect(seq.verdict).toBe("unverified-rules-used");
    expect(seq.unverified_rules).toContain("omen.whittling");
  });
  it("simulates state across steps", () => {
    const item: CraftItemState = { itemClass: "Bows", ilvl: 80, rarity: "normal", mods: [] };
    const seq = validateCraftSequence(item, ["Orb of Transmutation", "Orb of Augmentation", "Regal Orb", "Exalted Orb"]);
    expect(seq.verdict).toBe("valid");
    expect(seq.final_state.rarity).toBe("rare");
    expect(seq.final_state.mods).toHaveLength(4);
    expect(validateCraftSequence(item, ["Exalted Orb"]).blocked[0]?.reasons[0]).toMatch(/needs rare/);
  });
});

describe("pasted items, plan/next guards and the tool", () => {
  const paste = `Item Class: Bows
Rarity: Rare
Doom Bane
Warmonger Bow
--------
Item Level: 79
--------
{ Prefix Modifier "Heavy" (Tier: 3) }
+50% increased Physical Damage
{ Suffix Modifier "of Haste" (Tier: 2) }
15% increased Attack Speed
`;
  it("parses a Ctrl+Alt+C paste into sides and validates", () => {
    const item = itemStateFromText(paste, { keep: ["attack speed"] });
    expect(item.ilvl).toBe(79);
    expect(item.mods.map((m) => m.side)).toEqual(["prefix", "suffix"]);
    expect(item.mods[1]!.keep).toBe(true);
    const out = runCraftValidate({ item_text: paste, steps: ["Crimson Copper Forgemark"] });
    expect(out.verdict).toBe("invalid");
  });

  it("guardPlan removes blocked steps; guardMidCraft drops blocked alternatives", () => {
    const pool = resolveBundledModPool("Warmonger Bow")!;
    const plan = computeCraftPlan({ pool, ilvl: 79, targets: ["increased Attack Speed"], includeForgemarks: true, sims: 50 });
    const g = guardPlan(pool, 79, plan);
    expect(g.steps.some((s) => /crimson/i.test(s.action))).toBe(false);
    const adv = guardMidCraft(paste, pool, undefined, adviseMidCraft({ item_text: paste, pool, targets: ["increased Attack Speed"] }));
    expect(adv.alternatives.some((a) => /crimson (copper|leather|silver)/i.test(a.action))).toBe(false);
    expect(adv.validation.recommended.status).not.toBe("blocked");
  });

  it("exposes poe2_craft_validate over MCP", async () => {
    const handle = createExileMcpMcpHandler();
    const res = await handle({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "poe2_craft_validate", arguments: { item_text: paste, steps: ["Greater Essence of Haste"] } },
    });
    const text = (res?.result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(JSON.parse(text).verdict).toBe("invalid");
    expect(DEFAULT_CRAFTING_RULES.every((r) => r.id && r.source)).toBe(true);
  });
});

describe("Track 3 crafting rules, guard, math & provenance fixes", () => {
  it("splits Omen of Erasure (orb:chaos) from Omen of Annulment (orb:annul)", () => {
    const bad = validateCraftStep(bow(), { action: "Omen of Sinistral Erasure + Orb of Annulment" });
    expect(bad.result.status).toBe("blocked");
    expect(bad.result.reasons.join(" ")).toMatch(/orb:chaos/i);

    const goodChaos = validateCraftStep(bow(), { action: "Omen of Sinistral Erasure + Chaos Orb" });
    expect(goodChaos.result.status).toBe("ok");

    const goodAnnul = validateCraftStep(bow(), { action: "Omen of Sinistral Annulment + Orb of Annulment" });
    expect(goodAnnul.result.status).toBe("ok");
  });

  it("allows Magic-to-Rare Essence on full 1P/1S Magic items and blocks Crystallisation on Magic-to-Rare Essences", () => {
    const fullMagic = bow({
      rarity: "magic",
      mods: [
        { text: "+50 to maximum Life", side: "prefix" },
        { text: "+20% to Fire Resistance", side: "suffix" },
      ],
    });
    const okEss = validateCraftStep(fullMagic, { action: "Greater Essence of Haste" });
    expect(okEss.result.status).toBe("ok");
    expect(okEss.next.rarity).toBe("rare");
    expect(okEss.next.mods).toHaveLength(3);

    const badCryst = validateCraftStep(fullMagic, { action: "Omen of Sinistral Crystallisation + Greater Essence of Haste" });
    expect(badCryst.result.status).toBe("blocked");
    expect(badCryst.result.reasons.join(" ")).toMatch(/Rare-replace Essences/i);
  });

  it("validates compound 'Orb of Transmutation -> <Essence>' on Normal items without self-blocking", () => {
    const normalBow = bow({ rarity: "normal", mods: [] });
    const res = validateCraftStep(normalBow, { action: "Orb of Transmutation -> Greater Essence of Haste" });
    expect(res.result.status).toBe("ok");
    expect(res.next.rarity).toBe("rare");

    const normalPaste = `Item Class: Bows
Rarity: Normal
Warmonger Bow
--------
Item Level: 82
`;
    const pool = resolveBundledModPool("Warmonger Bow")!;
    const adv = guardMidCraft(normalPaste, pool, undefined, adviseMidCraft({ item_text: normalPaste, pool, targets: ["increased Attack Speed"] }));
    expect(adv.validation.recommended.status).toBe("ok");
    expect(adv.validation.verdict).toBe("valid");
  });

  it("handles Omen of Light + Orb of Annulment deterministically and requires a Desecrated mod", () => {
    const noDes = validateCraftStep(bow(), { action: "Omen of Light + Orb of Annulment" });
    expect(noDes.result.status).toBe("blocked");
    expect(noDes.result.reasons.join(" ")).toMatch(/Desecrated/i);

    const withDes = bow({
      mods: [
        { text: "+50 to maximum Life", side: "prefix", keep: true },
        { text: "15% increased Attack Speed", side: "suffix", keep: true },
        { text: "+12% to Fire Resistance", side: "suffix", desecrated: true },
      ],
    });
    const okLight = validateCraftStep(withDes, { action: "Omen of Light + Orb of Annulment" });
    expect(okLight.result.status).toBe("ok");
    expect(okLight.result.deterministic).toBe(true);
    expect(okLight.result.risks).toEqual([]);
    expect(okLight.next.mods.map((m) => m.text)).not.toContain("+12% to Fire Resistance");
  });

  it("recognizes Fracturing Orbs, Bloodvials, Desecrate/Bones, essence:rare_replace_fractured, and new PoE2 omens", () => {
    const ring = bow({ itemClass: "Rings", ilvl: 82 });
    expect(validateCraftStep(ring, { action: "Essence of the Breach" }).result.status).toBe("ok");
    expect(validateCraftStep(bow({ ilvl: 60 }), { action: "Bloodvial of Komaki" }).result.status).toBe("blocked");
    expect(validateCraftStep(bow({ ilvl: 82 }), { action: "Bloodvial of Komaki" }).result.status).toBe("ok");
    expect(validateCraftStep(bow({ ilvl: 82 }), { action: "Desecrate (Preserved Bone) + Omen of Abyssal Echoes + Omen of Sinistral Necromancy" }).result.status).toBe("ok");
    expect(validateCraftStep(bow({ ilvl: 82 }), { action: "Omen of Catalysing Exaltation + Omen of Greater Exaltation + Exalted Orb" }).result.status).toBe("ok");
    expect(validateCraftStep(bow({ ilvl: 82 }), { action: "Omen of Homogenising Exaltation + Exalted Orb" }).result.status).toBe("blocked");

    // Fracturing Orb requires 4 non-Desecrated mods and no existing fractured mod
    const threeNonDes = bow({
      mods: [
        { text: "+50 to maximum Life", side: "prefix" },
        { text: "15% increased Attack Speed", side: "suffix" },
        { text: "+20% to Fire Resistance", side: "suffix" },
        { text: "+10% to Cold Resistance", side: "suffix", desecrated: true },
      ],
    });
    expect(validateCraftStep(threeNonDes, { action: "Fracturing Orb" }).result.status).toBe("blocked");
    const fourNonDes = bow({
      mods: [
        { text: "+50 to maximum Life", side: "prefix" },
        { text: "Adds 10 to 20 Physical Damage", side: "prefix" },
        { text: "15% increased Attack Speed", side: "suffix" },
        { text: "+20% to Fire Resistance", side: "suffix" },
      ],
    });
    expect(validateCraftStep(fourNonDes, { action: "Fracturing Orb" }).result.status).toBe("ok");
  });

  it("guardPlan validates sequentially from starting rarity and flags unrecognized steps; guardMidCraft preserves terminal messages and updates fallback metrics", () => {
    const pool = resolveBundledModPool("Warmonger Bow")!;
    const plan = computeCraftPlan({ pool, ilvl: 82, targets: ["increased Attack Speed"], sims: 50 });
    const withUnknown = {
      ...plan,
      steps: [...plan.steps, { step: plan.steps.length + 1, action: "Wave Magic Wand", cost_exalted: 1, hit_prob: 0.5, notes: "" }],
    };
    const gp = guardPlan(pool, 82, withUnknown);
    expect(gp.validation.unrecognized).toBe(1);
    expect(gp.unrecognized_steps).toHaveLength(1);
    expect(gp.validation.verdict).toBe("unverified-rules-used");

    const corruptedPaste = `Item Class: Bows
Rarity: Rare
Doom Bane
Warmonger Bow
--------
Item Level: 79
--------
+50% increased Physical Damage
--------
Corrupted
`;
    const advCorrupted = guardMidCraft(corruptedPaste, pool, undefined, adviseMidCraft({ item_text: corruptedPaste, pool, targets: ["increased Attack Speed"] }));
    expect(advCorrupted.validation.verdict).toBe("valid");

    // Stale metric update on fallback to alternatives[0]
    const rarePaste = `Item Class: Bows
Rarity: Rare
Doom Bane
Warmonger Bow
--------
Item Level: 79
--------
{ Prefix Modifier "Heavy" (Tier: 3) }
+50% increased Physical Damage
`;
    const baseAdv = adviseMidCraft({ item_text: rarePaste, pool, targets: ["increased Attack Speed"] });
    const forcedBlocked = guardMidCraft(rarePaste, pool, undefined, {
      ...baseAdv,
      recommended_action: "Crimson Copper Forgemark",
      next_step_hit_prob: 0.99,
      expected_remaining_exalted: 9999,
      alternatives: [{ action: "Exalted Orb slam", hit_prob: 0.25, cost_exalted: 1, risk: "Low" }],
    });
    expect(forcedBlocked.validation.verdict).toBe("recommendation-replaced");
    expect(forcedBlocked.recommended_action).toBe("Exalted Orb slam");
    expect(forcedBlocked.next_step_hit_prob).toBe(0.25);
    expect(forcedBlocked.expected_remaining_exalted).toBe(4);
    expect(forcedBlocked.collateral_risk).toBe("Low");
  });

  it("computes Well of Souls 3-choice unveil without replacement (+ Omen of Abyssal Echoes) and refuses fake boosts for non-existent catalysts", () => {
    const desPool: ModPoolSpec = {
      itemClass: "Rings",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        { id: "d1", group: "G1", name: "G1", text: "+# to maximum Life", side: "prefix", ilvl: 1, weight: 100, tier: 1, influence: "Desecrated", tags: ["life"] },
        { id: "d2", group: "G2", name: "G2", text: "+# to maximum Mana", side: "prefix", ilvl: 1, weight: 100, tier: 1, influence: "Desecrated", tags: ["mana"] },
        { id: "d3", group: "G3", name: "G3", text: "+#% to Fire Resistance", side: "suffix", ilvl: 1, weight: 100, tier: 1, influence: "Desecrated", tags: ["fire", "resistance"] },
        { id: "d4", group: "G4", name: "G4", text: "+#% to Cold Resistance", side: "suffix", ilvl: 1, weight: 100, tier: 1, influence: "Desecrated", tags: ["cold", "resistance"] },
      ],
    };
    const unveil3 = computeCraftOdds({ pool: desPool, ilvl: 82, target: "maximum Life", lever: "desecrate" });
    expect(unveil3.hitProbability).toBeCloseTo(0.75, 10);

    const echoes = computeCraftOdds({ pool: desPool, ilvl: 82, target: "maximum Life", lever: "desecrate", omen: "Omen of Abyssal Echoes" });
    expect(echoes.hitProbability).toBeCloseTo(1 - 0.25 * 0.25, 10);

    // Non-existent catalyst ("resistance", isRealCatalyst: false) must warn and NOT boost
    const ringPool = resolveBundledModPool("Rings")!;
    const unboosted = computeCraftOdds({ pool: ringPool, ilvl: 82, target: "Fire Resistance", lever: "exalt" });
    const fakeCat = computeCraftOdds({
      pool: ringPool,
      ilvl: 82,
      target: "Fire Resistance",
      lever: "exalt",
      omen: "catalysing_exaltation",
      catalyst: "resistance",
      quality: 20,
    });
    expect(fakeCat.catalystMultiplier).toBe(1);
    expect(fakeCat.hitProbability).toBeCloseTo(unboosted.hitProbability, 10);
    expect(fakeCat.warnings?.some((w) => /does not exist/i.test(w))).toBe(true);
  });

  it("includes community-estimate provenance in sweetspot & midcraft, honors midcraft prices override, and adds Whittling ilvl caveat in ssp", () => {
    const pool = resolveBundledModPool("Warmonger Bow")!;
    const sw = computeIlvlSweetspot({ pool, targets: ["increased Attack Speed"], minIlvl: 75, maxIlvl: 82 });
    expect(sw.provenance).toMatch(/community-estimate/i);

    const paste = `Item Class: Bows
Rarity: Rare
Doom Bane
Warmonger Bow
--------
Item Level: 82
--------
{ Suffix Modifier "of Haste" (Tier: 2) }
15% increased Attack Speed
`;
    const adv = adviseMidCraft({ item_text: paste, pool, targets: ["T1 increased Physical Damage"], prices: { exaltEx: 7, greaterExaltEx: 33, perfectExaltEx: 123, sinistralExaltEx: 20 } });
    expect(adv.provenance).toMatch(/community-estimate/i);
    expect(adv.alternatives.find((a) => a.action === "Exalted Orb slam")?.cost_exalted).toBe(7);
    expect(adv.alternatives.find((a) => /^Greater Exalted Orb/.test(a.action))?.cost_exalted).toBe(33);
    expect(adv.alternatives.find((a) => /Sinistral Exaltation \+ Perfect Exalted Orb/.test(a.action))?.cost_exalted).toBe(143);

    // Whittling caveat in SSP
    const ssp = solveCraftSspMdp({
      pool,
      ilvl: 82,
      targets: ["T1 increased Physical Damage", "T1 increased Attack Speed"],
      prices: { whittlingEx: 5, chaosEx: 1, greaterChaosEx: 2, perfectChaosEx: 3, baseEx: 500 },
    })!;
    const whittleEntry = Object.values(ssp.policy).find((e) => e.actionId === "whittling_chaos");
    expect(whittleEntry?.action).toMatch(/lowest mod ilvl/i);
    expect(ssp.policy[sspStateKey(0, 0, 0)]).toBeDefined();
  });
});

describe("Wave 1C PoE 2 1.0 validation rules", () => {
  const rareBody = (over: Partial<CraftItemState> = {}): CraftItemState => ({
    itemClass: "Body Armours",
    baseType: "Feathered Raiment",
    ilvl: 82,
    rarity: "rare",
    mods: [
      { text: "+100 to maximum Life", side: "prefix" },
      { text: "+35% to Fire Resistance", side: "suffix" },
    ],
    ...over,
  });

  it("validates Vaal Orb and Vaal Cultivation Orb with irreversible warnings, and blocks removed Omen of Corruption", () => {
    const vaal = validateCraftStep(rareBody(), { action: "Vaal Orb" });
    expect(vaal.result.status).toBe("ok");
    expect(vaal.next.corrupted).toBe(true);
    expect(vaal.result.risks.some((r) => /irreversible/i.test(r.text))).toBe(true);

    // Omen of Corruption was removed from active drop pools & Currency Exchange (legacy Standard-only)
    const omenVaal = validateCraftStep(rareBody(), { action: "Omen of Corruption + Vaal Orb" });
    expect(omenVaal.result.status).toBe("blocked");
    expect(omenVaal.result.rules_applied.some((r) => r.id === "omen.removed_corruption")).toBe(true);
    expect(omenVaal.result.reasons.join(" ")).toMatch(/removed.*Currency Exchange|legacy Standard-only/i);
    expect(omenVaal.next.corrupted).not.toBe(true);

    expect(validateCraftStep(rareBody(), { action: "Omen of Corruption" }).result.status).toBe("blocked");
    expect(validateCraftStep(rareBody({ corrupted: true }), { action: "Vaal Orb" }).result.status).toBe("blocked");
    expect(validateCraftStep(rareBody({ mirrored: true }), { action: "Vaal Orb" }).result.status).toBe("blocked");
    expect(validateCraftStep(rareBody(), { action: "Omen of Corruption + Exalted Orb" }).result.status).toBe("blocked");

    // Vaal Cultivation Orb requires Unique, non-corrupted/non-mirrored, and rejects Omen of Corruption
    expect(validateCraftStep(rareBody(), { action: "Vaal Cultivation Orb" }).result.status).toBe("blocked");
    const uniqueArmor = rareBody({ rarity: "unique", baseType: "Doryani's Prototype" });
    expect(validateCraftStep({ ...uniqueArmor, corrupted: true }, { action: "Vaal Cultivation Orb" }).result.status).toBe("blocked");
    expect(validateCraftStep({ ...uniqueArmor, mirrored: true }, { action: "Vaal Cultivation Orb" }).result.status).toBe("blocked");
    expect(validateCraftStep(uniqueArmor, { action: "Omen of Corruption + Vaal Cultivation Orb" }).result.status).toBe("blocked");

    const cultOk = validateCraftStep(uniqueArmor, { action: "Vaal Cultivation Orb" });
    expect(cultOk.result.status).toBe("ok");
    expect(cultOk.next.corrupted).toBe(true);
    expect(cultOk.result.risks.some((r) => /irreversible/i.test(r.text))).toBe(true);
    expect(cultOk.result.risks.some((r) => /Lightning Resistance/i.test(r.text))).toBe(true);
  });

  it("blocks unlisted Omens against data/live-catalog-1.0.json while passing all live crafting omens", () => {
    const unlistedSolo = validateCraftStep(rareBody(), { action: "Omen of Nonexistent" });
    expect(unlistedSolo.result.status).toBe("blocked");
    expect(unlistedSolo.result.rules_applied.some((r) => r.id === "omen.unlisted_or_removed")).toBe(true);
    expect(unlistedSolo.result.reasons.join(" ")).toMatch(/Conquerors of Wraeclast/i);

    const unlistedWithOrb = validateCraftStep(rareBody(), { action: "Omen of Nonexistent + Exalted Orb" });
    expect(unlistedWithOrb.result.status).toBe("blocked");
    expect(unlistedWithOrb.result.rules_applied.some((r) => r.id === "omen.unlisted_or_removed")).toBe(true);

    expect(validateCraftStep(rareBody(), { action: "Omen of Whittling + Chaos Orb" }).result.status).toBe("ok");
    expect(validateCraftStep(rareBody(), { action: "Omen of Sanctification + Divine Orb" }).result.status).toBe("ok");
    expect(validateCraftStep(rareBody(), { action: "Omen of the Blessed + Divine Orb" }).result.status).toBe("ok");
    expect(validateCraftStep(rareBody(), { action: "Omen of Greater Exaltation + Exalted Orb" }).result.status).toBe("ok");
    const withDes = rareBody({
      mods: [
        { text: "+100 to maximum Life", side: "prefix" },
        { text: "+35% to Fire Resistance", side: "suffix", desecrated: true },
      ],
    });
    expect(validateCraftStep(withDes, { action: "Omen of Light + Orb of Annulment" }).result.status).toBe("ok");
  });

  it("validates Orb of Chance / Omen of Chance (Normal only, non-corrupted, destruction risk)", () => {
    const normalBelt: CraftItemState = { itemClass: "Belts", baseType: "Heavy Belt", ilvl: 82, rarity: "normal", mods: [] };
    const blindChance = validateCraftStep(normalBelt, { action: "Orb of Chance" });
    expect(blindChance.result.status).toBe("ok");
    expect(blindChance.result.risks.some((r) => r.severity === "high" && /destroys/i.test(r.text))).toBe(true);

    const safeChance = validateCraftStep(normalBelt, { action: "Omen of Chance + Orb of Chance" });
    expect(safeChance.result.status).toBe("ok");
    expect(safeChance.result.risks.some((r) => /prevents.*destroyed/i.test(r.text))).toBe(true);

    expect(validateCraftStep({ ...normalBelt, rarity: "magic" }, { action: "Orb of Chance" }).result.status).toBe("blocked");
    expect(validateCraftStep({ ...normalBelt, rarity: "rare" }, { action: "Orb of Chance" }).result.status).toBe("blocked");
    expect(validateCraftStep({ ...normalBelt, corrupted: true }, { action: "Orb of Chance" }).result.status).toBe("blocked");
    expect(validateCraftStep(rareBody(), { action: "Omen of Chance + Exalted Orb" }).result.status).toBe("blocked");
  });

  it("validates Artificer's Orb socket caps by item class and rejects corrupted/mirrored/non-socketable items", () => {
    const body0 = rareBody({ sockets: 0 });
    const body1 = validateCraftStep(body0, { action: "Artificer's Orb" });
    expect(body1.result.status).toBe("ok");
    expect(body1.next.sockets).toBe(1);
    const body2 = validateCraftStep(body1.next, { action: "Artificer's Orb" });
    expect(body2.result.status).toBe("ok");
    expect(body2.next.sockets).toBe(2);
    const body3 = validateCraftStep(body2.next, { action: "Artificer's Orb" });
    expect(body3.result.status).toBe("blocked");
    expect(body3.result.reasons.join(" ")).toMatch(/2\/2 socket/i);

    const gloves1: CraftItemState = { itemClass: "Gloves", ilvl: 82, rarity: "rare", sockets: 1, mods: [] };
    expect(validateCraftStep(gloves1, { action: "Artificer's Orb" }).result.status).toBe("blocked");

    const ring: CraftItemState = { itemClass: "Rings", ilvl: 82, rarity: "rare", mods: [] };
    expect(validateCraftStep(ring, { action: "Artificer's Orb" }).result.status).toBe("blocked");
    expect(validateCraftStep(rareBody({ corrupted: true }), { action: "Artificer's Orb" }).result.status).toBe("blocked");
    expect(validateCraftStep(rareBody({ mirrored: true }), { action: "Artificer's Orb" }).result.status).toBe("blocked");

    // Reads Sockets: S S from pasted text
    const pastedBody = itemStateFromText(`Item Class: Body Armours
Rarity: Rare
Test Vest
Feathered Raiment
--------
Sockets: S S
--------
Item Level: 82`);
    expect(pastedBody.sockets).toBe(2);
    expect(validateCraftStep(pastedBody, { action: "Artificer's Orb" }).result.status).toBe("blocked");
  });

  it("validates Greater/Perfect Orb of Augmentation (Magic with 1 open affix slot and ilvl floor)", () => {
    const magicOneMod: CraftItemState = {
      itemClass: "Bows",
      ilvl: 82,
      rarity: "magic",
      mods: [{ text: "+150% increased Physical Damage", side: "prefix" }],
    };
    const greaterOk = validateCraftStep(magicOneMod, { action: "Greater Orb of Augmentation" });
    expect(greaterOk.result.status).toBe("ok");
    expect(greaterOk.next.mods).toHaveLength(2);

    const perfectOk = validateCraftStep(magicOneMod, { action: "Perfect Orb of Augmentation" });
    expect(perfectOk.result.status).toBe("ok");
    expect(perfectOk.next.mods).toHaveLength(2);

    // Rejects Normal, Rare, full 2-mod Magic, and below ilvl floor (44 / 70)
    expect(validateCraftStep({ ...magicOneMod, rarity: "normal", mods: [] }, { action: "Greater Orb of Augmentation" }).result.status).toBe("blocked");
    expect(validateCraftStep({ ...magicOneMod, rarity: "rare" }, { action: "Perfect Orb of Augmentation" }).result.status).toBe("blocked");
    expect(validateCraftStep(greaterOk.next, { action: "Greater Orb of Augmentation" }).result.status).toBe("blocked");
    expect(validateCraftStep({ ...magicOneMod, ilvl: 40 }, { action: "Greater Orb of Augmentation" }).result.status).toBe("blocked");
    expect(validateCraftStep({ ...magicOneMod, ilvl: 65 }, { action: "Perfect Orb of Augmentation" }).result.status).toBe("blocked");
  });

  it("blocks disabled Expedition Recombinator & removed Omen of Recombination (0.5.0) and validates 3-to-1 Reforging Bench", () => {
    const bowA: CraftItemState = {
      itemClass: "Bows",
      baseType: "Warmonger Bow",
      ilvl: 82,
      rarity: "rare",
      mods: [{ text: "+150% increased Physical Damage", side: "prefix" }],
    };
    const bowB: CraftItemState = {
      itemClass: "Bows",
      baseType: "Gemini Bow",
      ilvl: 80,
      rarity: "rare",
      mods: [{ text: "25% increased Attack Speed", side: "suffix" }],
    };
    for (const step of [
      { action: "Expedition Recombinator + Omen of Recombination", donorItems: [bowB] },
      { action: "Expedition Recombinator", donorItems: [bowB] },
      { action: "Recombinator" },
      { action: "Recombine" },
      { action: "Omen of Recombination" },
      { action: "Omen of Recombination + Exalted Orb" },
    ]) {
      const res = validateCraftStep(bowA, step);
      expect(res.result.status, step.action).toBe("blocked");
      expect(res.result.reasons.join(" "), step.action).toMatch(/0\.5\.0/);
      expect(res.result.reasons.join(" "), step.action).toMatch(/1\.0\.0/);
      expect(res.next).toBe(bowA);
    }

    // Regression: computeCraftPlan never surfaces a "recombinator" alternative
    const ringPool = resolveBundledModPool("Rings")!;
    const plan = computeCraftPlan({
      pool: ringPool,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      sims: 200,
      seed: 12,
    });
    expect(plan.alternatives?.some((a) => (a.label as string) === "recombinator")).toBe(false);
    expect((plan as unknown as Record<string, unknown>).recombinator_comparison).toBeUndefined();

    // 3-to-1 Reforging Bench / Forgemaster's Bench
    const bench3 = validateCraftStep(bowA, {
      action: "3-to-1 Reforging Bench",
      donorItems: [
        { ...bowA, ilvl: 78 },
        { ...bowA, ilvl: 84 },
      ],
    });
    expect(bench3.result.status).toBe("ok");
    expect(bench3.next.ilvl).toBe(78);
    expect(bench3.next.mods).toEqual([]);

    expect(validateCraftStep(bowA, { action: "Forgemaster's Bench" }).result.status).toBe("ok");
    expect(
      validateCraftStep(bowA, {
        action: "3-to-1 Reforging Bench",
        donorItems: [
          { ...bowA, baseType: "Gemini Bow" },
          { ...bowA },
        ],
      }).result.status,
    ).toBe("blocked");
    expect(
      validateCraftStep(bowA, {
        action: "3-to-1 Reforging Bench",
        donorItems: [
          { ...bowA, rarity: "magic" },
          { ...bowA },
        ],
      }).result.status,
    ).toBe("blocked");
    expect(
      validateCraftStep(bowA, {
        action: "3-to-1 Reforging Bench",
        donorItems: [{ ...bowA }],
      }).result.status,
    ).toBe("blocked");
  });

  it("recognizes all 13 Verisium Remnant Alloys from alloys-1.0.ts and enforces 1/2 crafted-mod cap", () => {
    expect(ALLOY_CATALOG_1_0).toHaveLength(13);
    for (const alloy of ALLOY_CATALOG_1_0) {
      const res = validateCraftStep(rareBody(), { action: alloy.name });
      expect(res.result.status, alloy.name).toBe("ok");
      expect(res.next.mods.some((m) => m.crafted), alloy.name).toBe(true);

      // 2nd alloy without Astrid's Creativity is blocked; with Astrid's Creativity succeeds; 3rd is blocked
      const secondBlocked = validateCraftStep(res.next, { action: alloy.name });
      expect(secondBlocked.result.status, `${alloy.name} cap 1`).toBe("blocked");

      const withAstrid = validateCraftStep(res.next, { action: "Socket Astrid's Creativity" });
      expect(withAstrid.result.status).toBe("ok");
      const secondOk = validateCraftStep(withAstrid.next, { action: alloy.name });
      expect(secondOk.result.status, `${alloy.name} cap 2`).toBe("ok");
      expect(validateCraftStep(secondOk.next, { action: alloy.name }).result.status).toBe("blocked");
    }
  });

  it("treats Omen of Greater Exaltation as +2 modifiers and requires two open affix slots", () => {
    const ok = validateCraftStep(rareBody(), { action: "Omen of Greater Exaltation + Exalted Orb" });
    expect(ok.result.status).toBe("ok");
    expect(ok.next.mods).toHaveLength(4);

    const oneOpen = rareBody({
      mods: [
        { text: "+100 to maximum Life", side: "prefix" },
        { text: "+80 to maximum Mana", side: "prefix" },
        { text: "+25% to Fire Resistance", side: "suffix" },
        { text: "+25% to Cold Resistance", side: "suffix" },
        { text: "+25% to Lightning Resistance", side: "suffix" },
      ],
    });
    const blocked = validateCraftStep(oneOpen, { action: "Omen of Greater Exaltation + Exalted Orb" });
    expect(blocked.result.status).toBe("blocked");
    expect(blocked.result.reasons.join(" ")).toMatch(/adds 2 modifiers.*only 1 open affix slot/i);
  });

  it("validates Omen of the Blessed with Divine Orb and keeps all new rules/warnings glossary-clean", () => {
    const blessed = validateCraftStep(rareBody(), { action: "Omen of the Blessed + Divine Orb" });
    expect(blessed.result.status).toBe("ok");
    expect(blessed.result.risks.some((r) => /implicit/i.test(r.text))).toBe(true);
    expect(validateCraftStep(rareBody(), { action: "Omen of the Blessed + Exalted Orb" }).result.status).toBe("blocked");

    const allRuleText = DEFAULT_CRAFTING_RULES.map((r) => r.effect).join("\n");
    expect(checkPoe2Copy(allRuleText)).toEqual({ ok: true, issues: [] });
  });

  it("blocks Orb of Fusing and reports glossary-clean replacement guidance", () => {
    for (const action of ["Orb of Fusing", "fusing orb", "link with 20 fusings"]) {
      const res = validateCraftStep(rareBody(), { action });
      expect(res.result.status, action).toBe("blocked");
      expect(res.result.rules_applied.some((r) => r.id === "poe1.removed.orb_of_fusing")).toBe(true);
      expect(checkPoe2Copy(res.result.reasons.join(" "))).toEqual({ ok: true, issues: [] });
    }
  });

  it("extracts omens cleanly across prose delimiters and slash-joined pairs", () => {
    expect(extractOmens("Omen of Whittling with Chaos Orb")).toEqual(["Omen of Whittling"]);
    expect(extractOmens("Omen of Light to remove Desecrated mod")).toEqual(["Omen of Light"]);
    expect(extractOmens("Omen of Recombination with two rings")).toEqual(["Omen of Recombination"]);
    expect(extractOmens("Omen of Sinistral/Dextral Coronation + Regal Orb")).toEqual([
      "Omen of Sinistral Coronation",
      "Omen of Dextral Coronation",
    ]);
    expect(extractOmens("Apply Omen of Dextral Exaltation or Omen of Sinistral Exaltation + Exalted Orb")).toEqual([
      "Omen of Dextral Exaltation",
      "Omen of Sinistral Exaltation",
    ]);

    const whittling = validateCraftStep(rareBody(), { action: "Omen of Whittling with Chaos Orb" });
    expect(whittling.result.status).toBe("ok");

    const recomb = validateCraftStep(rareBody(), { action: "Omen of Recombination with two rings" });
    expect(recomb.result.status).toBe("blocked");
    expect(recomb.result.rules_applied.some((r) => r.id === "omen.removed_recombination")).toBe(true);

    const coronation = validateCraftStep(rareBody({ rarity: "magic" }), {
      action: "Omen of Sinistral/Dextral Coronation + Regal Orb",
    });
    expect(coronation.result.status).toBe("blocked");
    expect(coronation.result.rules_applied.some((r) => r.id === "omen.removed_omen")).toBe(true);

    const slashCrys = validateCraftStep(rareBody(), {
      action: "Omen of Sinistral/Dextral Crystallisation + Perfect Essence of Haste",
    });
    expect(slashCrys.result.status).toBe("blocked");
    expect(slashCrys.result.rules_applied.some((r) => r.id === "omen.conflict_opposite_side")).toBe(true);

    const orConflict = validateCraftStep(rareBody(), {
      action: "Omen of Dextral Exaltation or Omen of Sinistral Exaltation + Exalted Orb",
    });
    expect(orConflict.result.status).toBe("blocked");
    expect(orConflict.result.rules_applied.some((r) => r.id === "omen.conflict_opposite_side")).toBe(true);
  });

  it("enforces two open slots on the targeted side for Omen of Greater Exaltation + Sinistral/Dextral Exaltation", () => {
    const onePrefixOneSuffixOpen = rareBody({
      mods: [
        { text: "+100 to maximum Life", side: "prefix" },
        { text: "+80 to maximum Mana", side: "prefix" },
        { text: "+25% to Fire Resistance", side: "suffix" },
        { text: "+25% to Cold Resistance", side: "suffix" },
      ],
    });
    const blocked = validateCraftStep(onePrefixOneSuffixOpen, {
      action: "Omen of Greater Exaltation + Omen of Sinistral Exaltation + Exalted Orb",
    });
    expect(blocked.result.status).toBe("blocked");
    expect(blocked.result.reasons.join(" ")).toMatch(/2 prefix modifiers.*only 1 open prefix slot/i);

    const twoPrefixOpen = rareBody({
      mods: [
        { text: "+100 to maximum Life", side: "prefix" },
        { text: "+25% to Fire Resistance", side: "suffix" },
        { text: "+25% to Cold Resistance", side: "suffix" },
      ],
    });
    const ok = validateCraftStep(twoPrefixOpen, {
      action: "Omen of Greater Exaltation + Omen of Sinistral Exaltation + Exalted Orb",
    });
    expect(ok.result.status).toBe("ok");
    expect(ok.next.mods.filter((m) => m.side === "prefix")).toHaveLength(3);

    const ambiguous = rareBody({
      mods: [
        { text: "+100 to maximum Life", side: "prefix" },
        { text: "Unknown custom modifier", side: "unknown" },
        { text: "+25% to Fire Resistance", side: "suffix" },
      ],
    });
    const warnOnly = validateCraftStep(ambiguous, {
      action: "Omen of Greater Exaltation + Omen of Sinistral Exaltation + Exalted Orb",
    });
    expect(warnOnly.result.status).toBe("ok");
    expect(warnOnly.result.risks.some((r) => /Two open prefix slots.*depend on mods whose side is unknown/i.test(r.text))).toBe(true);
  });

  it("propagates allowKeeperLoss into compound crafting steps", () => {
    const lowestKeeper = rareBody({
      mods: [
        { text: "+10 to maximum Life", side: "prefix", modLevel: 1, keep: true },
        { text: "+25% to Fire Resistance", side: "suffix", modLevel: 50 },
      ],
    });
    const blocked = validateCraftStep(lowestKeeper, { action: "Omen of Whittling + Chaos Orb -> Exalted Orb" });
    expect(blocked.result.status).toBe("blocked");

    const allowed = validateCraftStep(lowestKeeper, {
      action: "Omen of Whittling + Chaos Orb -> Exalted Orb",
      allowKeeperLoss: true,
    });
    expect(allowed.result.status).toBe("ok");
  });
});

describe("Real-world calibration rules (Forgemark/Bloodmark fracture traps & Bloodvial eligibility)", () => {
  it("rc-02: blocks Reforge at Varric's Reforging Bench for fractured Forgemarked modifier due to fractured immutability", () => {
    const itemText = `Item Class: One Hand Swords
Rarity: Rare
Iron Bane
Rune Sword
--------
Item Level: 82
--------
+5 to Level of all Melee Skills
Forgemarked modifier (fractured)
+28% to Fire Resistance`;
    const out = runCraftValidate({ item_text: itemText, steps: ["Reforge at Varric's Reforging Bench"] });
    expect(out.verdict).toBe("invalid");
    expect(out.blocked).toHaveLength(1);
    const reason = out.blocked[0]!.reasons.join(" ");
    expect(reason).toMatch(/fractured immutability/i);
    expect(reason).toMatch(/forgemark/i);
    expect(reason).toMatch(/cannot be unveiled/i);
    expect(reason).not.toMatch(/requires at least one Forgemark or Bloodvial applied/i);
    expect(out.steps[0]!.rules_applied.some((r) => r.id === "forgemark.fractured_locked")).toBe(true);
    expect(checkPoe2Copy(reason)).toEqual({ ok: true, issues: [] });
  });

  it("rc-05: blocks Reforge at Varric's Reforging Bench for fractured unrevealed Bloodmark due to fractured immutability", () => {
    const itemText = `Item Class: Bows
Rarity: Rare
Blood Fang
Warmonger Bow
--------
Item Level: 82
--------
160% increased Physical Damage
Unrevealed Bloodmark (fractured)
+30% to Cold Resistance`;
    const out = runCraftValidate({ item_text: itemText, steps: ["Reforge at Varric's Reforging Bench"] });
    expect(out.verdict).toBe("invalid");
    expect(out.blocked).toHaveLength(1);
    const reason = out.blocked[0]!.reasons.join(" ");
    expect(reason).toMatch(/fractured immutability/i);
    expect(reason).toMatch(/bloodmark/i);
    expect(reason).toMatch(/permanently locked/i);
    expect(reason).not.toMatch(/requires at least one Forgemark or Bloodvial applied/i);
    expect(out.steps[0]!.rules_applied.some((r) => r.id === "forgemark.fractured_locked")).toBe(true);
    expect(checkPoe2Copy(reason)).toEqual({ ok: true, issues: [] });
  });

  it("rc-01 sceptre: rejects Bloodvial of Komaki on Sceptres (catalog-driven eligibility)", () => {
    const itemText = `Item Class: Sceptres
Rarity: Rare
Ash Wand
Rattling Sceptre
--------
Item Level: 82
--------
+3 to Level of all Minion Skills
+25% to Fire Resistance`;
    const out = runCraftValidate({ item_text: itemText, steps: ["Bloodvial of Komaki"] });
    expect(out.verdict).toBe("invalid");
    expect(out.blocked).toHaveLength(1);
    const reason = out.blocked[0]!.reasons.join(" ");
    expect(reason).toMatch(/Bloodvial of Komaki cannot be used on Sceptres/i);
    expect(reason).toMatch(/ineligible/i);
    expect(checkPoe2Copy(reason)).toEqual({ ok: true, issues: [] });

    // Also blocks when itemClass is omitted and resolved from baseType
    const baseOnly = validateCraftStep(
      {
        itemClass: "",
        baseType: "Rattling Sceptre",
        ilvl: 82,
        rarity: "rare",
        mods: [
          { text: "+3 to Level of all Minion Skills", side: "prefix" },
          { text: "+25% to Fire Resistance", side: "suffix" },
        ],
      },
      { action: "Bloodvial of Komaki" },
    );
    expect(baseOnly.result.status).toBe("blocked");
    expect(baseOnly.result.reasons.join(" ")).toMatch(/Sceptres/i);

    // Other weapon classes remain eligible for Bloodvial of Komaki
    const sword = validateCraftStep(
      {
        itemClass: "One Hand Swords",
        baseType: "Rune Sword",
        ilvl: 82,
        rarity: "rare",
        mods: [
          { text: "120% increased Physical Damage", side: "prefix" },
          { text: "+25% to Fire Resistance", side: "suffix" },
        ],
      },
      { action: "Bloodvial of Komaki" },
    );
    expect(sword.result.status).toBe("ok");
  });

  it("rc-01 annulment: warns high-severity that Orb of Annulment can remove an unfractured Bloodvial/Forgemark modifier", () => {
    const itemText = `Item Class: One Hand Swords
Rarity: Magic
Cruel Rune Sword of Bloodforging
--------
Item Level: 82
--------
120% increased Physical Damage
Bloodvial of Komaki (forgemarked suffix)`;
    const out = runCraftValidate({ item_text: itemText, steps: ["Orb of Annulment"] });
    expect(out.verdict).toBe("valid");
    const highRisk = out.risks.find((r) => r.severity === "high" && /Bloodvial\/Forgemark/i.test(r.text));
    expect(highRisk).toBeDefined();
    expect(highRisk!.text).toMatch(/NOT immune to annulment/i);
    expect(highRisk!.text).toMatch(/50% chance/i);
    expect(checkPoe2Copy(highRisk!.text)).toEqual({ ok: true, issues: [] });
  });

  it("rejects step objects missing a non-empty action string without throwing TypeError (split)", () => {
    expect(() =>
      validateCraftStep(bow(), { action: undefined as unknown as string }),
    ).toThrow(/action.*string/i);
    expect(() =>
      runCraftValidate({
        item: { itemClass: "Bows", ilvl: 79, rarity: "rare", mods: [] },
        steps: [{ orb: "Exalted Orb" }],
      }),
    ).toThrow(/step 1.*action/i);
  });

  it("rejects poe2_craft_validate step objects missing action at the MCP Zod schema layer", async () => {
    const handler = createExileMcpMcpHandler();
    const res = await handler({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "poe2_craft_validate",
        arguments: {
          item: { itemClass: "Bows", ilvl: 79, rarity: "rare", mods: [] },
          steps: [{}],
        },
      },
    });
    const text = (res as { result?: { isError?: boolean; content?: Array<{ text?: string }> } }).result?.content?.[0]?.text ?? "";
    expect((res as { result?: { isError?: boolean } }).result?.isError).toBe(true);
    expect(text).not.toMatch(/Cannot read properties of undefined/);
    expect(text).toMatch(/action/i);
  });

  it("enforces crafted-mod cap for Omen of Sinistral Crystallisation + Perfect Essence / Alloy and Fracture rules (#400, #401)", () => {
    const rareNoCraft = bow({
      mods: [
        { text: "+50 to maximum Life", side: "prefix" },
        { text: "Adds 10 to 20 Physical Damage", side: "prefix" },
        { text: "+20% to Fire Resistance", side: "suffix" },
      ],
    });
    const okCryst = validateCraftStep(rareNoCraft, {
      action: "Omen of Sinistral Crystallisation + Perfect Essence of Haste",
    });
    expect(okCryst.result.status).toBe("ok");

    // 2nd Essence on an item with 1/1 crafted mod is legitimately blocked (needs Astrid's Creativity for 2/2)
    const blockedCap = validateCraftStep(okCryst.next, {
      action: "Omen of Sinistral Crystallisation + Perfect Essence of Battle",
    });
    expect(blockedCap.result.status).toBe("blocked");
    expect(blockedCap.result.reasons.join(" ")).toMatch(/1\/1 crafted modifier/i);

    const withAstrid = validateCraftStep(okCryst.next, { action: "Socket Astrid's Creativity" });
    expect(withAstrid.result.status).toBe("ok");
    const okWithAstrid = validateCraftStep(withAstrid.next, {
      action: "Omen of Sinistral Crystallisation + Perfect Essence of Battle",
    });
    expect(okWithAstrid.result.status).toBe("ok");
    const blockedAtTwo = validateCraftStep(okWithAstrid.next, {
      action: "Omen of Sinistral Crystallisation + Transcendent Alloy",
    });
    expect(blockedAtTwo.result.status).toBe("blocked");
    expect(blockedAtTwo.result.reasons.join(" ")).toMatch(/2\/2 crafted modifier/i);

    // Fracturing Orb blocks already-fractured items and <4 non-Desecrated mods
    expect(validateCraftStep(bow(), { action: "Fracturing Orb" }).result.status).toBe("blocked");
    expect(validateCraftStep(rareNoCraft, { action: "Fracturing Orb" }).result.status).toBe("blocked");
    expect(
      validateCraftStep(
        bow({
          mods: [
            { text: "+50 to maximum Life", side: "prefix" },
            { text: "Adds 10 to 20 Physical Damage", side: "prefix" },
            { text: "15% increased Attack Speed", side: "suffix" },
            { text: "+20% to Fire Resistance", side: "suffix" },
          ],
        }),
        { action: "Fracturing Orb" },
      ).result.status,
    ).toBe("ok");
  });
});
