import { resolveBundledModPool, refineBasePoolForTargets } from "../data/pools.js";
import { resolveExPerDiv } from "../economy/divineRate.js";
import {
  buildBranchingCraftGuide,
  type BranchingCraftGuide,
  type PriceProvenance,
} from "./branchingGuide.js";
import { adviseMidCraft } from "./midcraft.js";
import { activatePoolInfluences } from "./craftingRunes.js";
import { computeCraftOdds, type CraftOddsResultWithDetails } from "./odds.js";
import { parsePoe2Item } from "./parser.js";
import { FORGEMARK_OR_BLOODMARK_MOD_RE, itemStateFromText, validateCraftStep, type StepRisk } from "./validate.js";

export interface CraftCoachInput {
  itemText: string;
  targets: string[];
  prices?: Record<string, number>;
  exPerDiv?: number;
  includeBranchingGuide?: boolean;
  finishedItemMarketDiv?: number | null;
  bankrollDiv?: number | null;
  priceSource?: PriceProvenance;
  partialHitResaleEx?: number;
  keeperMods?: string[];
}

export interface CoachStep {
  action: string;
  hit_prob: number | null;
  cost_ex: number | null;
  cost_div: number | null;
  risk: string;
  validation: { status: "ok" | "unrecognized"; reasons: string[]; risks: StepRisk[] };
}

export interface BlockedCoachStep {
  action: string;
  status: "blocked";
  reasons: string[];
  risks: StepRisk[];
}

export interface CraftCoachResult {
  item: { baseType: string; itemClass: string; rarity: string; ilvl: number };
  polarity: string;
  open_prefixes: number;
  open_suffixes: number;
  matched_targets: string[];
  missing_targets: string[];
  recommended: CoachStep | null;
  alternatives: CoachStep[];
  blocked_alternatives: BlockedCoachStep[];
  odds: {
    target: string;
    greater: CraftOddsResultWithDetails | null;
    perfect: CraftOddsResultWithDetails | null;
    greater_error?: string;
    perfect_error?: string;
  } | null;
  notes: string[];
  ex_per_div: number;
  ex_per_div_source: "caller" | "live_exchange" | "live_scout" | "stage_default" | "fallback";
  branching_guide?: BranchingCraftGuide;
  caveats: string[];
  self_contained: true;
}

const TERMINAL_RE =
  /^(?:BAIL OUT\b|All target mods hit\b|Item is (?:Corrupted|Sanctified|Mirrored)\b|Restart on fresh base\b|Sell as near-miss\b|Stop crafting\b)/i;

/** Validated end-to-end mid-craft coach: parse, pool, advise, odds, and rules-engine check of every step. */
export function runCraftCoach(input: CraftCoachInput): CraftCoachResult {
  const parsed = parsePoe2Item(input.itemText);
  const targets = input.targets.map((t) => t.trim()).filter(Boolean);
  const base =
    (parsed.baseType ? resolveBundledModPool(parsed.baseType) : null) ??
    (parsed.itemClass ? resolveBundledModPool(parsed.itemClass) : null);
  const pool = refineBasePoolForTargets(base, targets);
  if (!pool) {
    throw new Error(`No bundled mod pool for "${parsed.baseType || parsed.itemClass || "(unrecognized item text)"}".`);
  }

  const advice = adviseMidCraft({ item_text: input.itemText, pool, targets, prices: input.prices });
  const resolvedRate = resolveExPerDiv(input.exPerDiv);
  const exPerDiv = resolvedRate.exPerDiv;
  const exPerDivSource = resolvedRate.exPerDivSource;
  const toDiv = (ex: number | null) => (ex !== null && exPerDiv ? Math.round((ex / exPerDiv) * 1000) / 1000 : null);

  const state = itemStateFromText(input.itemText, { pool });
  const keepers = new Set(advice.classified_mods.filter((m) => m.is_keeper).map((m) => m.line));
  for (const m of state.mods) if (keepers.has(m.text)) m.keep = true;

  const blocked: BlockedCoachStep[] = [];
  const check = (
    action: string,
  ): { blocked: BlockedCoachStep | null; validation: CoachStep["validation"] } => {
    if (TERMINAL_RE.test(action.trim())) return { blocked: null, validation: { status: "ok", reasons: [], risks: [] } };
    const r = validateCraftStep(state, { action }).result;
    if (r.status === "blocked") return { blocked: { action, status: "blocked", reasons: r.reasons, risks: r.risks }, validation: { status: "ok", reasons: [], risks: [] } };
    return { blocked: null, validation: { status: r.status, reasons: r.reasons, risks: r.risks } };
  };

  const candidates: Array<{ action: string; hit_prob: number | null; cost_ex: number | null; risk: string }> = [
    {
      action: advice.recommended_action,
      hit_prob: advice.next_step_hit_prob,
      cost_ex: advice.expected_remaining_exalted,
      risk: advice.collateral_risk,
    },
    ...advice.alternatives.slice(0, 3).map((a) => ({
      action: a.action,
      hit_prob: a.hit_prob,
      cost_ex: a.cost_exalted,
      risk: a.risk,
    })),
  ];

  const valid: CoachStep[] = [];
  for (const c of candidates) {
    const { blocked: b, validation } = check(c.action);
    if (b) {
      blocked.push(b);
      continue;
    }
    valid.push({ ...c, cost_div: toDiv(c.cost_ex), validation });
  }
  // Remaining alternatives beyond the top 3 are still screened so none blocked leak through.
  for (const a of advice.alternatives.slice(3)) {
    const { blocked: b, validation } = check(a.action);
    if (b) blocked.push(b);
    else valid.push({ action: a.action, hit_prob: a.hit_prob, cost_ex: a.cost_exalted, cost_div: toDiv(a.cost_exalted), risk: a.risk, validation });
  }

  const [recommended = null, ...alternatives] = valid;

  let odds: CraftCoachResult["odds"] = null;
  const top = advice.missing_targets[0];
  if (top) {
    const oddsPool = activatePoolInfluences(pool, parsed.activeInfluences ?? []);
    const run = (lever: string) => {
      try {
        return {
          value: computeCraftOdds({
            pool: oddsPool,
            ilvl: parsed.ilvl || 82,
            target: top,
            lever,
            openPrefixes: advice.open_prefixes,
            openSuffixes: advice.open_suffixes,
          }),
        };
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
      }
    };
    const g = run("Greater Exalted Orb");
    const p = run("Perfect Exalted Orb");
    odds = {
      target: top,
      greater: g.value ?? null,
      perfect: p.value ?? null,
      ...(g.error ? { greater_error: g.error } : {}),
      ...(p.error ? { perfect_error: p.error } : {}),
    };
  }

  const branchingGuide =
    input.includeBranchingGuide && advice.missing_targets.length > 0
      ? buildBranchingCraftGuide({
          pool,
          ilvl: parsed.ilvl || 82,
          targets,
          prices: input.prices,
          exPerDiv,
          exPerDivSource,
          priceSource: input.priceSource,
          finishedItemMarketDiv: input.finishedItemMarketDiv,
          bankrollDiv: input.bankrollDiv,
          partialHitResaleEx: input.partialHitResaleEx,
          itemText: input.itemText,
          currentItem: state,
          keeperMods: input.keeperMods ?? [...keepers],
        })
      : undefined;

  const unfracturedMarks = state.mods.filter((m) => !m.fractured && FORGEMARK_OR_BLOODMARK_MOD_RE.test(m.text));
  const fracturedMarks = state.mods.filter((m) => m.fractured && FORGEMARK_OR_BLOODMARK_MOD_RE.test(m.text));
  const notes = [...(advice.strategic_notes ?? [])];
  if (unfracturedMarks.length > 0) {
    const markNames = unfracturedMarks.map((m) => `"${m.text}"`).join(", ");
    notes.push(
      `WARNING: ${markNames} is NOT immune to Orb of Annulment — Orb of Annulment can hit and remove the Bloodvial/Forgemark modifier itself.`,
    );
  }
  if (fracturedMarks.length > 0) {
    const markNames = fracturedMarks.map((m) => `"${m.text}"`).join(", ");
    notes.push(
      `WARNING: ${markNames} is Fractured (permanently locked due to fractured immutability) and cannot be unveiled, revealed, or processed at Varric's Reforging Bench.`,
    );
  }

  return {
    item: { baseType: parsed.baseType, itemClass: parsed.itemClass ?? "", rarity: parsed.rarity, ilvl: parsed.ilvl },
    polarity: "Sinistral = prefix, Dextral = suffix",
    open_prefixes: advice.open_prefixes,
    open_suffixes: advice.open_suffixes,
    matched_targets: advice.matched_targets,
    missing_targets: advice.missing_targets,
    recommended,
    alternatives,
    blocked_alternatives: blocked,
    odds,
    notes,
    ex_per_div: exPerDiv,
    ex_per_div_source: exPerDivSource,
    ...(branchingGuide ? { branching_guide: branchingGuide } : {}),
    self_contained: true,
    caveats: [
      "Complete validated result — includes next step, odds range, and validation; do NOT re-call poe2_craft_next or poe2_craft_validate for the same item/targets.",
      "Community-estimated mod weights: odds are ranges, not guarantees.",
      "Prices are in ex (default 266 ex/div, the shared fallback when exPerDiv is omitted and no live rate is supplied). All returned steps are already validated via poe2_craft_validate — avoid redundant poe2_craft_next/poe2_craft_validate calls for the same step unless changing targets or checking live Trade2 comps.",
      "Divine Orbs only reroll numeric values WITHIN an existing mod's rolled tier — they never upgrade tiers (e.g. cannot turn T7 into T1).",
    ],
  };
}

/** Runs the validated mid-craft coach and attaches a branching guide with Buy-vs-Craft truth gate. */
export function coachCraftWithBranchingGuide(
  input: Omit<CraftCoachInput, "includeBranchingGuide">,
): CraftCoachResult & { branching_guide?: BranchingCraftGuide } {
  return runCraftCoach({ ...input, includeBranchingGuide: true });
}
