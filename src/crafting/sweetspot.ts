import type { ModPoolSpec, SweetspotPoint, SweetspotResult } from "../types.js";
import { computeCraftOdds } from "./odds.js";

export interface SweetspotResultWithProvenance extends SweetspotResult {
  provenance: string;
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
}): SweetspotResultWithProvenance {
  const minIlvl = Math.max(1, input.minIlvl ?? 1);
  const maxIlvl = Math.min(100, input.maxIlvl ?? 84);
  const lever = input.lever || "exalt";
  const curve: SweetspotPoint[] = [];

  for (let ilvl = minIlvl; ilvl <= maxIlvl; ilvl++) {
    let combinedProb = 1;
    let totalW = 0;
    let targetW = 0;
    const existingGroups: string[] = [];
    let openP = input.pool.maxPrefixes ?? 3;
    let openS = input.pool.maxSuffixes ?? 3;
    for (const target of input.targets) {
      const r = computeCraftOdds({
        pool: input.pool,
        ilvl,
        target,
        lever,
        omen: input.omen,
        existingGroups,
        openPrefixes: openP,
        openSuffixes: openS,
      });
      combinedProb *= r.hitProbability;
      if (totalW === 0) totalW = r.totalPoolWeight;
      targetW += r.targetWeight;
      const first = r.matchedTiers[0];
      if (first) {
        existingGroups.push(first.group);
        if (first.side === "prefix") openP = Math.max(0, openP - 1);
        else openS = Math.max(0, openS - 1);
      }
    }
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

  const at82 = curve.find((c) => c.ilvl === 82) ?? curve.at(-1)!;
  const dilutionRatio = at82.hitProbability > 0 ? Math.round((best.hitProbability / at82.hitProbability) * 100) / 100 : 1;

  const hasAnyHit = best.hitProbability > 0;
  return {
    base: input.pool.itemClass,
    targets: input.targets,
    lever,
    bestIlvl: hasAnyHit ? best.ilvl : null,
    bestHitProbability: best.hitProbability,
    ilvl82HitProbability: at82.hitProbability,
    dilutionRatio: hasAnyHit ? dilutionRatio : null as unknown as number,
    curve,
    provenance: hasAnyHit
      ? "exile-mcp ilvl sweetspot sweep (community-estimate mod weights)"
      : "exile-mcp ilvl sweetspot sweep — NO matching tiers for all targets at any ilvl in this range (check base defence class e.g. Helmets (DEX) / (INT) / (STR), or exact mod wording)",
  };
}
