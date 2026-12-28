export type AffixSide = "prefix" | "suffix";
export type ItemRarity = "normal" | "magic" | "rare" | "unique";

export interface WaystoneMeta {
  tier?: number;
  revivesAvailable?: number;
  packSizePct?: number;
  monsterEffectivenessPct?: number;
  itemRarityPct?: number;
  monsterRarityPct?: number;
  magicMonstersPct?: number;
  rareMonstersPct?: number;
  waystoneDropPct?: number;
  experiencePct?: number;
  deliriousPct?: number;
  unidentified?: boolean;
}

export type TabletType =
  | "abyss"
  | "breach"
  | "delirium"
  | "expedition"
  | "irradiated"
  | "overseer"
  | "ritual"
  | "temple"
  | "unique";

export interface TabletMeta {
  tabletType: TabletType;
  usesRemaining?: number;
  radius?: string;
}

export interface ModTierSpec {
  id: string;
  group: string;
  name: string;
  text: string;
  side: AffixSide;
  ilvl: number;
  weight: number;
  tier: number; // 1 = best in PoE2
  tags?: string[];
  families?: string[];
  influence?: string;
  weightKnown?: boolean;
  ranges?: Array<{ text?: string | null; min?: number | null; max?: number | null }>;
}

export interface ModPoolSpec {
  itemClass: string;
  maxPrefixes?: number;
  maxSuffixes?: number;
  tiers: ModTierSpec[];
}

export interface ParsedPoe2Item {
  itemClass: string | null;
  rarity: ItemRarity;
  name: string;
  baseType: string;
  ilvl: number;
  quality: number;
  catalystType?: string;
  sockets: number;
  corrupted: boolean;
  twiceCorrupted?: boolean;
  sanctified?: boolean;
  fractured: boolean;
  fracturedMods?: string[];
  mirrored: boolean;
  unrevealedDesecrated?: boolean;
  implicits: string[];
  enchants?: string[];
  runes?: string[];
  explicits: string[];
  craftedMods?: string[];
  desecrated: string[];
  defences?: { armour?: number; evasion?: number; energyShield?: number; ward?: number };
  affixHints?: Record<string, { side: AffixSide; tier?: number }>;
  affixGroupIds?: Record<string, number>;
  waystoneMeta?: WaystoneMeta;
  tabletMeta?: TabletMeta;
  raw: string;
}

export interface CraftOddsResult {
  base: string;
  ilvl: number;
  lever: string;
  minModLevel: number;
  omen: string | null;
  omens?: string[];
  catalyst?: string | null;
  catalystQuality?: number;
  catalystMultiplier?: number;
  hitProbability: number;
  expectedAttempts: number | null;
  targetWeight: number;
  totalPoolWeight: number;
  eligibleTierCount: number;
  matchedTiers: Array<{ id: string; group: string; text: string; tier: number; ilvl: number; weight: number; side: AffixSide }>;
  warnings?: string[];
  provenance: string;
}

export interface SweetspotPoint {
  ilvl: number;
  hitProbability: number;
  expectedAttempts: number | null;
  targetWeight: number;
  totalPoolWeight: number;
}

export interface SweetspotResult {
  base: string;
  targets: string[];
  lever: string;
  bestIlvl: number | null;
  bestHitProbability: number;
  ilvl82HitProbability: number;
  dilutionRatio: number;
  curve: SweetspotPoint[];
}

export interface CraftPlanStepRecovery {
  onHit: string;
  onMiss: string;
  bailoutNote: string;
}

export interface CraftPlanStep {
  step: number;
  action: string;
  cost_exalted: number;
  hit_prob: number;
  notes: string;
  recovery?: CraftPlanStepRecovery;
}

export interface CraftPrices {
  baseEx?: number;
  alchemyEx?: number;
  exaltEx?: number;
  greaterExaltEx?: number;
  perfectExaltEx?: number;
  sinistralExaltEx?: number;
  dextralExaltEx?: number;
  greaterExaltOmenEx?: number;
  whittlingEx?: number;
  chaosEx?: number;
  greaterChaosEx?: number;
  perfectChaosEx?: number;
  catalysingEx?: number;
  sinistralAnnulEx?: number;
  dextralAnnulEx?: number;
  annulEx?: number;
  greaterEssenceEx?: number;
  perfectEssenceEx?: number;
  sinistralCrystallisationEx?: number;
  dextralCrystallisationEx?: number;
  forgemarkEx?: number;
  bloodvialEx?: number;
}

export interface ForgemarkConfig {
  enabled?: boolean;
  /** Probability that locked hit mods survive a Bloodvial reroll (default 1.0, provisional for 1.0 patch day). */
  preserveLockedProb?: number;
  /** Minimum target hits required before locking is considered non-premature (default 2). */
  minTargetsBeforeLock?: number;
}

export interface CraftPlanInput {
  pool: ModPoolSpec;
  ilvl: number;
  targets: string[];
  buy_exalted?: number | null;
  prices?: CraftPrices | Record<string, number>;
  sims?: number;
  seed?: number;
  includeEssences?: boolean;
  includeForgemarks?: boolean;
  forgemarkConfig?: ForgemarkConfig;
  serleTriumph?: boolean;
  astridCreativityEnabled?: boolean;
  essenceTargetIndices?: number[];
  /** Optional partial-hit / off-meta resale value in ex (defaults to 0). */
  partialHitResaleEx?: number;
  /** Optional 3-to-1 Reforging Bench recovery settings (defaults to enabled on non-fractured starts). */
  restart3To1?: { enabled?: boolean; recycleRate?: number; vendorFeeEx?: number };
  /** Enable Flux sibling resistance swaps (default true). */
  includeFlux?: boolean;
  /** Allow Void Flux elemental -> Chaos swaps (default false). */
  includeVoidFlux?: boolean;
  /** Enable active Fracturing Orb transitions at >= 4 non-Desecrated mods (default true). */
  includeFracturingOrb?: boolean;
  /** Enable Desecrate + Omen of Light loops in SSP MDP (default true). */
  includeDesecrate?: boolean;
}

export interface CraftPlanResult {
  base: string;
  ilvl: number;
  targets: string[];
  recommended_strategy: string;
  steps: CraftPlanStep[];
  expected_cost_exalted: number;
  p10_exalted: number;
  /** Monte Carlo standard error of the simulated cost distribution (ex). Same input/seed returns the same value. */
  monte_carlo_standard_error_ex?: number;
  p50_exalted: number;
  p80_exalted: number;
  p95_exalted: number;
  buy_exalted: number | null;
  bailout_exalted: number;
  trade_vs_craft: "CRAFT" | "BUY" | "BORDERLINE" | "UNPRICED";
  sims: number;
  provenance: string;
  prices_used?: Record<string, number>;
  solver?: "ssp_mdp" | "heuristic";
  sunk_cost_restart_ex?: number;
  mechanics_used?: string[];
  provisional_notes?: string[];
}

export interface MidCraftResult {
  item: ParsedPoe2Item;
  open_prefixes: number;
  open_suffixes: number;
  rare_open_prefixes?: number;
  rare_open_suffixes?: number;
  matched_targets: string[];
  missing_targets: string[];
  recommended_action: string;
  collateral_risk: string;
  next_step_hit_prob: number;
  expected_remaining_exalted: number;
  raw_per_hit_ev_ex?: number;
  cost_metric_note?: string;
  bailout_exalted: number | null;
  whittling_target?: { line: string; ilvl: number; side: AffixSide; is_keeper: boolean } | null;
  strategic_notes?: string[];
  alternatives: Array<{ action: string; hit_prob: number; cost_exalted: number; risk: string }>;
}

export interface RegexClauseResult {
  kind: "include" | "exclude" | "numeric";
  label: string;
  pattern: string;
  formatted: string;
  negated: boolean;
  matched_mods: string[];
}

export interface CompiledRegexResult {
  patch: string;
  domain: string;
  regex: string;
  char_length: number;
  max_chars: number;
  within_client_limit: boolean;
  clauses: RegexClauseResult[];
  false_positives: number;
  false_negatives: number;
  omitted_clauses: string[];
  warnings: string[];
}

export interface MechanicEntry {
  id: string;
  topic: string;
  category: string;
  patch: string;
  summary: string;
  rules: string[];
  poe1Traps: string[];
  keywords: string[];
  /** Alternate names, key items, fragments and drops that resolve to this entry. */
  aliases?: string[];
  /** Links to other entries; `via` is a short explanation shown with linked results. */
  related?: Array<{ id: string; via: string }>;
  /** Source URLs for the facts in this entry. */
  sources?: string[];
  /** Set when sources disagree. */
  caveat?: string;
}
