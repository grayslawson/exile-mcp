/**
 * Lightweight phase timing helper for slow multi-phase tools (bulk_craft, profit_craft,
 * build_guides). Emits integer millisecond buckets under `debug.phase_ms` so callers and
 * telemetry can see where time went without dumping raw timestamps.
 */
export interface PhaseTimingDebug {
  phase_ms: Record<string, number>;
  total_ms: number;
}

export interface PhaseTimer {
  /** Close the current phase and record elapsed ms under `name`. */
  lap(name: string): void;
  /** Snapshot all recorded phases plus total elapsed ms. */
  finish(): PhaseTimingDebug;
}

export function createPhaseTimer(): PhaseTimer {
  const start = performance.now();
  let last = start;
  const phases: Record<string, number> = {};
  return {
    lap(name: string): void {
      const now = performance.now();
      phases[name] = Math.max(0, Math.round(now - last));
      last = now;
    },
    finish(): PhaseTimingDebug {
      return {
        phase_ms: { ...phases },
        total_ms: Math.max(0, Math.round(performance.now() - start)),
      };
    },
  };
}
