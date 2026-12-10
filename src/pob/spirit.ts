export interface SpiritSkillOption {
  name: string;
  cost: number;
  dpsValue: number;
  ehpValue: number;
  category?: "herald" | "aura" | "meta" | "minion" | "utility";
}

export interface SpiritKnapsackResult {
  max_spirit: number;
  used_spirit: number;
  free_spirit: number;
  objective: "balanced" | "dps" | "ehp";
  selected: SpiritSkillOption[];
  total_value: number;
  next_breakpoint: {
    skill: string;
    spirit_needed_total: number;
    additional_spirit_needed: number;
    value_gain: number;
  } | null;
}

export const DEFAULT_POE2_SPIRIT_SKILLS: readonly SpiritSkillOption[] = [
  { name: "Herald of Thunder", cost: 30, dpsValue: 22, ehpValue: 2, category: "herald" },
  { name: "Herald of Ice", cost: 30, dpsValue: 20, ehpValue: 8, category: "herald" },
  { name: "Herald of Ash", cost: 30, dpsValue: 18, ehpValue: 0, category: "herald" },
  { name: "Herald of Plague", cost: 30, dpsValue: 19, ehpValue: 0, category: "herald" },
  { name: "Ghost Dance", cost: 30, dpsValue: 0, ehpValue: 26, category: "aura" },
  { name: "Wind Dancer", cost: 30, dpsValue: 4, ehpValue: 24, category: "aura" },
  { name: "Grim Feast", cost: 30, dpsValue: 0, ehpValue: 30, category: "aura" },
  { name: "Blink", cost: 60, dpsValue: 8, ehpValue: 22, category: "utility" },
  { name: "Cast on Shock", cost: 60, dpsValue: 34, ehpValue: 0, category: "meta" },
  { name: "Cast on Critical", cost: 60, dpsValue: 36, ehpValue: 0, category: "meta" },
  { name: "Archmage", cost: 100, dpsValue: 55, ehpValue: 0, category: "aura" },
  { name: "Blasphemy (Temporal Chains)", cost: 60, dpsValue: 5, ehpValue: 32, category: "aura" },
];

function scoreOf(s: SpiritSkillOption, objective: "balanced" | "dps" | "ehp"): number {
  if (objective === "dps") return s.dpsValue * 1.0 + s.ehpValue * 0.15;
  if (objective === "ehp") return s.ehpValue * 1.0 + s.dpsValue * 0.15;
  return s.dpsValue * 0.55 + s.ehpValue * 0.45;
}

/**
 * Exact 0/1 Knapsack dynamic programming solver for PoE2 Spirit reservations,
 * plus exact calculation of the next Spirit breakpoint (+N Spirit needed for the next upgrade).
 */
export function solveSpiritKnapsack(input: {
  maxSpirit: number;
  skills?: readonly SpiritSkillOption[];
  objective?: "balanced" | "dps" | "ehp";
}): SpiritKnapsackResult {
  const cap = Math.min(2000, Math.max(0, Number.isFinite(input.maxSpirit) ? Math.floor(input.maxSpirit) : 0));
  const objective = input.objective ?? "balanced";
  const pool = [...(input.skills?.length ? input.skills : DEFAULT_POE2_SPIRIT_SKILLS)].filter((s) => s.cost > 0);
  const n = pool.length;

  // DP table: dp[i][w] = max value using first i skills with budget w
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(cap + 1).fill(0));
  for (let i = 1; i <= n; i++) {
    const sk = pool[i - 1]!;
    const val = scoreOf(sk, objective);
    for (let w = 0; w <= cap; w++) {
      dp[i]![w] = dp[i - 1]![w]!;
      if (sk.cost <= w) {
        const take = dp[i - 1]![w - sk.cost]! + val;
        if (take > dp[i]![w]!) dp[i]![w] = take;
      }
    }
  }

  // Reconstruct selected items
  const selected: SpiritSkillOption[] = [];
  let rem = cap;
  for (let i = n; i >= 1; i--) {
    if (dp[i]![rem]! !== dp[i - 1]![rem]!) {
      const sk = pool[i - 1]!;
      selected.push(sk);
      rem -= sk.cost;
    }
  }
  selected.reverse();

  const used_spirit = selected.reduce((s, x) => s + x.cost, 0);
  const free_spirit = cap - used_spirit;
  const total_value = Math.round(dp[n]![cap]! * 10) / 10;

  // Compute exact next breakpoint: unselected skill needing the fewest additional Spirit points (ties broken by value)
  const chosenNames = new Set(selected.map((s) => s.name));
  const unselected = pool
    .filter((s) => !chosenNames.has(s.name))
    .map((s) => ({
      skill: s.name,
      spirit_needed_total: used_spirit + s.cost,
      additional_spirit_needed: Math.max(1, s.cost - free_spirit),
      value_gain: Math.round(scoreOf(s, objective) * 10) / 10,
    }))
    .sort((a, b) => a.additional_spirit_needed - b.additional_spirit_needed || b.value_gain - a.value_gain);

  return {
    max_spirit: cap,
    used_spirit,
    free_spirit,
    objective,
    selected,
    total_value,
    next_breakpoint: unselected[0] ?? null,
  };
}
