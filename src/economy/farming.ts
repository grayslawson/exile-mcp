/**
 * Unified farming exports combining the existing 1.0.1 strategy/kit helpers
 * with the live-priced, build-matched farming EV calculator.
 */
export {
  POE2_FARMING_STRATEGIES,
  POE2_PINNACLE_BOSSES,
  computeBossEv,
  rankFarmingStrategies,
  type BossDropSpec,
  type BossEvProvenance,
  type BossEvResult,
  type BossEvRow,
  type BossEvRowProvenance,
  type BossSpec,
  type FarmingStrategy,
} from "./strategies.js";

export {
  generateFarmingKit,
  type FarmingKitCastleTierRow,
  type FarmingKitConquerorsBlock,
  type FarmingKitPresetId,
  type FarmingKitResult,
  type GenerateFarmingKitInput,
} from "./farmingKit.js";

export {
  computeLiveFarmingPlan,
  type FarmingBuildFit,
  type FarmingBuildProfile,
  type FarmingClearSpeed,
  type FarmingExecutionKit,
  type FarmingLineItem,
  type FarmingPriceFreshness,
  type FarmingSingleTargetTier,
  type FarmingVariance,
  type LiveFarmingPlanInput,
  type LiveFarmingPlanResult,
  type RankedFarmingStrategy,
} from "./farmingCalc.js";

export {
  FARMING_HUB_URL,
  matchFarmingWebsiteGuides,
  type WebsiteGuideRef,
  type WebsiteGuidesBlock,
} from "../mcp/websiteGuides.js";
