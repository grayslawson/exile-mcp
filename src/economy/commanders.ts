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
  /** Patch 1.0.0c troop tier from Atlas Recruitment Outposts: standard (1.0x), veteran (+50% Army Power), elite (+100% Army Power). */
  troopTier?: "standard" | "veteran" | "elite";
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
  const tier = Math.max(1, Math.min(16, Math.round(Number.isFinite(input.waystoneTier) ? input.waystoneTier : 1)));
  const mods = Math.max(0, Math.min(8, Math.round(Number.isFinite(input.waystoneMods) ? input.waystoneMods! : 4)));
  const tablets = Math.max(0, Math.min(3, Math.round(Number.isFinite(input.tabletCount) ? input.tabletCount! : 1)));
  const rawCost = Number(input.inputCostEx);
  const inputCost = Number.isFinite(rawCost) ? Math.max(0, rawCost) : 0;
  const basePower = Math.max(
    1,
    Math.min(100, Math.round(Number.isFinite(input.commanderPower) ? input.commanderPower! : 75)),
  );
  const troopTier = input.troopTier ?? "standard";
  const troopPowerMult = troopTier === "elite" ? 2.0 : troopTier === "veteran" ? 1.5 : 1.0;
  const power = Math.round(basePower * troopPowerMult);
  const hours = Math.max(1, Math.min(24, Number.isFinite(input.offlineHours) ? input.offlineHours! : 8));
  const commanders = Math.max(
    1,
    Math.min(3, Math.round(Number.isFinite(input.commanders) ? input.commanders! : 3)),
  );
  const stage = input.stage ?? "week1_2";

  // Base difficulty climbs steeply in T11-T16 and with lethal mods
  const difficulty = tier * 4.5 + mods * 3.5 + (input.hasLethalHazards ? 22 : 0) + tablets * 3;
  const powerGap = power - difficulty;
  const rawSuccess = 1 / (1 + Math.exp(-powerGap / 14));
  const estimatedSuccessRate = Math.round(Math.max(0.05, Math.min(0.99, rawSuccess)) * 1000) / 1000;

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
    "PoE2 1.0.0c confirms real-time Atlas Commanders, halved Endgame troop Gold costs, Map Owner Mission Gold Caches, Veteran (+50%) / Elite (+100%) Outpost troops, and Verisium Alloys from Expedition Tablets; exact loot multiplier (78% baseline heuristic), success curve, and maps-per-hour clear rates remain provisional heuristics.";

  const tips: string[] = [
    "Patch 1.0.0c halved Endgame troop recruitment/upgrade Gold costs and added a Map Owner Gold Cache at the end of every Endgame Conquerors Mission to offset unit losses.",
    "Scout Atlas Recruitment Outposts for Veteran (+50% Army Power) and Elite (+100% Army Power) troops, and leverage your Faction's captured Castles for increased item rarity and Castle Treasury reforging materials (Sanguar Resin/Thread/Oil & Forgemarks).",
    "Attach Expedition Tablets on Commander runs when targeting Verisium Alloys (added in 1.0.0c); Boss Fragments still scale only with Waystone-chance mods on the Waystone itself.",
    "Feed Commanders safe 4–5 mod Waystones without lethal mods (-max res or less recovery), and never risk fail-on-death maps (The Jade Isles, Sacred Reservoir, Derelict Mansion, Sealed Vault, The Patriarch Halls, The Matriarch Halls) on unprepped runs.",
  ];
  if (tablets === 0 && tier >= 11) {
    tips.push(
      "Attach 1–2 mid-tier Tablets on T11+ Commander runs for Breach, Expedition (Verisium Alloys in 1.0.0c), or Ritual mechanic exposure.",
    );
  }

  return {
    patch: "1.0.0c",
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
