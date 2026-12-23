/**
 * Single source of truth for the Exalted-per-Divine (Ex:Div) conversion used across
 * crafting, economy, PoB and MCP modules.
 *
 * Owner decision (2026-12-22, roadmap §9 Q5): prefer the live Trade2 Currency Exchange
 * rate when it is reachable, and fall back to a fixed constant of 266 ex per div.
 * Never hardcode a different default in a module.
 */
export const DEFAULT_EX_PER_DIV = 266;

/**
 * Exalted-per-Chaos fallback used when a dated community snapshot quotes a drop
 * in Chaos Orbs instead of ex or div. Mirrors `DEFAULT_CRAFT_PRICES.chaosEx`
 * (live 1.0.0c poe2scout Chaos Orb price, 11.79 ex per Chaos Orb); never a live rate.
 */
export const DEFAULT_EX_PER_CHAOS = 11.79;

/** Where an Ex:Div value came from, surfaced in tool output alongside `ex_per_div`. */
export type ExPerDivSource =
  | "caller"
  | "live_exchange"
  | "live_scout"
  | "stage_default"
  | "fallback";

export interface ResolvedExPerDiv {
  exPerDiv: number;
  exPerDivSource: ExPerDivSource;
}

/** Validate a caller-supplied rate; returns null when the value is unusable. */
export function normalizeExPerDiv(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.max(1, value) : null;
}

/**
 * Resolve an Ex:Div rate when a caller may or may not have supplied one.
 * A valid explicit value is labelled `caller`; otherwise `fallbackValue` (or the
 * shared 266 default) is used and labelled with `fallbackSource`.
 */
export function resolveExPerDiv(
  explicit?: number | null,
  fallbackSource: ExPerDivSource = "fallback",
  fallbackValue: number = DEFAULT_EX_PER_DIV,
): ResolvedExPerDiv {
  const supplied = normalizeExPerDiv(explicit);
  if (supplied !== null) {
    return {
      exPerDiv: supplied,
      // An explicit value passed with a live source label keeps that label (e.g. server
      // resolved a live exchange rate); an unlabeled explicit value is the caller's own.
      exPerDivSource: fallbackSource === "fallback" || fallbackSource === "stage_default" ? "caller" : fallbackSource,
    };
  }
  const fb = normalizeExPerDiv(fallbackValue) ?? DEFAULT_EX_PER_DIV;
  return { exPerDiv: fb, exPerDivSource: fallbackSource };
}

/** Convenience wrapper returning just the numeric rate (explicit → fallback 266). */
export function resolveExPerDivValue(explicit?: number | null): number {
  return resolveExPerDiv(explicit).exPerDiv;
}
