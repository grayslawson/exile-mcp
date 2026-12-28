import { pickPositiveStat, pickStat, type ParsedPobBuild } from "../pob/parser.js";
import { computeObjectiveScore, type UpgradeObjectiveWeights } from "../pob/roadmap.js";

export type JointCartGoal = "balanced" | "dps" | "ehp" | "mf_rarity";

export interface CartCandidate {
  id: string;
  label: string;
  slot: string;
  priceDiv: number | null;
  deltaDpsPct?: number;
  deltaEhpPct?: number;
  deltaFireRes?: number;
  deltaColdRes?: number;
  deltaLightningRes?: number;
  deltaChaosRes?: number;
  deltaStr?: number;
  deltaDex?: number;
  deltaInt?: number;
  deltaSpirit?: number;
  deltaRarity?: number;
  deltaMoveSpeed?: number;
  reqStr?: number;
  reqDex?: number;
  reqInt?: number;
  url?: string;
  rawText?: string;
}

export interface JointCartEquipStep {
  step: number;
  slot: string;
  label: string;
  id: string;
}

export interface JointCartNetDeltas {
  dpsPct: number;
  ehpPct: number;
  fireRes: number;
  coldRes: number;
  lightningRes: number;
  chaosRes: number;
  str: number;
  dex: number;
  int: number;
  spirit: number;
  rarity: number;
  moveSpeed: number;
}

export interface EvaluatedJointCart {
  items: CartCandidate[];
  totalDiv: number;
  feasible: boolean;
  violations: string[];
  warnings?: string[];
  score: number;
  netDeltas: JointCartNetDeltas;
  equipOrder: JointCartEquipStep[];
  needs_temp_attribute_bridge: boolean;
}

export interface EvaluateJointCartInput {
  build: ParsedPobBuild;
  candidatesBySlot: Record<string, CartCandidate[]>;
  budgetDiv: number;
  exPerDiv?: number;
  goal?: JointCartGoal;
  maxCarts?: number;
  /** When true, includes candidates with priceDiv === null (treated as 0 div cost). Default false. */
  includeUnpriced?: boolean;
}

export type JointCartStatus =
  | "feasible"
  | "infeasible"
  | "not_found"
  | "no_distinct_cart"
  | "unmeasured"
  | "empty";

export interface EvaluateJointCartResult {
  carts: EvaluatedJointCart[];
  warnings: string[];
  status?: JointCartStatus;
}

const CART_GOAL_WEIGHTS: Readonly<Record<JointCartGoal, Required<UpgradeObjectiveWeights>>> = {
  balanced: { dps: 1.0, ehp: 0.7, rarity: 0.15, move_speed: 0.25, chaos_res: 0.2 },
  dps: { dps: 1.5, ehp: 0.25, rarity: 0.05, move_speed: 0.15, chaos_res: 0.1 },
  ehp: { dps: 0.3, ehp: 1.5, rarity: 0.05, move_speed: 0.1, chaos_res: 0.45 },
  mf_rarity: { dps: 0.6, ehp: 0.5, rarity: 1.5, move_speed: 0.5, chaos_res: 0.15 },
};

const ELE_CAP = 75;
const COST_EPS = 1e-9;

interface BuildBaselineCaps {
  level: number;
  es: number;
  fireRes: number;
  coldRes: number;
  lightningRes: number;
  chaosRes: number;
  isCi: boolean;
  str: number;
  dex: number;
  int: number;
  reqStr: number;
  reqDex: number;
  reqInt: number;
  spiritTotal: number;
  spiritUnreserved: number | null;
}

interface NormalizedCandidate {
  raw: CartCandidate;
  priceDiv: number;
  unpriced: boolean;
  deltaDpsPct: number;
  deltaEhpPct: number;
  deltaFireRes: number;
  deltaColdRes: number;
  deltaLightningRes: number;
  deltaChaosRes: number;
  deltaStr: number;
  deltaDex: number;
  deltaInt: number;
  deltaSpirit: number;
  deltaRarity: number;
  deltaMoveSpeed: number;
  reqStr: number;
  reqDex: number;
  reqInt: number;
}

interface BeamState {
  chosen: NormalizedCandidate[];
  totalDiv: number;
  deltas: JointCartNetDeltas;
  reqStr: number;
  reqDex: number;
  reqInt: number;
}

function round(n: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(n * factor) / factor;
}

function resolveOvercap(stats: Record<string, number>, baseVal: number, overKey: string, totalKey: string): number {
  if (typeof stats[overKey] === "number" && Number.isFinite(stats[overKey])) {
    return Math.max(0, stats[overKey]!);
  }
  if (typeof stats[totalKey] === "number" && Number.isFinite(stats[totalKey])) {
    return Math.max(0, stats[totalKey]! - baseVal);
  }
  return 0;
}

function extractBuildBaselineCaps(build: ParsedPobBuild): BuildBaselineCaps {
  const s = build.stats ?? {};
  const fireBase = pickStat(s, "FireResist");
  const coldBase = pickStat(s, "ColdResist");
  const lightBase = pickStat(s, "LightningResist");
  const fireRes = fireBase + resolveOvercap(s, fireBase, "FireResistOverCap", "FireResistTotal");
  const coldRes = coldBase + resolveOvercap(s, coldBase, "ColdResistOverCap", "ColdResistTotal");
  const lightningRes = lightBase + resolveOvercap(s, lightBase, "LightningResistOverCap", "LightningResistTotal");
  const chaosRes = pickStat(s, "ChaosResist");
  const life = pickPositiveStat(s, "Life");
  const es = pickPositiveStat(s, "EnergyShield", "Spec:EnergyShield");
  const isCi = (life === 1 && es >= 500) || chaosRes >= 100;

  const spiritTotal = pickPositiveStat(s, "Spirit", "MaximumSpirit");
  const spiritUnreserved =
    typeof s.SpiritUnreserved === "number" && Number.isFinite(s.SpiritUnreserved) ? s.SpiritUnreserved : null;

  return {
    level: build.level ?? 1,
    es,
    fireRes,
    coldRes,
    lightningRes,
    chaosRes,
    isCi,
    str: pickStat(s, "Str"),
    dex: pickStat(s, "Dex"),
    int: pickStat(s, "Int"),
    reqStr: pickStat(s, "ReqStr"),
    reqDex: pickStat(s, "ReqDex"),
    reqInt: pickStat(s, "ReqInt"),
    spiritTotal,
    spiritUnreserved,
  };
}

function parseRawRequirements(rawText?: string): { reqStr: number; reqDex: number; reqInt: number } {
  if (!rawText) return { reqStr: 0, reqDex: 0, reqInt: 0 };
  let reqStr = 0;
  let reqDex = 0;
  let reqInt = 0;
  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (/^Requires:/i.test(line) || /^Requirements:/i.test(line) || /^(?:Str|Dex|Int|Strength|Dexterity|Intelligence):/i.test(line)) {
      const strM = line.match(/\b(\d+)\s+Str(?:ength)?\b/i) ?? line.match(/^(?:Str|Strength):\s*(\d+)/i);
      const dexM = line.match(/\b(\d+)\s+Dex(?:terity)?\b/i) ?? line.match(/^(?:Dex|Dexterity):\s*(\d+)/i);
      const intM = line.match(/\b(\d+)\s+Int(?:elligence)?\b/i) ?? line.match(/^(?:Int|Intelligence):\s*(\d+)/i);
      if (strM) reqStr = Math.max(reqStr, Number(strM[1]) || 0);
      if (dexM) reqDex = Math.max(reqDex, Number(dexM[1]) || 0);
      if (intM) reqInt = Math.max(reqInt, Number(intM[1]) || 0);
    }
  }
  return { reqStr, reqDex, reqInt };
}

function normalizeCandidate(c: CartCandidate, slotName: string): NormalizedCandidate {
  const parsedReqs = parseRawRequirements(c.rawText);
  return {
    raw: { ...c, slot: c.slot || slotName },
    priceDiv: c.priceDiv === null ? 0 : c.priceDiv,
    unpriced: c.priceDiv === null,
    deltaDpsPct: c.deltaDpsPct ?? 0,
    deltaEhpPct: c.deltaEhpPct ?? 0,
    deltaFireRes: c.deltaFireRes ?? 0,
    deltaColdRes: c.deltaColdRes ?? 0,
    deltaLightningRes: c.deltaLightningRes ?? 0,
    deltaChaosRes: c.deltaChaosRes ?? 0,
    deltaStr: c.deltaStr ?? 0,
    deltaDex: c.deltaDex ?? 0,
    deltaInt: c.deltaInt ?? 0,
    deltaSpirit: c.deltaSpirit ?? 0,
    deltaRarity: c.deltaRarity ?? 0,
    deltaMoveSpeed: c.deltaMoveSpeed ?? 0,
    reqStr: c.reqStr ?? parsedReqs.reqStr,
    reqDex: c.reqDex ?? parsedReqs.reqDex,
    reqInt: c.reqInt ?? parsedReqs.reqInt,
  };
}

function computeRemainingDeficit(
  state: BeamState,
  base: BuildBaselineCaps,
  remFire: number,
  remCold: number,
  remLight: number,
  remChaos: number,
  remStr: number,
  remDex: number,
  remInt: number,
  remSpirit: number,
): number {
  let deficit = 0;
  deficit += Math.max(0, ELE_CAP - (base.fireRes + state.deltas.fireRes + remFire));
  deficit += Math.max(0, ELE_CAP - (base.coldRes + state.deltas.coldRes + remCold));
  deficit += Math.max(0, ELE_CAP - (base.lightningRes + state.deltas.lightningRes + remLight));
  if (!base.isCi) {
    deficit += Math.max(0, 0 - (base.chaosRes + state.deltas.chaosRes + remChaos));
  }
  const reqStr = Math.max(base.reqStr, state.reqStr);
  const reqDex = Math.max(base.reqDex, state.reqDex);
  const reqInt = Math.max(base.reqInt, state.reqInt);
  deficit += Math.max(0, reqStr - (base.str + state.deltas.str + remStr));
  deficit += Math.max(0, reqDex - (base.dex + state.deltas.dex + remDex));
  deficit += Math.max(0, reqInt - (base.int + state.deltas.int + remInt));
  if (base.spiritUnreserved !== null) {
    deficit += Math.max(0, 0 - (base.spiritUnreserved + state.deltas.spirit + remSpirit));
  } else {
    deficit += Math.max(0, 0 - (base.spiritTotal + state.deltas.spirit + remSpirit));
  }
  return deficit;
}

function scoreDeltas(
  deltas: JointCartNetDeltas,
  base: BuildBaselineCaps,
  weights: Required<UpgradeObjectiveWeights>,
): number {
  const chaosDelta = base.isCi
    ? 0
    : Math.min(75, base.chaosRes + deltas.chaosRes) - Math.min(75, base.chaosRes);
  const baseObj = computeObjectiveScore(
    {
      dpsPct: deltas.dpsPct,
      ehpPct: deltas.ehpPct,
      rarityPct: deltas.rarity,
      moveSpeedPct: deltas.moveSpeed,
      chaosResPct: chaosDelta,
    },
    weights,
  );
  // Modest bonus for positive Spirit headroom gains
  const spiritBonus = Math.max(0, deltas.spirit) * 0.05;
  return round(baseObj + spiritBonus, 2);
}

function pruneBeam(
  states: BeamState[],
  beamWidth: number,
  base: BuildBaselineCaps,
  weights: Required<UpgradeObjectiveWeights>,
  remFire: number,
  remCold: number,
  remLight: number,
  remChaos: number,
  remStr: number,
  remDex: number,
  remInt: number,
  remSpirit: number,
): BeamState[] {
  if (states.length <= beamWidth) return states;

  const scored = states.map((s) => {
    const unrecoverable = computeRemainingDeficit(
      s,
      base,
      remFire,
      remCold,
      remLight,
      remChaos,
      remStr,
      remDex,
      remInt,
      remSpirit,
    );
    const currentDeficit = computeRemainingDeficit(s, base, 0, 0, 0, 0, 0, 0, 0, 0);
    const rawScore = scoreDeltas(s.deltas, base, weights);
    return {
      s,
      rawScore,
      unrecoverable,
      currentDeficit,
      feasibleScore: rawScore - unrecoverable * 1000 - currentDeficit * 2,
      valueScore: (rawScore - unrecoverable * 500) / Math.max(0.05, s.totalDiv),
    };
  });

  const selected = new Set<BeamState>();
  const addTop = (arr: typeof scored, quota: number) => {
    let added = 0;
    for (const entry of arr) {
      if (selected.size >= beamWidth || added >= quota) break;
      if (selected.has(entry.s)) continue;
      selected.add(entry.s);
      added++;
    }
  };

  addTop(
    [...scored].sort((a, b) => b.feasibleScore - a.feasibleScore || a.s.totalDiv - b.s.totalDiv),
    Math.ceil(beamWidth * 0.45),
  );
  addTop(
    [...scored].sort(
      (a, b) =>
        a.unrecoverable - b.unrecoverable ||
        a.currentDeficit - b.currentDeficit ||
        b.rawScore - a.rawScore,
    ),
    Math.ceil(beamWidth * 0.25),
  );
  addTop(
    [...scored].sort((a, b) => b.rawScore - a.rawScore || a.s.totalDiv - b.s.totalDiv),
    Math.ceil(beamWidth * 0.15),
  );
  addTop(
    [...scored].sort((a, b) => b.valueScore - a.valueScore || b.feasibleScore - a.feasibleScore),
    beamWidth,
  );
  return [...selected];
}

function solveEquipOrder(
  items: readonly NormalizedCandidate[],
  base: BuildBaselineCaps,
  finalAttrsOk: boolean,
): { equipOrder: JointCartEquipStep[]; needsBridge: boolean } {
  const k = items.length;
  if (k === 0) return { equipOrder: [], needsBridge: false };

  // Sort candidates so attribute providers come first and high-requirement items come later.
  const ordered = [...items].sort((a, b) => {
    const aGain = a.deltaStr + a.deltaDex + a.deltaInt;
    const bGain = b.deltaStr + b.deltaDex + b.deltaInt;
    if (bGain !== aGain) return bGain - aGain;
    const aReq = a.reqStr + a.reqDex + a.reqInt;
    const bReq = b.reqStr + b.reqDex + b.reqInt;
    return aReq - bReq;
  });

  const canEquipSafely = (
    c: NormalizedCandidate,
    curStr: number,
    curDex: number,
    curInt: number,
    activeReqStr: number,
    activeReqDex: number,
    activeReqInt: number,
  ): boolean => {
    if (curStr < c.reqStr || curDex < c.reqDex || curInt < c.reqInt) return false;
    const nextStr = curStr + c.deltaStr;
    const nextDex = curDex + c.deltaDex;
    const nextInt = curInt + c.deltaInt;
    const nextReqStr = Math.max(activeReqStr, c.reqStr);
    const nextReqDex = Math.max(activeReqDex, c.reqDex);
    const nextReqInt = Math.max(activeReqInt, c.reqInt);
    return nextStr >= nextReqStr && nextDex >= nextReqDex && nextInt >= nextReqInt;
  };

  // Exact bitmask topological search when k <= 12 (guarantees zero false bridge flags)
  if (k <= 12) {
    const fullMask = (1 << k) - 1;
    const failedMasks = new Set<number>();
    const path: NormalizedCandidate[] = [];

    const dfs = (
      mask: number,
      curStr: number,
      curDex: number,
      curInt: number,
      activeReqStr: number,
      activeReqDex: number,
      activeReqInt: number,
    ): boolean => {
      if (mask === fullMask) return true;
      if (failedMasks.has(mask)) return false;

      for (let i = 0; i < k; i++) {
        if (mask & (1 << i)) continue;
        const c = ordered[i]!;
        if (!canEquipSafely(c, curStr, curDex, curInt, activeReqStr, activeReqDex, activeReqInt)) {
          continue;
        }
        path.push(c);
        if (
          dfs(
            mask | (1 << i),
            curStr + c.deltaStr,
            curDex + c.deltaDex,
            curInt + c.deltaInt,
            Math.max(activeReqStr, c.reqStr),
            Math.max(activeReqDex, c.reqDex),
            Math.max(activeReqInt, c.reqInt),
          )
        ) {
          return true;
        }
        path.pop();
      }
      failedMasks.add(mask);
      return false;
    };

    if (dfs(0, base.str, base.dex, base.int, base.reqStr, base.reqDex, base.reqInt)) {
      return {
        equipOrder: path.map((c, idx) => ({
          step: idx + 1,
          slot: c.raw.slot,
          label: c.raw.label,
          id: c.raw.id,
        })),
        needsBridge: false,
      };
    }
  }

  // Greedy fallback order (records whether an intermediate bridge was required)
  const remaining = [...ordered];
  const greedyOrder: NormalizedCandidate[] = [];
  let curStr = base.str;
  let curDex = base.dex;
  let curInt = base.int;
  let activeReqStr = base.reqStr;
  let activeReqDex = base.reqDex;
  let activeReqInt = base.reqInt;
  let bridgeNeeded = false;

  while (remaining.length > 0) {
    let pickIdx = remaining.findIndex((c) =>
      canEquipSafely(c, curStr, curDex, curInt, activeReqStr, activeReqDex, activeReqInt),
    );
    if (pickIdx === -1) {
      bridgeNeeded = true;
      // Pick the item with smallest intermediate attribute deficit (breaking ties by highest attribute gain)
      let bestScore = Infinity;
      pickIdx = 0;
      for (let i = 0; i < remaining.length; i++) {
        const c = remaining[i]!;
        const preDef =
          Math.max(0, c.reqStr - curStr) +
          Math.max(0, c.reqDex - curDex) +
          Math.max(0, c.reqInt - curInt);
        const postDef =
          Math.max(0, Math.max(activeReqStr, c.reqStr) - (curStr + c.deltaStr)) +
          Math.max(0, Math.max(activeReqDex, c.reqDex) - (curDex + c.deltaDex)) +
          Math.max(0, Math.max(activeReqInt, c.reqInt) - (curInt + c.deltaInt));
        const penalty = (preDef + postDef) * 10 - (c.deltaStr + c.deltaDex + c.deltaInt);
        if (penalty < bestScore) {
          bestScore = penalty;
          pickIdx = i;
        }
      }
    }
    const [chosen] = remaining.splice(pickIdx, 1);
    greedyOrder.push(chosen!);
    curStr += chosen!.deltaStr;
    curDex += chosen!.deltaDex;
    curInt += chosen!.deltaInt;
    activeReqStr = Math.max(activeReqStr, chosen!.reqStr);
    activeReqDex = Math.max(activeReqDex, chosen!.reqDex);
    activeReqInt = Math.max(activeReqInt, chosen!.reqInt);
  }

  return {
    equipOrder: greedyOrder.map((c, idx) => ({
      step: idx + 1,
      slot: c.raw.slot,
      label: c.raw.label,
      id: c.raw.id,
    })),
    needsBridge: bridgeNeeded && finalAttrsOk,
  };
}

function finalizeCart(
  state: BeamState,
  base: BuildBaselineCaps,
  weights: Required<UpgradeObjectiveWeights>,
): EvaluatedJointCart & { deficit: number } {
  const d = state.deltas;
  const violations: string[] = [];

  const postFire = round(base.fireRes + d.fireRes, 1);
  const postCold = round(base.coldRes + d.coldRes, 1);
  const postLight = round(base.lightningRes + d.lightningRes, 1);
  const postChaos = round(base.chaosRes + d.chaosRes, 1);

  if (postFire < ELE_CAP) {
    violations.push(`Fire Resistance below cap: ${postFire}% < ${ELE_CAP}%`);
  }
  if (postCold < ELE_CAP) {
    violations.push(`Cold Resistance below cap: ${postCold}% < ${ELE_CAP}%`);
  }
  if (postLight < ELE_CAP) {
    violations.push(`Lightning Resistance below cap: ${postLight}% < ${ELE_CAP}%`);
  }
  if (!base.isCi && postChaos < 0) {
    violations.push(`Chaos Resistance negative: ${postChaos}% < 0%`);
  }
  const cartWarnings: string[] = [];
  if (!base.isCi && base.level >= 80 && base.es > 500 && postChaos < 50) {
    cartWarnings.push(
      `Low Chaos Resistance (${postChaos}% < 50%) on endgame non-CI Energy Shield build (${Math.round(base.es)} ES — Chaos deals 2x damage to ES in PoE2).`,
    );
  }

  const postStr = base.str + d.str;
  const postDex = base.dex + d.dex;
  const postInt = base.int + d.int;
  const finalReqStr = Math.max(base.reqStr, state.reqStr);
  const finalReqDex = Math.max(base.reqDex, state.reqDex);
  const finalReqInt = Math.max(base.reqInt, state.reqInt);

  let finalAttrsOk = true;
  if (finalReqStr > 0 && postStr < finalReqStr) {
    finalAttrsOk = false;
    violations.push(`Strength requirement unmet: ${Math.round(postStr)}/${Math.round(finalReqStr)} (short ${Math.round(finalReqStr - postStr)})`);
  }
  if (finalReqDex > 0 && postDex < finalReqDex) {
    finalAttrsOk = false;
    violations.push(`Dexterity requirement unmet: ${Math.round(postDex)}/${Math.round(finalReqDex)} (short ${Math.round(finalReqDex - postDex)})`);
  }
  if (finalReqInt > 0 && postInt < finalReqInt) {
    finalAttrsOk = false;
    violations.push(`Intelligence requirement unmet: ${Math.round(postInt)}/${Math.round(finalReqInt)} (short ${Math.round(finalReqInt - postInt)})`);
  }

  if (base.spiritUnreserved !== null) {
    const postUnreserved = base.spiritUnreserved + d.spirit;
    if (postUnreserved < 0) {
      violations.push(
        `Spirit headroom broken: ${Math.round(postUnreserved)} unreserved (short ${Math.round(Math.abs(postUnreserved))} Spirit)`,
      );
    }
  } else {
    const postSpirit = base.spiritTotal + d.spirit;
    if (postSpirit < 0) {
      violations.push(
        `Spirit headroom broken: ${Math.round(postSpirit)} total (short ${Math.round(Math.abs(postSpirit))} Spirit)`,
      );
    }
  }

  const { equipOrder, needsBridge } = solveEquipOrder(state.chosen, base, finalAttrsOk);
  const deficit = computeRemainingDeficit(state, base, 0, 0, 0, 0, 0, 0, 0, 0);

  return {
    items: state.chosen.map((c) => c.raw),
    totalDiv: round(state.totalDiv, 3),
    feasible: violations.length === 0,
    violations,
    ...(cartWarnings.length > 0 ? { warnings: cartWarnings } : {}),
    score: scoreDeltas(d, base, weights),
    netDeltas: {
      dpsPct: round(d.dpsPct, 2),
      ehpPct: round(d.ehpPct, 2),
      fireRes: round(d.fireRes, 1),
      coldRes: round(d.coldRes, 1),
      lightningRes: round(d.lightningRes, 1),
      chaosRes: round(d.chaosRes, 1),
      str: Math.round(d.str),
      dex: Math.round(d.dex),
      int: Math.round(d.int),
      spirit: Math.round(d.spirit),
      rarity: round(d.rarity, 1),
      moveSpeed: round(d.moveSpeed, 1),
    },
    equipOrder,
    needs_temp_attribute_bridge: needsBridge,
    deficit,
  };
}

/**
 * Evaluates multi-slot upgrade combinations within `budgetDiv` against post-swap
 * elemental/chaos resistances, attribute requirements, and Spirit headroom,
 * and computes a safe topological equip order for each cart.
 */
export function evaluateJointCart(input: EvaluateJointCartInput): EvaluateJointCartResult {
  const budgetDiv = Math.max(0, Number.isFinite(input.budgetDiv) ? input.budgetDiv : 0);
  const maxCarts = Math.max(1, Math.min(50, Math.floor(input.maxCarts ?? 5)));
  const goal: JointCartGoal = input.goal ?? "balanced";
  const weights = CART_GOAL_WEIGHTS[goal] ?? CART_GOAL_WEIGHTS.balanced;
  const includeUnpriced = Boolean(input.includeUnpriced);
  const base = extractBuildBaselineCaps(input.build);
  const warnings: string[] = [];

  let skippedUnpriced = 0;
  let skippedOverBudget = 0;
  let totalRawCandidates = 0;
  let skippedDuplicateIds = 0;

  const slotEntries: Array<{ slot: string; candidates: NormalizedCandidate[] }> = [];
  for (const [slotName, rawList] of Object.entries(input.candidatesBySlot ?? {})) {
    if (!Array.isArray(rawList) || rawList.length === 0) continue;
    totalRawCandidates += rawList.length;
    const valid: NormalizedCandidate[] = [];
    for (const rawCand of rawList) {
      if (rawCand.priceDiv === null) {
        if (!includeUnpriced) {
          skippedUnpriced++;
          continue;
        }
      } else if (!Number.isFinite(rawCand.priceDiv) || rawCand.priceDiv < 0) {
        continue;
      } else if (rawCand.priceDiv > budgetDiv + COST_EPS) {
        skippedOverBudget++;
        continue;
      }
      valid.push(normalizeCandidate(rawCand, slotName));
    }
    if (valid.length > 0) {
      slotEntries.push({ slot: slotName, candidates: valid });
    }
  }

  if (skippedUnpriced > 0) {
    warnings.push(
      `Ignored ${skippedUnpriced} unpriced candidate(s) with priceDiv: null (pass includeUnpriced: true to include them).`,
    );
  }
  if (skippedOverBudget > 0 && slotEntries.length === 0) {
    warnings.push(`All ${skippedOverBudget} priced candidate(s) exceed budget (${budgetDiv} div).`);
  }

  if (slotEntries.length === 0) {
    const status: JointCartStatus =
      totalRawCandidates === 0
        ? "empty"
        : skippedUnpriced > 0 && skippedOverBudget === 0
          ? "unmeasured"
          : "not_found";
    return { carts: [], warnings, status };
  }

  // Compute suffix max deltas for branch-and-bound pruning
  const n = slotEntries.length;
  const remFire = new Array<number>(n).fill(0);
  const remCold = new Array<number>(n).fill(0);
  const remLight = new Array<number>(n).fill(0);
  const remChaos = new Array<number>(n).fill(0);
  const remStr = new Array<number>(n).fill(0);
  const remDex = new Array<number>(n).fill(0);
  const remInt = new Array<number>(n).fill(0);
  const remSpirit = new Array<number>(n).fill(0);

  for (let i = n - 2; i >= 0; i--) {
    const next = slotEntries[i + 1]!.candidates;
    remFire[i] = remFire[i + 1]! + Math.max(0, ...next.map((c) => c.deltaFireRes));
    remCold[i] = remCold[i + 1]! + Math.max(0, ...next.map((c) => c.deltaColdRes));
    remLight[i] = remLight[i + 1]! + Math.max(0, ...next.map((c) => c.deltaLightningRes));
    remChaos[i] = remChaos[i + 1]! + Math.max(0, ...next.map((c) => c.deltaChaosRes));
    remStr[i] = remStr[i + 1]! + Math.max(0, ...next.map((c) => c.deltaStr));
    remDex[i] = remDex[i + 1]! + Math.max(0, ...next.map((c) => c.deltaDex));
    remInt[i] = remInt[i + 1]! + Math.max(0, ...next.map((c) => c.deltaInt));
    remSpirit[i] = remSpirit[i + 1]! + Math.max(0, ...next.map((c) => c.deltaSpirit));
  }

  const beamWidth = Math.max(80, maxCarts * 16);
  let beam: BeamState[] = [
    {
      chosen: [],
      totalDiv: 0,
      deltas: {
        dpsPct: 0,
        ehpPct: 0,
        fireRes: 0,
        coldRes: 0,
        lightningRes: 0,
        chaosRes: 0,
        str: 0,
        dex: 0,
        int: 0,
        spirit: 0,
        rarity: 0,
        moveSpeed: 0,
      },
      reqStr: 0,
      reqDex: 0,
      reqInt: 0,
    },
  ];

  for (let i = 0; i < n; i++) {
    const candidates = slotEntries[i]!.candidates;
    const nextBeam: BeamState[] = [];
    for (const state of beam) {
      // Branch 1: keep current item in this slot
      nextBeam.push(state);
      // Branch 2: equip one candidate in this slot (never allow the same listing ID in two slots)
      for (const c of candidates) {
        const candId = c.raw.id?.trim();
        if (candId && state.chosen.some((prev) => prev.raw.id?.trim() === candId)) {
          skippedDuplicateIds++;
          continue;
        }
        const nextTotal = state.totalDiv + c.priceDiv;
        if (nextTotal > budgetDiv + COST_EPS) continue;
        nextBeam.push({
          chosen: [...state.chosen, c],
          totalDiv: nextTotal,
          deltas: {
            dpsPct: state.deltas.dpsPct + c.deltaDpsPct,
            ehpPct: state.deltas.ehpPct + c.deltaEhpPct,
            fireRes: state.deltas.fireRes + c.deltaFireRes,
            coldRes: state.deltas.coldRes + c.deltaColdRes,
            lightningRes: state.deltas.lightningRes + c.deltaLightningRes,
            chaosRes: state.deltas.chaosRes + c.deltaChaosRes,
            str: state.deltas.str + c.deltaStr,
            dex: state.deltas.dex + c.deltaDex,
            int: state.deltas.int + c.deltaInt,
            spirit: state.deltas.spirit + c.deltaSpirit,
            rarity: state.deltas.rarity + c.deltaRarity,
            moveSpeed: state.deltas.moveSpeed + c.deltaMoveSpeed,
          },
          reqStr: Math.max(state.reqStr, c.reqStr),
          reqDex: Math.max(state.reqDex, c.reqDex),
          reqInt: Math.max(state.reqInt, c.reqInt),
        });
      }
    }
    beam = pruneBeam(
      nextBeam,
      beamWidth,
      base,
      weights,
      remFire[i]!,
      remCold[i]!,
      remLight[i]!,
      remChaos[i]!,
      remStr[i]!,
      remDex[i]!,
      remInt[i]!,
      remSpirit[i]!,
    );
  }

  const nonEmpty = beam.filter((s) => s.chosen.length > 0);
  const evaluated = nonEmpty.map((s) => finalizeCart(s, base, weights));

  evaluated.sort((a, b) => {
    if (a.feasible !== b.feasible) return a.feasible ? -1 : 1;
    if (!a.feasible && a.deficit !== b.deficit) return a.deficit - b.deficit;
    if (Math.abs(b.score - a.score) > 0.01) return b.score - a.score;
    if (Math.abs(a.totalDiv - b.totalDiv) > 1e-6) return a.totalDiv - b.totalDiv;
    return b.netDeltas.dpsPct + b.netDeltas.ehpPct - (a.netDeltas.dpsPct + a.netDeltas.ehpPct);
  });

  const feasibleCount = evaluated.filter((c) => c.feasible).length;
  const infeasibleCount = evaluated.length - feasibleCount;
  if (feasibleCount === 0 && infeasibleCount > 0) {
    warnings.push(
      `No fully feasible cart within ${budgetDiv} div; returning top near-feasible combinations with violations listed.`,
    );
  } else if (infeasibleCount > 0) {
    const topRawScore = Math.max(...evaluated.map((c) => c.score));
    const topFeasibleScore = Math.max(...evaluated.filter((c) => c.feasible).map((c) => c.score));
    if (topRawScore > topFeasibleScore) {
      warnings.push(
        `Demoted ${infeasibleCount} cap/requirement-violating cart combination(s) below feasible carts.`,
      );
    }
  }

  const carts: EvaluatedJointCart[] = evaluated.slice(0, maxCarts).map(({ deficit: _deficit, ...cart }) => cart);
  const lowChaosEsWarning = carts.flatMap((c) => c.warnings ?? []).find((w) => /Low Chaos Resistance/i.test(w));
  if (lowChaosEsWarning) {
    warnings.push(lowChaosEsWarning);
  }
  if (skippedDuplicateIds > 0) {
    warnings.push(
      `Prevented duplicate listing ID(s) from occupying multiple slots in the same cart (${skippedDuplicateIds} duplicate branch(es) skipped).`,
    );
  }
  const status: JointCartStatus =
    carts.length === 0
      ? "no_distinct_cart"
      : feasibleCount > 0
        ? "feasible"
        : "infeasible";
  return { carts, warnings, status };
}
