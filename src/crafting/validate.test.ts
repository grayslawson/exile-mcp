import { describe, expect, it } from "vitest";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import { guardMidCraft, guardPlan, runCraftValidate } from "./guard.js";
import { DEFAULT_CRAFTING_RULES, itemStateFromText, validateCraftSequence, validateCraftStep, type CraftItemState, type CraftingRule } from "./validate.js";
import { adviseMidCraft } from "./midcraft.js";
import { computeCraftPlan } from "./mdp.js";
import { resolveBundledModPool } from "../data/pools.js";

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
