import type { CraftPlanInput, CraftPlanResult, CraftPlanStep, ForgemarkConfig } from "../types.js";
import { computeCraftOdds } from "./odds.js";
import { mergeCraftPrices, solveCraftSspMdp, sspStateKey, type CraftPrices } from "./ssp.js";

export type { CraftPlanInput, CraftPrices, ForgemarkConfig };

/** Fast deterministic PRNG (Mulberry32) so Monte Carlo quantiles are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))));
  return Math.round(sorted[idx]! * 10) / 10;
}

/**
 * Stochastic Shortest-Path (SSP) MDP & Monte Carlo crafting planner.
 * For 1..4 resolvable targets, solves exact Bellman value iteration over `(hitMask, junkP, junkS)`
 * including Exalt / Greater / Perfect / Side-Targeted Omens / Greater Exaltation / Whittling / Annul / Restart,
 * and simulates `sims` complete finished items following the optimal policy for exact per-finished-item quantiles.
 * Falls back cleanly to the sequential heuristic planner when >4 targets or unmatchable targets are given.
 */
export function computeCraftPlan(input: CraftPlanInput): CraftPlanResult {
  const { resolved: prices, pricesUsed } = mergeCraftPrices(input.prices);
  const sims = Math.max(200, Math.min(10_000, input.sims ?? 2000));
  const buy = input.buy_exalted ?? null;

  const ssp = solveCraftSspMdp({
    pool: input.pool,
    ilvl: input.ilvl,
    targets: input.targets,
    prices,
    includeEssences: input.includeEssences,
    includeForgemarks: input.includeForgemarks,
    forgemarkConfig: input.forgemarkConfig,
    essenceTargetIndices: input.essenceTargetIndices,
  });

  if (ssp) {
    const rand = mulberry32(input.seed ?? 42);
    const runCosts: number[] = [];
    const maxActionsPerSim = 100_000;

    for (let s = 0; s < sims; s++) {
      let hitMask = 0;
      let junkP = 0;
      let junkS = 0;
      let spent = ssp.restartCostEx;
      let actions = 0;

      while (hitMask !== ssp.goalMask && actions < maxActionsPerSim) {
        actions++;
        const entry = ssp.policy[sspStateKey(hitMask, junkP, junkS)];
        if (!entry || entry.transitions.length === 0) break;
        spent += entry.costEx;

        const u = rand();
        let cum = 0;
        let next = entry.transitions[entry.transitions.length - 1]!;
        for (const tr of entry.transitions) {
          cum += tr.prob;
          if (u <= cum) {
            next = tr;
            break;
          }
        }
        hitMask = next.hitMask;
        junkP = next.junkP;
        junkS = next.junkS;
      }

      if (hitMask === ssp.goalMask) {
        runCosts.push(spent);
      }
    }

    runCosts.sort((a, b) => a - b);
    const expected = Math.round(ssp.optimalEvEx * 10) / 10;
    const p10 = quantile(runCosts, 0.1);
    const p50 = quantile(runCosts, 0.5);
    const p80 = quantile(runCosts, 0.8);
    const p95 = quantile(runCosts, 0.95);
    const bailout = buy !== null ? Math.round((runCosts.length ? Math.min(p80, buy * 0.85) : buy * 0.85) * 10) / 10 : p80;
    const verdict: CraftPlanResult["trade_vs_craft"] =
      buy === null
        ? "UNPRICED"
        : expected <= buy * 0.85
          ? "CRAFT"
          : expected >= buy * 1.15
            ? "BUY"
            : "BORDERLINE";

    const steps: CraftPlanStep[] = ssp.principalPath.map((pStep, idx) => {
      let hitP = 0;
      let hitS = 0;
      for (let k = 0; k < ssp.targetSides.length; k++) {
        if ((pStep.onHitState.hitMask & (1 << k)) !== 0) {
          if (ssp.targetSides[k] === "prefix") hitP++;
          else hitS++;
        }
      }
      const openP = Math.max(0, ssp.maxPrefixes - hitP - pStep.onHitState.junkP);
      const openS = Math.max(0, ssp.maxSuffixes - hitS - pStep.onHitState.junkS);
      const isLast = pStep.onHitState.hitMask === ssp.goalMask || idx === ssp.principalPath.length - 1;

      const onHit = isLast
        ? "Item complete — divine/quality & sell"
        : `Proceed to step ${idx + 2} (${hitP}P/${hitS}S locked, ${openP}P/${openS}S open)`;
      const bailoutNote =
        buy !== null && buy > 0
          ? pStep.expectedRemainingEx > buy * 0.85
            ? `Remaining EV (~${Math.round(pStep.expectedRemainingEx)} ex) exceeds 85% of buy price (${Math.round(buy)} ex) — buy finished item instead.`
            : `Remaining EV ~${Math.round(pStep.expectedRemainingEx)} ex vs ${Math.round(bailout)} ex bailout cap (85% of ${Math.round(buy)} ex buy) — stop if cumulative spend crosses ${Math.round(bailout)} ex.`
          : `Remaining EV ~${Math.round(pStep.expectedRemainingEx)} ex; stop and re-evaluate if spend exceeds p80 (${Math.round(p80)} ex).`;

      const stepNotes =
        pStep.actionId === "forgemark_bloodvial"
          ? `Lock preservation ${Math.round(pStep.hitProb * 100)}% (remaining EV ${Math.round(pStep.expectedRemainingEx)} ex)`
          : `~${(1 / Math.max(1e-9, pStep.hitProb)).toFixed(1)} attempts on this step (remaining EV ${Math.round(pStep.expectedRemainingEx)} ex)`;

      return {
        step: pStep.step,
        action: pStep.action,
        cost_exalted: Math.round(pStep.costEx * 10) / 10,
        hit_prob: Math.round(pStep.hitProb * 10000) / 10000,
        notes: stepNotes,
        recovery: {
          onHit,
          onMiss: pStep.onMissAction,
          bailoutNote,
        },
      };
    });

    return {
      base: input.pool.itemClass,
      ilvl: input.ilvl,
      targets: input.targets,
      recommended_strategy: steps.map((s) => s.action).join(" -> "),
      steps,
      expected_cost_exalted: expected,
      p10_exalted: p10,
      p50_exalted: p50,
      p80_exalted: p80,
      p95_exalted: p95,
      buy_exalted: buy,
      bailout_exalted: bailout,
      trade_vs_craft: verdict,
      sims,
      provenance: "exile-mcp SSP MDP + Monte Carlo solver (community-estimate weights)",
      prices_used: pricesUsed,
      solver: "ssp_mdp",
      sunk_cost_restart_ex: expected,
      mechanics_used: ssp.mechanicsUsed,
      provisional_notes: ssp.provisionalNotes,
    };
  }

  // Fallback heuristic sequential planner (for >4 targets or unmatchable/duplicate targets)
  const steps: CraftPlanStep[] = [];
  const stepMeta: Array<{
    stepEv: number;
    openAfter: number;
    openP: number;
    openS: number;
    lockedP: number;
    lockedS: number;
    side?: "prefix" | "suffix";
    isLast: boolean;
  }> = [];

  const stepProbs: Array<{ p: number; cost: number }> = [];
  const usedGroups: string[] = [];
  let openP = input.pool.maxPrefixes ?? 3;
  let openS = input.pool.maxSuffixes ?? 3;
  let lockedP = 0;
  let lockedS = 0;

  for (let i = 0; i < input.targets.length; i++) {
    const target = input.targets[i]!;
    const candidates: Array<{ name: string; lever: string; omen: string | null; cost: number }> = [
      { name: "Exalted Orb", lever: "exalt", omen: null, cost: prices.exaltEx },
      { name: "Greater Exalted Orb (lvl >= 35)", lever: "exalt_greater", omen: null, cost: prices.greaterExaltEx },
      { name: "Perfect Exalted Orb (lvl >= 50)", lever: "exalt_perfect", omen: null, cost: prices.perfectExaltEx },
      { name: "Omen of Sinistral Exaltation + Exalt", lever: "exalt", omen: "sinistral_exaltation", cost: prices.sinistralExaltEx + prices.exaltEx },
      { name: "Omen of Dextral Exaltation + Exalt", lever: "exalt", omen: "dextral_exaltation", cost: prices.dextralExaltEx + prices.exaltEx },
    ];

    let best: { name: string; p: number; cost: number; ev: number; group: string; side?: "prefix" | "suffix" } = {
      name: "Exalted Orb",
      p: 0,
      cost: prices.exaltEx,
      ev: Infinity,
      group: "",
    };
    for (const c of candidates) {
      const r = computeCraftOdds({
        pool: input.pool,
        ilvl: input.ilvl,
        target,
        lever: c.lever,
        omen: c.omen,
        existingGroups: usedGroups,
        openPrefixes: openP,
        openSuffixes: openS,
      });
      if (r.hitProbability <= 0) continue;
      const ev = (c.cost + (i === 0 ? prices.baseEx * 0.25 : 0)) / r.hitProbability;
      if (ev < best.ev) {
        best = {
          name: c.name,
          p: r.hitProbability,
          cost: c.cost,
          ev,
          group: r.matchedTiers[0]?.group ?? "",
          side: r.matchedTiers[0]?.side,
        };
      }
    }

    if (best.group) usedGroups.push(best.group);
    if (best.side === "prefix") {
      openP = Math.max(0, openP - 1);
      lockedP++;
    } else if (best.side === "suffix") {
      openS = Math.max(0, openS - 1);
      lockedS++;
    }
    stepProbs.push({ p: best.p, cost: best.cost });
    const stepEv = best.p > 0 ? best.cost / best.p : Infinity;
    const isLast = i === input.targets.length - 1;
    stepMeta.push({
      stepEv,
      openAfter: openP + openS,
      openP,
      openS,
      lockedP,
      lockedS,
      side: best.side,
      isLast,
    });
    steps.push({
      step: i + 1,
      action: `${best.name} for "${target}"`,
      cost_exalted: best.cost,
      hit_prob: Math.round(best.p * 10000) / 10000,
      notes: best.p > 0 ? `~${(1 / best.p).toFixed(1)} attempts on this step` : "Target not reachable at this ilvl",
    });
  }

  const allReachable = stepProbs.length > 0 && stepProbs.every((st) => st.p > 0);
  const rand = mulberry32(input.seed ?? 42);
  const runCosts: number[] = [];
  const maxAttemptsPerRun = 15_000;

  if (allReachable) {
    for (let s = 0; s < sims; s++) {
      let spent = 0;
      let done = false;
      let attempts = 0;
      while (!done && attempts < maxAttemptsPerRun) {
        attempts++;
        spent += prices.baseEx;
        let ok = true;
        for (const st of stepProbs) {
          spent += st.cost;
          if (rand() > st.p) {
            ok = false;
            break;
          }
        }
        if (ok) done = true;
      }
      if (done) runCosts.push(spent);
    }
  }

  runCosts.sort((a, b) => a - b);
  const expected = runCosts.length ? Math.round((runCosts.reduce((a, b) => a + b, 0) / runCosts.length) * 10) / 10 : 0;
  const p10 = quantile(runCosts, 0.1);
  const p50 = quantile(runCosts, 0.5);
  const p80 = quantile(runCosts, 0.8);
  const p95 = quantile(runCosts, 0.95);

  const bailout = buy !== null ? Math.round((runCosts.length ? Math.min(p80, buy * 0.85) : buy * 0.85) * 10) / 10 : p80;
  const verdict: CraftPlanResult["trade_vs_craft"] =
    !allReachable
      ? (buy !== null ? "BUY" : "UNPRICED")
      : buy === null
        ? "UNPRICED"
        : expected <= buy * 0.85
          ? "CRAFT"
          : expected >= buy * 1.15
            ? "BUY"
            : "BORDERLINE";

  const whittleTotal = Math.round(prices.whittlingEx + prices.chaosEx);
  const annulCost = Math.round(prices.annulEx);
  const baseCost = Math.round(prices.baseEx);
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const meta = stepMeta[i]!;
    const onHit = meta.isLast
      ? "Item complete — divine/quality & sell"
      : `Proceed to step ${i + 2} (${meta.lockedP}P/${meta.lockedS}S locked, ${meta.openP}P/${meta.openS}S open)`;
    const onMiss =
      step.hit_prob <= 0
        ? "Target unreachable at this ilvl — raise item level or switch base before spending currency."
        : meta.openAfter > 0
          ? `Check lowest-ilvl mod: Omen of Whittling + Chaos Orb (~${whittleTotal} ex) if junk is lowest, or Sinistral/Dextral Annul (~${annulCost} ex) if isolated on wrong side`
          : `Item full (6 mods): sell as near miss if salvageable, else restart on fresh base (~${baseCost} ex)`;
    const bailoutNote = !Number.isFinite(meta.stepEv)
      ? "Bail out — target cannot roll in this mod pool."
      : buy !== null && buy > 0
        ? meta.stepEv > buy * 0.85
          ? `Step EV (~${Math.round(meta.stepEv)} ex) exceeds 85% of buy price (${Math.round(buy)} ex) — buy finished item instead.`
          : `Step EV ~${Math.round(meta.stepEv)} ex vs ${Math.round(bailout)} ex bailout cap (85% of ${Math.round(buy)} ex buy) — stop if cumulative spend crosses ${Math.round(bailout)} ex.`
        : `Step EV ~${Math.round(meta.stepEv)} ex; stop and re-evaluate if spend exceeds p80 (${Math.round(p80)} ex).`;

    step.recovery = { onHit, onMiss, bailoutNote };
  }

  const fallbackProvisionalNotes: string[] = [];
  if (input.includeForgemarks || input.forgemarkConfig?.enabled) {
    const rawPreserveProb = input.forgemarkConfig?.preserveLockedProb ?? 1.0;
    const preserveProb = Math.max(0, Math.min(1, Number.isFinite(rawPreserveProb) ? rawPreserveProb : 1.0));
    fallbackProvisionalNotes.push(
      `Conquerors 1.0 Forgemark + Bloodvial lock probabilities (preserveLockedProb=${preserveProb.toFixed(2)}) are parameterized provisional estimates pending Dec 11 patch-day game-data confirmation.`,
    );
  }

  return {
    base: input.pool.itemClass,
    ilvl: input.ilvl,
    targets: input.targets,
    recommended_strategy: steps.map((s) => s.action).join(" -> "),
    steps,
    expected_cost_exalted: expected,
    p10_exalted: p10,
    p50_exalted: p50,
    p80_exalted: p80,
    p95_exalted: p95,
    buy_exalted: buy,
    bailout_exalted: bailout,
    trade_vs_craft: verdict,
    sims,
    provenance: "exile-mcp MDP + Monte Carlo solver (community-estimate weights)",
    prices_used: pricesUsed,
    solver: "heuristic",
    mechanics_used: [],
    provisional_notes: fallbackProvisionalNotes,
  };
}
