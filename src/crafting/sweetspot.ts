import type { ModPoolSpec, SweetspotPoint, SweetspotResult } from "../types.js";
import {
  RUNE_INFLUENCE_NAMES,
  activatePoolInfluences,
  getRuneForInfluence,
  inferRequiredRuneInfluencesForTargets,
  isRuneInfluence,
  type RuneInfluenceName,
} from "./craftingRunes.js";
import { computeCraftOdds } from "./odds.js";

export interface SweetspotResultWithProvenance extends Omit<SweetspotResult, "dilutionRatio"> {
  dilutionRatio: number | null;
  provenance: string;
  activeInfluences?: RuneInfluenceName[];
  requiredRunes?: Array<{ runeName: string; influence: RuneInfluenceName; socketBound: true; limit: 1 }>;
  notes?: string[];
}

/**
 * Sweeps item levels 1..84 to find the peak hit-rate ilvl before higher-level mods dilute the pool.
 */
export function computeIlvlSweetspot(input: {
  pool: ModPoolSpec;
  targets: string[];
  lever?: string;
  omen?: string | null;
  minIlvl?: number;
  maxIlvl?: number;
  activeInfluences?: readonly string[];
  active_influences?: readonly string[];
}): SweetspotResultWithProvenance {
  const minIlvl = Math.max(1, input.minIlvl ?? 1);
  const maxIlvl = Math.min(100, input.maxIlvl ?? 84);
  const lever = input.lever || "exalt";
  const curve: SweetspotPoint[] = [];

  const explicitInfluences = [...(input.activeInfluences ?? []), ...(input.active_influences ?? [])];
  const hasRuneTiers = input.pool.tiers.some((t) => isRuneInfluence(t.influence));
  const runeAnalysis = hasRuneTiers
    ? inferRequiredRuneInfluencesForTargets(input.pool, input.targets, maxIlvl)
    : null;

  const activeSet = new Set<RuneInfluenceName>();
  for (const raw of explicitInfluences) {
    const lc = raw.trim().toLowerCase();
    const canonical = RUNE_INFLUENCE_NAMES.find((n) => n.toLowerCase() === lc);
    if (canonical) activeSet.add(canonical);
  }
  if (runeAnalysis) {
    for (const inf of runeAnalysis.requiredInfluences) activeSet.add(inf);
  }
  const activeInfluences = RUNE_INFLUENCE_NAMES.filter((n) => activeSet.has(n));
  const requiredRunes = activeInfluences
    .map((inf) => getRuneForInfluence(inf))
    .filter((s): s is NonNullable<typeof s> => s !== null)
    .map((r) => ({
      runeName: r.runeName,
      influence: r.influence,
      socketBound: r.socketBound,
      limit: r.limit,
    }));

  const effectivePool: ModPoolSpec =
    activeInfluences.length > 0 ? activatePoolInfluences(input.pool, activeInfluences) : input.pool;

  const notes: string[] = [];
  if (requiredRunes.length > 0) {
    for (const r of requiredRunes) {
      notes.push(
        `Requires ${r.runeName} (Socket-bound, Limited to: 1 — unlocks ${r.influence} modifiers; consumes 1 augment socket).`,
      );
    }
  }
  if (runeAnalysis) {
    for (const c of runeAnalysis.conflicts) notes.push(c);
    for (const n of runeAnalysis.notes) {
      if (!notes.includes(n)) notes.push(n);
    }
  }

  for (let ilvl = minIlvl; ilvl <= maxIlvl; ilvl++) {
    let combinedProb = 1;
    let totalW = 0;
    let singleTargetW = 0;
    const existingGroups: string[] = [];
    let openP = effectivePool.maxPrefixes ?? 3;
    let openS = effectivePool.maxSuffixes ?? 3;
    for (let i = 0; i < input.targets.length; i++) {
      const target = input.targets[i]!;
      const r = computeCraftOdds({
        pool: effectivePool,
        ilvl,
        target,
        lever,
        omen: input.omen,
        existingGroups,
        openPrefixes: openP,
        openSuffixes: openS,
        activeInfluences,
        skipWarnings: true,
      });
      combinedProb *= r.hitProbability;
      if (i === 0) {
        totalW = r.totalPoolWeight;
        singleTargetW = r.targetWeight;
      }
      const first = r.matchedTiers[0];
      if (first) {
        existingGroups.push(first.group);
        if (first.side === "prefix") openP = Math.max(0, openP - 1);
        else openS = Math.max(0, openS - 1);
      }
    }
    const targetW =
      input.targets.length === 1
        ? singleTargetW
        : totalW > 0
          ? Math.round(combinedProb * totalW * 100) / 100
          : 0;
    curve.push({
      ilvl,
      hitProbability: combinedProb,
      expectedAttempts: combinedProb > 0 ? Math.round((1 / combinedProb) * 10) / 10 : null,
      targetWeight: targetW,
      totalPoolWeight: totalW,
    });
  }

  let best = curve[0] ?? { ilvl: minIlvl, hitProbability: 0, expectedAttempts: null, targetWeight: 0, totalPoolWeight: 0 };
  for (const pt of curve) {
    if (pt.hitProbability > best.hitProbability) best = pt;
  }

  const at82 = curve.find((c) => c.ilvl === 82) ?? null;
  const hasAnyHit = best.hitProbability > 0;
  const dilutionRatio =
    hasAnyHit && at82 != null && at82.hitProbability > 0
      ? Math.round((best.hitProbability / at82.hitProbability) * 100) / 100
      : null;

  return {
    base: input.pool.itemClass,
    targets: input.targets,
    lever,
    bestIlvl: hasAnyHit ? best.ilvl : null,
    bestHitProbability: best.hitProbability,
    ilvl82HitProbability: at82?.hitProbability ?? 0,
    dilutionRatio,
    curve,
    ...(activeInfluences.length > 0 ? { activeInfluences } : {}),
    ...(requiredRunes.length > 0 ? { requiredRunes } : {}),
    ...(notes.length > 0 ? { notes } : {}),
    provenance: hasAnyHit
      ? activeInfluences.length > 0
        ? `exile-mcp ilvl sweetspot sweep (Base + ${activeInfluences.join(" + ")}, community-estimate mod weights)`
        : "exile-mcp ilvl sweetspot sweep (community-estimate mod weights)"
      : "exile-mcp ilvl sweetspot sweep — NO matching tiers for all targets at any ilvl in this range (check base defence class e.g. Helmets (DEX) / (INT) / (STR), or exact mod wording)",
  };
}
