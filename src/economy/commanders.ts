export interface CommanderDispatchInput {
  /** Waystone tier (1..16). */
  waystoneTier: number;
  /** Number of explicit mods on the Waystone (0..8). */
  waystoneMods?: number;
  /** Whether the Waystone has lethal hazard mods (e.g. -max res, less recovery, ele pen). */
  hasLethalHazards?: boolean;
  /** Number of Tablets attached (0..3). */
  tabletCount?: number;
  /** Estimated market cost of Waystone + Tablets in ex. */
  inputCostEx: number;
  /** Commander troop readiness / gear tier (1..100, default 75). */
  commanderPower?: number;
  /** Hours you will be offline (1..24, default 8). */
  offlineHours?: number;
  /** Number of active Offline Commanders (1..3, default 3). */
  commanders?: number;
  /** Current league stage for Waystone/Tablet demand weighting. */
  stage?: "day1_3" | "week1_2" | "mid_late";
}

export interface CommanderDispatchPlan {
  patch: string;
  provenance: "provisional_pre_launch_heuristic";
  caveat: string;
  recommendation: "DISPATCH_OFFLINE" | "RUN_MANUALLY" | "SELL_WAYSTONE";
  estimatedSuccessRate: number;
  expectedReturnExPerMap: number;
  expectedNetProfitExPerMap: number;
  expectedOfflineProfitEx: number;
  mapsPerCommander: number;
  totalMapsQueued: number;
  riskTier: "low" | "medium" | "high";
  rationale: string[];
  tips: string[];
}

/**
 * Conquerors of Wraeclast 1.0 Offline Commander Waystone & Tablet ROI Planner.
 * Evaluates whether a Waystone + Tablet loadout is better dispatched to your 3 Offline NPC Commanders,
 * run manually (for dangerous/juiced maps where player piloting prevents Commander wipeouts), or sold.
 */
export function planCommanderDispatch(input: CommanderDispatchInput): CommanderDispatchPlan {
  const tier = Math.max(1, Math.min(16, Math.round(input.waystoneTier)));
  const mods = Math.max(0, Math.min(8, Math.round(input.waystoneMods ?? 4)));
  const tablets = Math.max(0, Math.min(3, Math.round(input.tabletCount ?? 1)));
  const inputCost = Math.max(0, Number(input.inputCostEx) || 0);
  const power = Math.max(1, Math.min(100, Math.round(input.commanderPower ?? 75)));
  const hours = Math.max(1, Math.min(24, Number(input.offlineHours ?? 8)));
  const commanders = Math.max(1, Math.min(3, Math.round(input.commanders ?? 3)));
  const stage = input.stage ?? "week1_2";

  // Base difficulty climbs steeply in T11-T16 and with lethal mods
  const difficulty = tier * 4.5 + mods * 3.5 + (input.hasLethalHazards ? 22 : 0) + tablets * 3;
  const powerGap = power - difficulty;
  const rawSuccess = 1 / (1 + Math.exp(-powerGap / 14));
  const estimatedSuccessRate = Math.round(Math.max(0.15, Math.min(0.98, rawSuccess)) * 1000) / 1000;

  // Baseline loot EV per completed map (ex) scaled by Waystone tier, mod quantity, and tablets
  const stageMult = stage === "day1_3" ? 0.85 : stage === "week1_2" ? 1.0 : 1.35;
  const baseLootEx = (2.5 + tier * 1.35) * (1 + mods * 0.14) * (1 + tablets * 0.32) * stageMult;
  // Offline commanders realize ~78% of manual clear EV (no player rarity/delirium micro)
  const expectedReturnExPerMap = Math.round(baseLootEx * 0.78 * estimatedSuccessRate * 10) / 10;
  const expectedNetProfitExPerMap = Math.round((expectedReturnExPerMap - inputCost) * 10) / 10;

  const mapsPerCommander = Math.max(1, Math.floor(hours * 1.5));
  const totalMapsQueued = mapsPerCommander * commanders;
  const expectedOfflineProfitEx = Math.round(expectedNetProfitExPerMap * totalMapsQueued * 10) / 10;

  const riskTier: CommanderDispatchPlan["riskTier"] =
    estimatedSuccessRate >= 0.82 ? "low" : estimatedSuccessRate >= 0.62 ? "medium" : "high";

  const rationale: string[] = [];
  let recommendation: CommanderDispatchPlan["recommendation"];

  if (input.hasLethalHazards || (estimatedSuccessRate < 0.65 && inputCost >= 15)) {
    recommendation = "RUN_MANUALLY";
    rationale.push(
      `Commander wipeout risk is too high (${Math.round(estimatedSuccessRate * 100)}% success) for a ${inputCost} ex loadout — pilot manually or swap to a safer 4-mod Waystone.`,
    );
  } else if (expectedNetProfitExPerMap <= 0) {
    recommendation = "SELL_WAYSTONE";
    rationale.push(
      `Input cost (${inputCost} ex) exceeds expected offline Commander return (${expectedReturnExPerMap} ex/map) — sell the Waystone/Tablets while demand is high.`,
    );
  } else {
    recommendation = "DISPATCH_OFFLINE";
    rationale.push(
      `Positive offline ROI (+${expectedNetProfitExPerMap} ex/map at ${Math.round(estimatedSuccessRate * 100)}% success) across ${commanders} Commanders (~+${expectedOfflineProfitEx} ex over ${hours}h).`,
    );
  }

  const caveat =
    "PoE2 1.0.0 patch notes confirm real-time Atlas Commanders clearing queued Waystones with recruited troops, while exact loot multiplier (78% baseline heuristic), success curve, and maps-per-hour clear rates are provisional pre-launch estimates until live 1.0.0 launch telemetry lands.";

  const tips: string[] = [
    "Feed Commanders safe 4–5 mod Waystones without lethal mods (-max res or less recovery), and never risk fail-on-death maps (The Jade Isles, Sacred Reservoir, Derelict Mansion, Sealed Vault, The Patriarch Halls, The Matriarch Halls) on unprepped runs.",
    "Leverage your Faction's captured Castles across the 100+ siegeable Castles in Conquerors of Wraeclast as Atlas launch points for increased item rarity, special rewarding maps, and Castle Treasury fractured reforging materials.",
    "Boss Fragments (Ancient/Faded/Weathered Crisis Fragments, Origin Cradle, Origin Spark) scale with Waystone-chance mods on the Waystone itself—not Tablet Waystone-chance modifiers—so reserve high Waystone-chance rolls for manual boss-fragment farming.",
    "Match Waystone tiers to affix breakpoints (T1 ilvl 65 Boots/Helms, T7 ilvl 71 Belts/Res, T11+ ilvl 75 Amulets/Weapons) and keep all 3 Commanders queued with troops before logging off.",
  ];
  if (tablets === 0 && tier >= 11) {
    tips.push(
      "Attach 1–2 mid-tier Tablets on T11+ Commander runs for Breach, Expedition, or Ritual mechanic exposure (Waystone-chance Tablets do not boost Boss Fragment drops in 1.0.0).",
    );
  }

  return {
    patch: "1.0.0",
    provenance: "provisional_pre_launch_heuristic",
    caveat,
    recommendation,
    estimatedSuccessRate,
    expectedReturnExPerMap,
    expectedNetProfitExPerMap,
    expectedOfflineProfitEx,
    mapsPerCommander,
    totalMapsQueued,
    riskTier,
    rationale,
    tips,
  };
}
