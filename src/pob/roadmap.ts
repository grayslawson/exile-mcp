export interface BuildBaseline {
  fireRes: number;
  coldRes: number;
  lightningRes: number;
  chaosRes: number;
  dps: number;
  ehp: number;
  spirit?: number;
  str?: number;
  dex?: number;
  int?: number;
}

export interface SlotCandidate {
  id: string;
  slot: string;
  label: string;
  source: "trade" | "craft" | "rune" | "passive";
  costDiv: number;
  deltaDpsPct: number;
  deltaEhpPct: number;
  deltaFireRes?: number;
  deltaColdRes?: number;
  deltaLightningRes?: number;
  deltaChaosRes?: number;
  deltaSpirit?: number;
  notes?: string;
  tradeUrl?: string;
  craftHref?: string;
}

export interface JointUpgradeBundle {
  candidates: SlotCandidate[];
  totalCostDiv: number;
  totalDpsGainPct: number;
  totalEhpGainPct: number;
  gainPerDiv: number;
  resultingRes: {
    fire: number;
    cold: number;
    lightning: number;
    chaos: number;
  };
  capsFixed: boolean;
  paretoOptimal: boolean;
}

export type BudgetTierId = "quick" | "early" | "pinnacle" | "endgame";

export interface BudgetTierPlan {
  id: BudgetTierId;
  label: string;
  maxBudgetDiv: number;
  bestBundle: JointUpgradeBundle | null;
  paretoFrontier: JointUpgradeBundle[];
}

export interface SolveJointOptions {
  maxBudgetDiv: number;
  beamWidth?: number;
  eleCap?: number;
  ehpWeight?: number;
}

export const DEFAULT_BUDGET_TIERS: ReadonlyArray<{
  id: BudgetTierId;
  label: string;
  maxBudgetDiv: number;
}> = [
  { id: "quick", label: "0.5 div Quick Wins", maxBudgetDiv: 0.5 },
  { id: "early", label: "2 div Early Maps", maxBudgetDiv: 2 },
  { id: "pinnacle", label: "10 div Pinnacle Push", maxBudgetDiv: 10 },
  { id: "endgame", label: "50+ div Endgame", maxBudgetDiv: 200 },
];

const PRICE_FLOOR_DIV = 0.05;
const COST_EPS = 1e-9;

interface BeamState {
  chosen: SlotCandidate[];
  totalCostDiv: number;
  totalDpsGainPct: number;
  totalEhpGainPct: number;
  fire: number;
  cold: number;
  lightning: number;
  chaos: number;
}

const round = (x: number, decimals = 2): number => {
  const f = 10 ** decimals;
  return Math.round(x * f) / f;
};

function eleDeficit(res: { fire: number; cold: number; lightning: number }, eleCap: number): number {
  return (
    Math.max(0, eleCap - res.fire) +
    Math.max(0, eleCap - res.cold) +
    Math.max(0, eleCap - res.lightning)
  );
}

function combinedScore(dpsPct: number, ehpPct: number, ehpWeight: number): number {
  return dpsPct + ehpWeight * ehpPct;
}

function isWorthConsidering(c: SlotCandidate): boolean {
  return (
    c.deltaDpsPct > 0 ||
    c.deltaEhpPct > 0 ||
    (c.deltaFireRes ?? 0) > 0 ||
    (c.deltaColdRes ?? 0) > 0 ||
    (c.deltaLightningRes ?? 0) > 0 ||
    (c.deltaChaosRes ?? 0) > 0 ||
    (c.deltaSpirit ?? 0) > 0
  );
}

function toBundle(
  state: BeamState,
  eleCap: number,
  ehpWeight: number,
): JointUpgradeBundle {
  const totalCostDiv = round(state.totalCostDiv, 3);
  const totalDpsGainPct = round(state.totalDpsGainPct, 2);
  const totalEhpGainPct = round(state.totalEhpGainPct, 2);
  const resultingRes = {
    fire: round(state.fire, 1),
    cold: round(state.cold, 1),
    lightning: round(state.lightning, 1),
    chaos: round(state.chaos, 1),
  };
  const capsFixed =
    resultingRes.fire >= eleCap &&
    resultingRes.cold >= eleCap &&
    resultingRes.lightning >= eleCap;
  const score = combinedScore(totalDpsGainPct, totalEhpGainPct, ehpWeight);
  const gainPerDiv = round(score / Math.max(totalCostDiv, PRICE_FLOOR_DIV), 2);

  return {
    candidates: state.chosen,
    totalCostDiv,
    totalDpsGainPct,
    totalEhpGainPct,
    gainPerDiv,
    resultingRes,
    capsFixed,
    paretoOptimal: false,
  };
}

function selectBeam(
  states: BeamState[],
  beamWidth: number,
  eleCap: number,
  ehpWeight: number,
  remMaxFire: number,
  remMaxCold: number,
  remMaxLightning: number,
): BeamState[] {
  if (states.length <= beamWidth) return states;

  const scored = states.map((s) => {
    const unrecoverable =
      Math.max(0, eleCap - (s.fire + remMaxFire)) +
      Math.max(0, eleCap - (s.cold + remMaxCold)) +
      Math.max(0, eleCap - (s.lightning + remMaxLightning));
    const currentDeficit = eleDeficit(s, eleCap);
    const gain = combinedScore(s.totalDpsGainPct, s.totalEhpGainPct, ehpWeight);
    return {
      s,
      feasibleScore: gain - unrecoverable * 100 - currentDeficit * 0.25,
      dpsScore: s.totalDpsGainPct - unrecoverable * 100,
      ehpScore: s.totalEhpGainPct - unrecoverable * 100,
      valueScore: (gain - unrecoverable * 50) / Math.max(s.totalCostDiv, PRICE_FLOOR_DIV),
    };
  });

  const selected = new Set<BeamState>();
  const addTop = (
    sorted: typeof scored,
    quota: number,
  ) => {
    let added = 0;
    for (const entry of sorted) {
      if (selected.size >= beamWidth || added >= quota) break;
      if (selected.has(entry.s)) continue;
      selected.add(entry.s);
      added++;
    }
  };

  const byFeasible = [...scored].sort((a, b) => b.feasibleScore - a.feasibleScore || a.s.totalCostDiv - b.s.totalCostDiv);
  const byDps = [...scored].sort((a, b) => b.dpsScore - a.dpsScore || a.s.totalCostDiv - b.s.totalCostDiv);
  const byEhp = [...scored].sort((a, b) => b.ehpScore - a.ehpScore || a.s.totalCostDiv - b.s.totalCostDiv);
  const byValue = [...scored].sort((a, b) => b.valueScore - a.valueScore || b.feasibleScore - a.feasibleScore);

  addTop(byFeasible, Math.ceil(beamWidth * 0.45));
  addTop(byDps, Math.ceil(beamWidth * 0.2));
  addTop(byEhp, Math.ceil(beamWidth * 0.2));
  addTop(byValue, beamWidth);
  addTop(byFeasible, beamWidth);

  return [...selected];
}

function bundleKey(b: JointUpgradeBundle): string {
  return `${b.capsFixed ? 1 : 0}|${b.totalDpsGainPct}|${b.totalEhpGainPct}|${b.totalCostDiv}`;
}

function dominates(b: JointUpgradeBundle, a: JointUpgradeBundle): boolean {
  if (!b.capsFixed && a.capsFixed) return false;
  const betterCap = b.capsFixed && !a.capsFixed;
  const geDps = b.totalDpsGainPct >= a.totalDpsGainPct;
  const geEhp = b.totalEhpGainPct >= a.totalEhpGainPct;
  const leCost = b.totalCostDiv <= a.totalCostDiv;
  if (!geDps || !geEhp || !leCost) return false;

  return (
    betterCap ||
    b.totalDpsGainPct > a.totalDpsGainPct ||
    b.totalEhpGainPct > a.totalEhpGainPct ||
    b.totalCostDiv < a.totalCostDiv
  );
}

/**
 * Prunes strictly dominated bundles while respecting resistance cap compliance:
 * an uncapped bundle cannot dominate a cap-compliant bundle.
 */
export function computeParetoFrontier(
  bundles: readonly JointUpgradeBundle[],
  eleCap = 75,
): JointUpgradeBundle[] {
  const deduped = new Map<string, JointUpgradeBundle>();
  for (const b of bundles) {
    const key = bundleKey(b);
    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, b);
      continue;
    }
    const bDef = eleDeficit(b.resultingRes, eleCap);
    const eDef = eleDeficit(existing.resultingRes, eleCap);
    if (bDef < eDef || (bDef === eDef && b.candidates.length < existing.candidates.length)) {
      deduped.set(key, b);
    }
  }

  const unique = [...deduped.values()];
  const frontier: JointUpgradeBundle[] = [];
  for (const a of unique) {
    const dominated = unique.some((b) => b !== a && dominates(b, a));
    if (!dominated) {
      frontier.push({ ...a, paretoOptimal: true });
    }
  }

  return frontier.sort((a, b) => {
    if (a.capsFixed !== b.capsFixed) return a.capsFixed ? -1 : 1;
    return b.gainPerDiv - a.gainPerDiv || b.totalDpsGainPct - a.totalDpsGainPct || a.totalCostDiv - b.totalCostDiv;
  });
}

function compareBundles(
  a: JointUpgradeBundle,
  b: JointUpgradeBundle,
  eleCap: number,
  ehpWeight: number,
): number {
  if (a.capsFixed !== b.capsFixed) return a.capsFixed ? -1 : 1;
  const defA = eleDeficit(a.resultingRes, eleCap);
  const defB = eleDeficit(b.resultingRes, eleCap);
  if (defA !== defB) return defA - defB;

  const scoreA = combinedScore(a.totalDpsGainPct, a.totalEhpGainPct, ehpWeight);
  const scoreB = combinedScore(b.totalDpsGainPct, b.totalEhpGainPct, ehpWeight);
  if (Math.abs(scoreB - scoreA) > 0.05) return scoreB - scoreA;

  if (b.gainPerDiv !== a.gainPerDiv) return b.gainPerDiv - a.gainPerDiv;
  return a.totalCostDiv - b.totalCostDiv;
}

/**
 * Phase 1: Beam-search joint multi-slot constraint solver.
 * Groups candidates by slot (with a 0-cost keep-current option per slot), explores cross-slot combinations
 * up to `maxBudgetDiv`, and jointly tracks elemental/chaos resistances so DPS pieces that drop resists
 * can be paired with resist-fixing pieces or runes to satisfy `>= eleCap`.
 */
export function solveJointUpgrades(
  baseline: BuildBaseline,
  candidates: readonly SlotCandidate[],
  opts: SolveJointOptions,
): JointUpgradeBundle[] {
  const maxBudgetDiv = Math.max(0, opts.maxBudgetDiv);
  const beamWidth = Math.max(1, opts.beamWidth ?? 40);
  const eleCap = opts.eleCap ?? 75;
  const ehpWeight = opts.ehpWeight ?? 0.5;

  const bySlot = new Map<string, SlotCandidate[]>();
  for (const c of candidates) {
    if (!Number.isFinite(c.costDiv) || c.costDiv < 0 || c.costDiv > maxBudgetDiv + COST_EPS) continue;
    if (!isWorthConsidering(c)) continue;
    const list = bySlot.get(c.slot) ?? [];
    list.push(c);
    bySlot.set(c.slot, list);
  }

  const slotNames = [...bySlot.keys()].sort();
  if (slotNames.length === 0) return [];

  const slots = slotNames.map((slot) => bySlot.get(slot)!);
  const n = slots.length;
  const remMaxFire = new Array<number>(n).fill(0);
  const remMaxCold = new Array<number>(n).fill(0);
  const remMaxLightning = new Array<number>(n).fill(0);

  for (let i = n - 2; i >= 0; i--) {
    const next = slots[i + 1]!;
    remMaxFire[i] = remMaxFire[i + 1]! + Math.max(0, ...next.map((c) => c.deltaFireRes ?? 0));
    remMaxCold[i] = remMaxCold[i + 1]! + Math.max(0, ...next.map((c) => c.deltaColdRes ?? 0));
    remMaxLightning[i] = remMaxLightning[i + 1]! + Math.max(0, ...next.map((c) => c.deltaLightningRes ?? 0));
  }

  let beam: BeamState[] = [
    {
      chosen: [],
      totalCostDiv: 0,
      totalDpsGainPct: 0,
      totalEhpGainPct: 0,
      fire: baseline.fireRes,
      cold: baseline.coldRes,
      lightning: baseline.lightningRes,
      chaos: baseline.chaosRes,
    },
  ];

  for (let i = 0; i < n; i++) {
    const options = slots[i]!;
    const nextBeam: BeamState[] = [];
    for (const state of beam) {
      nextBeam.push(state);
      for (const c of options) {
        const nextCost = state.totalCostDiv + c.costDiv;
        if (nextCost > maxBudgetDiv + COST_EPS) continue;
        nextBeam.push({
          chosen: [...state.chosen, c],
          totalCostDiv: nextCost,
          totalDpsGainPct: state.totalDpsGainPct + c.deltaDpsPct,
          totalEhpGainPct: state.totalEhpGainPct + c.deltaEhpPct,
          fire: state.fire + (c.deltaFireRes ?? 0),
          cold: state.cold + (c.deltaColdRes ?? 0),
          lightning: state.lightning + (c.deltaLightningRes ?? 0),
          chaos: state.chaos + (c.deltaChaosRes ?? 0),
        });
      }
    }

    beam = selectBeam(
      nextBeam,
      beamWidth,
      eleCap,
      ehpWeight,
      remMaxFire[i]!,
      remMaxCold[i]!,
      remMaxLightning[i]!,
    );
  }

  const bundles = beam
    .filter((s) => s.chosen.length > 0)
    .map((s) => toBundle(s, eleCap, ehpWeight));

  const frontier = computeParetoFrontier(bundles, eleCap);
  const frontierKeys = new Set(frontier.map(bundleKey));

  return bundles
    .map((b) => ({ ...b, paretoOptimal: frontierKeys.has(bundleKey(b)) }))
    .sort((a, b) => compareBundles(a, b, eleCap, ehpWeight));
}

/**
 * Emits 4 concrete budget-tiered roadmaps (`quick`, `early`, `pinnacle`, `endgame`),
 * each containing the optimal joint bundle and its non-dominated Pareto frontier.
 */
export function planBudgetTiers(
  baseline: BuildBaseline,
  candidates: readonly SlotCandidate[],
  opts: { beamWidth?: number; eleCap?: number; ehpWeight?: number } = {},
): BudgetTierPlan[] {
  const eleCap = opts.eleCap ?? 75;
  const ehpWeight = opts.ehpWeight ?? 0.5;

  return DEFAULT_BUDGET_TIERS.map((tier) => {
    const solved = solveJointUpgrades(baseline, candidates, {
      maxBudgetDiv: tier.maxBudgetDiv,
      beamWidth: opts.beamWidth,
      eleCap,
      ehpWeight,
    });
    const fullFrontier = computeParetoFrontier(solved, eleCap);
    const cappedFrontier = fullFrontier.filter((b) => b.capsFixed);
    const paretoFrontier = cappedFrontier.length > 0 ? cappedFrontier : fullFrontier;

    const bestBundle = solved[0] ?? null;
    return {
      id: tier.id,
      label: tier.label,
      maxBudgetDiv: tier.maxBudgetDiv,
      bestBundle,
      paretoFrontier,
    };
  });
}
