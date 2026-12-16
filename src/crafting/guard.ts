import type { CraftPlanResult, ItemRarity, MidCraftResult, ModPoolSpec } from "../types.js";
import type { MidCraftResultWithClassifiedMods } from "./midcraft.js";
import {
  DEFAULT_CRAFTING_RULES,
  actionKeys,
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

const TERMINAL_NON_ORB_RE =
  /^(?:BAIL OUT\b|All target mods hit\b|Item is (?:Corrupted|Sanctified|Mirrored)\b|Restart on fresh base\b|Sell as near-miss\b)/i;

function isTerminalNonOrbAction(action: string): boolean {
  return TERMINAL_NON_ORB_RE.test(action.trim());
}

function inferStartingRarity(firstAction?: string): ItemRarity {
  if (!firstAction) return "rare";
  const firstPart = firstAction.split(/\s*->\s*/)[0]?.trim() ?? firstAction;
  const { keys } = actionKeys({ action: firstPart });
  const k = keys[0];
  if (k === "orb:transmute" || k === "orb:alchemy") return "normal";
  if (k === "orb:augment" || k === "orb:regal" || k === "essence:magic_to_rare") return "magic";
  return "rare";
}

/** Runs every craft_plan step sequentially through the validator from actual starting rarity and moves blocked steps out of the plan. */
export function guardPlan(pool: ModPoolSpec, ilvl: number, plan: CraftPlanResult): CraftPlanResult & {
  blocked_steps?: Array<{ step: number; action: string; reasons: string[] }>;
  unrecognized_steps?: Array<{ step: number; action: string; reasons: string[] }>;
  validation: { verdict: string; blocked: number; unrecognized: number };
} {
  let state: CraftItemState = {
    itemClass: pool.itemClass,
    ilvl,
    rarity: inferStartingRarity(plan.steps[0]?.action),
    mods: [],
    maxPrefixes: pool.maxPrefixes,
    maxSuffixes: pool.maxSuffixes,
  };
  const blocked: Array<{ step: number; action: string; reasons: string[] }> = [];
  const unrecognizedSteps: Array<{ step: number; action: string; reasons: string[] }> = [];
  let unverified = false;
  const steps = plan.steps.filter((s) => {
    const { result, next } = validateCraftStep(state, { action: s.action }, DEFAULT_CRAFTING_RULES);
    if (result.status === "blocked") {
      blocked.push({ step: s.step, action: s.action, reasons: result.reasons });
      return false;
    }
    if (result.status === "unrecognized") {
      unrecognizedSteps.push({ step: s.step, action: s.action, reasons: result.reasons });
    }
    if (result.rules_applied.some((r) => !r.verified)) unverified = true;
    state = next;
    return true;
  });
  const unrecognized = unrecognizedSteps.length;
  const verdict = blocked.length ? "invalid-steps-removed" : unrecognized || unverified ? "unverified-rules-used" : "valid";
  const extraNotes: string[] = [];
  if (blocked.length) extraNotes.push(`${blocked.length} step(s) failed validation and were removed; re-plan.`);
  if (unrecognized) extraNotes.push(`${unrecognized} step(s) were unrecognized by the rules engine and remain unverified.`);
  return {
    ...plan,
    steps,
    recommended_strategy: blocked.length ? steps.map((s) => s.action).join(" -> ") : plan.recommended_strategy,
    ...(blocked.length ? { blocked_steps: blocked } : {}),
    ...(unrecognized ? { unrecognized_steps: unrecognizedSteps } : {}),
    ...(extraNotes.length ? { provisional_notes: [...(plan.provisional_notes ?? []), ...extraNotes] } : {}),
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
  const check = (action: string) => {
    if (isTerminalNonOrbAction(action)) {
      return {
        status: "ok" as const,
        action,
        omens: [],
        reasons: [],
        risks: [],
        rules_applied: [],
        deterministic: true,
      };
    }
    return validateCraftStep(item, { action }).result;
  };
  const blocked_alternatives: Array<{ action: string; reasons: string[] }> = [];
  const alternatives = res.alternatives.filter((a) => {
    const r = check(a.action);
    if (r.status === "blocked") blocked_alternatives.push({ action: a.action, reasons: r.reasons });
    return r.status !== "blocked";
  });
  const rec = check(res.recommended_action);
  let recommended_action = res.recommended_action;
  let next_step_hit_prob = res.next_step_hit_prob;
  let collateral_risk = res.collateral_risk;
  let expected_remaining_exalted = res.expected_remaining_exalted;
  if (rec.status === "blocked") {
    blocked_alternatives.unshift({ action: res.recommended_action, reasons: rec.reasons });
    const fallback = alternatives[0];
    if (fallback) {
      recommended_action = fallback.action;
      next_step_hit_prob = fallback.hit_prob;
      collateral_risk = fallback.risk;
      expected_remaining_exalted =
        fallback.hit_prob > 0 ? Math.round((fallback.cost_exalted / fallback.hit_prob) * 10) / 10 : 0;
    } else {
      recommended_action = `No validated next step (blocked: ${rec.reasons[0]}). Buy or re-plan.`;
      next_step_hit_prob = 0;
      collateral_risk = "None (no validated step)";
      expected_remaining_exalted = 0;
    }
  }
  const verdict =
    rec.status === "blocked"
      ? "recommendation-replaced"
      : rec.status === "unrecognized" || rec.rules_applied.some((r) => !r.verified)
        ? "unverified-rules-used"
        : "valid";
  return {
    ...res,
    recommended_action,
    next_step_hit_prob,
    collateral_risk,
    expected_remaining_exalted,
    alternatives,
    ...(blocked_alternatives.length ? { blocked_alternatives } : {}),
    validation: { recommended: { status: rec.status, reasons: rec.reasons, risks: rec.risks }, verdict },
  };
}

export type { MidCraftResult };
