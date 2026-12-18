import { describe, expect, it } from "vitest";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import { guardMidCraft, guardPlan, runCraftValidate } from "./guard.js";
import { DEFAULT_CRAFTING_RULES, itemStateFromText, validateCraftSequence, validateCraftStep, type CraftItemState, type CraftingRule } from "./validate.js";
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
