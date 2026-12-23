/**
 * Single source of truth for default fallback currency exchange rates and crafting currency
 * prices (PoE2 1.0.0c snapshot). Leaf module with no heavy crafting/pricing imports so callers
 * can import defaults without pulling in the SSP solver or pricing engine.
 *
 * Always prefer live Trade2 Currency Exchange rates when reachable; these constants are the
 * documented fallbacks when live rates are unavailable or omitted by the caller.
 */
import { DEFAULT_EX_PER_CHAOS, DEFAULT_EX_PER_DIV } from "./divineRate.js";

export { DEFAULT_EX_PER_CHAOS, DEFAULT_EX_PER_DIV };

/** League progression buckets used by heuristic pricing defaults. */
export type DefaultLeaguePricingStage = "day1_3" | "week1_2" | "mid_late";

/**
 * Fallback Chaos-per-Divine ratio derived from the shared 1.0.0c snapshot rates
 * (`DEFAULT_EX_PER_DIV / DEFAULT_EX_PER_CHAOS`, rounded to 2 decimals).
 */
export const DEFAULT_CHAOS_PER_DIV = Math.round((DEFAULT_EX_PER_DIV / DEFAULT_EX_PER_CHAOS) * 100) / 100;

/** Fallback Exalted-per-Divine rates per league stage when live rates are omitted. */
export const DEFAULT_LEAGUE_STAGE_EX_PER_DIV: Readonly<Record<DefaultLeaguePricingStage, number>> = {
  day1_3: 45,
  week1_2: DEFAULT_EX_PER_DIV,
  mid_late: 320,
};

/**
 * Core fallback PoE2 1.0.0c crafting currency prices in ex.
 * Provisional entries (`forgemarkEx`, `bloodvialEx`, `alloyEx`) lack live 1.0.0c telemetry.
 */
export const DEFAULT_CRAFT_CURRENCY_EX = {
  baseEx: 15,
  alchemyEx: 1.42,
  exaltEx: 1,
  greaterExaltEx: 8,
  perfectExaltEx: 667.03,
  sinistralExaltEx: 12.32,
  dextralExaltEx: 13.34,
  greaterExaltOmenEx: 6.03,
  whittlingEx: 1163.06,
  chaosEx: DEFAULT_EX_PER_CHAOS,
  greaterChaosEx: 32.24,
  perfectChaosEx: 891.48,
  catalysingEx: 24.57,
  sinistralAnnulEx: 1408.6,
  dextralAnnulEx: 1370.09,
  annulEx: 113.85,
  greaterEssenceEx: 3.16,
  perfectEssenceEx: 4.29,
  sinistralCrystallisationEx: 57.79,
  dextralCrystallisationEx: 76.57,
  forgemarkEx: 260,
  bloodvialEx: 110,
  alloyEx: 150,
  fracturingOrbEx: 506,
  sovereignEx: 1.7,
  liegeEx: 2.9,
  blackbloodedEx: 15.4,
  divineEx: DEFAULT_EX_PER_DIV,
  hinekoraLockEx: 2000,
  vaalEx: 2,
  sanctificationEx: 200,
  artificerOrbEx: 1,
  chanceOrbEx: 1,
  omenOfChanceEx: 5,
} as const satisfies Record<string, number>;

export type DefaultCraftCurrencyKey = keyof typeof DEFAULT_CRAFT_CURRENCY_EX;
