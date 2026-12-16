import type { CraftPlanResult, MidCraftResult, ModPoolSpec } from "../types.js";
import type { MidCraftResultWithClassifiedMods } from "./midcraft.js";
import {
  DEFAULT_CRAFTING_RULES,
  itemStateFromText,
  validateCraftSequence,
  validateCraftStep,
  type CraftItemState,
  type CraftStep,
  type CraftingRule,
} from "./validate.js";

/** Implementation of the `poe2_craft_validate` MCP tool. */
export function runCraftValidate(args: Record<string, unknown>, rules: readonly CraftingRule[] = DEFAULT_CRAFTING_RULES) {
  const keep = Array.isArray(args.keep) ? args.keep.map(String) : undefined;
  let item: CraftItemState;
  if (typeof args.item_text === "string" && args.item_text.trim()) {
    item = itemStateFromText(args.item_text, { keep });
  } else if (args.item && typeof args.item === "object") {
    const raw = args.item as Partial<CraftItemState>;
    const keepers = (keep ?? []).map((k) => k.toLowerCase());
    item = {
      itemClass: String(raw.itemClass ?? ""),
      ilvl: Number(raw.ilvl ?? 82),
      rarity: raw.rarity ?? "rare",
      ...raw,
      mods: (raw.mods ?? []).map((m) => ({
        ...m,
        side: m.side ?? "unknown",
        keep: m.keep || keepers.some((k) => String(m.text).toLowerCase().includes(k)) || undefined,
      })),
    };
  } else {
    throw new Error("poe2_craft_validate needs item_text (pasted item) or item (structured).");
  }
  if (!Array.isArray(args.steps) || !args.steps.length) throw new Error("poe2_craft_validate needs a non-empty steps array.");
  const seq = validateCraftSequence(item, args.steps as Array<CraftStep | string>, rules);
  return {
    verdict: seq.verdict,
    start_state: item,
    steps: seq.steps,
    blocked: seq.blocked,
    risks: seq.risks,
    unverified_rules: seq.unverified_rules,
    final_state: seq.final_state,
    notes: [
      "Blocked steps must never be recommended, not even as 'try it'.",
      ...(seq.unverified_rules.length ? ["Unverified rules were used: state their outcomes as unverified and give no numbers for them."] : []),
    ],
  };
}

/** Runs every craft_plan step through the validator (item-independent checks) and moves blocked steps out of the plan. */
export function guardPlan(pool: ModPoolSpec, ilvl: number, plan: CraftPlanResult): CraftPlanResult & {
  blocked_steps?: Array<{ step: number; action: string; reasons: string[] }>;
  validation: { verdict: string; blocked: number; unrecognized: number };
} {
  const item: CraftItemState = { itemClass: pool.itemClass, ilvl, rarity: "rare", mods: [] };
  const blocked: Array<{ step: number; action: string; reasons: string[] }> = [];
  let unrecognized = 0;
  let unverified = false;
  const steps = plan.steps.filter((s) => {
    const { result } = validateCraftStep(item, { action: s.action }, DEFAULT_CRAFTING_RULES, { stateless: true });
    if (result.status === "blocked") blocked.push({ step: s.step, action: s.action, reasons: result.reasons });
    if (result.status === "unrecognized") unrecognized++;
    if (result.rules_applied.some((r) => !r.verified)) unverified = true;
    return result.status !== "blocked";
  });
  const verdict = blocked.length ? "invalid-steps-removed" : unrecognized || unverified ? "unverified-rules-used" : "valid";
  return {
    ...plan,
    steps,
    recommended_strategy: blocked.length ? steps.map((s) => s.action).join(" -> ") : plan.recommended_strategy,
    ...(blocked.length ? { blocked_steps: blocked, provisional_notes: [...(plan.provisional_notes ?? []), `${blocked.length} step(s) failed validation and were removed; re-plan.`] } : {}),
    validation: { verdict, blocked: blocked.length, unrecognized },
  };
}

/** Validates the recommended action and every alternative against the pasted item; blocked ones are dropped and listed. */
export function guardMidCraft(
  itemText: string,
  pool: ModPoolSpec,
  keep: string[] | undefined,
  res: MidCraftResultWithClassifiedMods,
): MidCraftResultWithClassifiedMods & {
  blocked_alternatives?: Array<{ action: string; reasons: string[] }>;
  validation: { recommended: { status: string; reasons: string[]; risks: unknown[] }; verdict: string };
} {
  const item = itemStateFromText(itemText, { pool, keep });
  const keepers = new Set(res.classified_mods.filter((m) => m.is_keeper).map((m) => m.line));
  for (const m of item.mods) if (keepers.has(m.text)) m.keep = true;
  const check = (action: string) => validateCraftStep(item, { action }).result;
  const blocked_alternatives: Array<{ action: string; reasons: string[] }> = [];
  const alternatives = res.alternatives.filter((a) => {
    const r = check(a.action);
    if (r.status === "blocked") blocked_alternatives.push({ action: a.action, reasons: r.reasons });
    return r.status !== "blocked";
  });
  const rec = check(res.recommended_action);
  let recommended_action = res.recommended_action;
  if (rec.status === "blocked") {
    blocked_alternatives.unshift({ action: res.recommended_action, reasons: rec.reasons });
    recommended_action = alternatives[0]?.action ?? `No validated next step (blocked: ${rec.reasons[0]}). Buy or re-plan.`;
  }
  const verdict = rec.status === "blocked" ? "recommendation-replaced" : rec.status === "unrecognized" || rec.rules_applied.some((r) => !r.verified) ? "unverified-rules-used" : "valid";
  return {
    ...res,
    recommended_action,
    alternatives,
    ...(blocked_alternatives.length ? { blocked_alternatives } : {}),
    validation: { recommended: { status: rec.status, reasons: rec.reasons, risks: rec.risks }, verdict },
  };
}

export type { MidCraftResult };
