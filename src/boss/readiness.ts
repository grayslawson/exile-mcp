import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { POE2_BOSS_STATS_1_0, type BossStats } from "../data/boss-stats-1.0.js";

type Dmg = "physical" | "fire" | "cold" | "lightning" | "chaos";

export interface BossCharacter {
  level?: number;
  sheet_dps?: number;
  life?: number;
  energy_shield?: number;
  ehp?: number;
  evade_chance?: number;
  deflect_chance?: number;
  max_hit?: Partial<Record<Dmg, number>>;
  resists?: Partial<Record<Dmg, number>>;
}

export interface BossOutcome {
  boss: string;
  killed: boolean;
  seconds?: number;
  damage_taken?: boolean;
  sheet_dps?: number;
  at: string;
}

export type Verdict = "ready" | "borderline" | "not_ready" | "unknown";

/** Assumed share of sheet DPS that lands on a boss (boss ailment/freeze resistance, movement, downtime). */
export const BOSS_DPS_EFFICIENCY = 0.75;

export function bossOutcomesPath(cacheDir?: string): string {
  return join(cacheDir ?? process.env.EXILE_MCP_CACHE_DIR ?? join(homedir(), ".exile-mcp", "cache"), "boss-outcomes.json");
}

export function loadBossOutcomes(cacheDir?: string): BossOutcome[] {
  const file = bossOutcomesPath(cacheDir);
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as BossOutcome[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordBossOutcome(o: Omit<BossOutcome, "at">, cacheDir?: string): BossOutcome {
  const rec: BossOutcome = { ...o, at: new Date().toISOString() };
  const file = bossOutcomesPath(cacheDir);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify([...loadBossOutcomes(cacheDir), rec].slice(-200), null, 2));
  return rec;
}

export function findBoss(name: string): BossStats | undefined {
  const q = name.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  if (!q) return undefined;
  return POE2_BOSS_STATS_1_0.find(
    (b) => b.id === q.replace(/ /g, "-") || b.aliases.includes(q) || b.name.toLowerCase().includes(q) || q.includes(b.id),
  );
}

export interface BossReadinessInput {
  boss: string;
  character: BossCharacter;
  /** Record a kill/death attempt; used as evidence by later calls. */
  record_outcome?: { killed: boolean; seconds?: number; damage_taken?: boolean };
  cacheDir?: string;
}

export function assessBossReadiness(input: BossReadinessInput) {
  const boss = findBoss(input.boss);
  const c = input.character;
  const notes: string[] = [];
  const out: Record<string, unknown> = { boss: boss?.name ?? input.boss, assumptions: [] as string[] };
  const assumptions = out.assumptions as string[];
  const dps = c.sheet_dps && c.sheet_dps > 0 ? c.sheet_dps : undefined;

  if (!boss) {
    return { ...out, verdict: "unknown" as Verdict, confidence: "low", notes: [`No sourced data for "${input.boss}". Attempt it: a failed attempt costs little and tells you more than a guess.`] };
  }
  const bossKey = boss.id;
  if (input.record_outcome) {
    out.recorded = recordBossOutcome({ boss: bossKey, sheet_dps: dps, ...input.record_outcome }, input.cacheDir);
  }

  // Time to kill
  let ttk: { seconds: number; is_lower_bound: boolean } | null = null;
  if (dps && boss.base_life !== null) {
    const hp = (boss.base_life + (boss.base_energy_shield ?? 0)) * (boss.life_multiplier ?? 1);
    const heal = boss.phase_heal_fraction ?? 0;
    const effective = hp * (1 + heal);
    ttk = { seconds: Number((effective / (dps * BOSS_DPS_EFFICIENCY)).toFixed(1)), is_lower_bound: boss.life_multiplier === null || boss.phase_heal_fraction === null };
    assumptions.push(`Only ${BOSS_DPS_EFFICIENCY * 100}% of sheet DPS is assumed to land (boss ailment/freeze resistance, movement, downtime).`);
    if (boss.life_multiplier === null) assumptions.push("Boss life multiplier is unpublished; base life is used, so the time to kill is a lower bound.");
    if (boss.phase_heal_fraction === null && boss.phase_threshold !== null) assumptions.push("The phase-change heal percentage is unpublished and not included.");
  }
  out.time_to_kill = ttk;

  // Defence checks against known damage types only
  const checks: Array<{ check: string; status: "ok" | "minor_gap" | "gap"; detail: string }> = [];
  for (const t of boss.damage_types) {
    const res = c.resists?.[t];
    if (res === undefined) {
      checks.push({ check: `${t} resist`, status: "ok", detail: "not provided; skipped" });
      continue;
    }
    const gap = 75 - res;
    checks.push({
      check: `${t} resist`,
      status: gap <= 0 ? "ok" : gap <= 10 ? "minor_gap" : "gap",
      detail: `${res}% vs 75% cap (${gap <= 0 ? "capped" : `${gap}% short`})`,
    });
  }
  if (boss.damage_types.length === 0) checks.push({ check: "damage types", status: "ok", detail: "no sourced damage types; defences not judged" });
  out.defence_checks = checks;

  // Evidence from earlier recorded attempts
  const prior = loadBossOutcomes(input.cacheDir).filter((o) => o.boss === bossKey && o.killed && (!o.sheet_dps || !dps || dps >= o.sheet_dps * 0.8));
  out.prior_kills = prior.length;

  let verdict: Verdict = "unknown";
  let confidence: "high" | "medium" | "low" = "low";
  if (prior.length > 0) {
    verdict = "ready";
    confidence = "medium";
    notes.push(`You already killed this boss ${prior.length} time(s) at similar or lower DPS.`);
  } else if (!dps) {
    notes.push("No sheet DPS provided, so no time-to-kill estimate is possible.");
  } else if (ttk && ttk.is_lower_bound && ttk.seconds > 120) {
    verdict = "not_ready";
    confidence = "medium";
    notes.push(`Even the lower-bound time to kill is ${ttk.seconds}s.`);
  } else if (ttk && !ttk.is_lower_bound) {
    const bad = checks.some((k) => k.status === "gap");
    verdict = ttk.seconds <= 30 && !bad ? "ready" : ttk.seconds <= 90 ? "borderline" : "not_ready";
    confidence = "medium";
  }
  if (verdict === "unknown") {
    notes.push(
      "Key boss data (life multiplier, hit sizes, phase heal) is not published, so this is not a not-ready call. Attempt it: a failed attempt is cheap, and record the result with record_outcome so later calls use it.",
    );
  }
  if (checks.some((k) => k.status !== "ok" && k.detail.includes("short"))) notes.push("Small resist gaps are not disqualifying on their own.");
  if (boss.caveat) notes.push(boss.caveat);
  return { ...out, verdict, confidence, notes, sources: boss.sources };
}
