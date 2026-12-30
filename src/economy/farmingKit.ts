import { compilePoe2Regex } from "../regex/compiler.js";
import {
  buildTrade2SearchUrl,
  DEFAULT_POE2_LEAGUE,
  resolveTradeLeague,
  type Trade2SearchParams,
} from "../trade/url.js";
import { POE2_FARMING_STRATEGIES, type FarmingStrategy } from "./strategies.js";
import {
  CASTLE_WAYSTONE_REWARD_SCALING_DISCLOSURE,
  CASTLE_WAYSTONE_REWARD_SCALING_STATUS,
  CASTLE_WAYSTONE_TIER_SCALING_1_0,
  STRONGHOLD_SUPPLIES_PRIORITY_1_0,
} from "../data/conquerors-1.0.js";
import {
  FARMING_HUB_URL,
  matchFarmingWebsiteGuides,
  toWebsiteGuideCompact,
  type WebsiteGuideCompact,
} from "../mcp/websiteGuides.js";

export type FarmingKitPresetId =
  | "abyss_low"
  | "abyss_mid"
  | "abyss_high"
  | "breach"
  | "ritual"
  | "delirium";

export interface GenerateFarmingKitInput {
  /** Built-in preset id or freeform alias (e.g. "abyss low", "ulaman", "depths"). */
  strategy: FarmingKitPresetId | (string & {});
  /** Trade2 league name or alias (defaults to "Conquerors of Wraeclast"). */
  league?: string;
  /** Waystone hazards to exclude from both the Trade2 URL and rolling regex. */
  avoid_hazards?: string[];
  /** Minimum Waystone tier (defaults to 16). */
  min_waystone_tier?: number;
  /** Minimum Monster Rarity % on Waystones (defaults to 30; pass 0 to omit). */
  min_monster_rarity?: number;
  /** Minimum explicit modifier count on Waystones (defaults to 6). */
  min_modifiers?: number;
  /** Filter for corrupted Waystones (defaults to true). */
  corrupted_waystones?: boolean;
}

export interface FarmingKitCastleTierRow {
  tier: number;
  monster_level: number;
  confirmed_effect: string;
}

export interface FarmingKitConquerorsBlock {
  /** Castle Treasury Reforging / Castle Warlord / Siege reward scaling by Waystone tier is unconfirmed in 1.0.0/1.0.0c. */
  castle_waystone_reward_scaling: typeof CASTLE_WAYSTONE_REWARD_SCALING_STATUS;
  castle_waystone_disclosure: string;
  castle_waystone_tiers: FarmingKitCastleTierRow[];
  stronghold_supplies_priority: string[];
}

export interface FarmingKitResult {
  preset: FarmingKitPresetId;
  title: string;
  league: string;
  master: string;
  biomes: string[];
  atlas_notes: string[];
  tablet_notes: string[];
  tablet_trade_url: string;
  waystone_trade_url: string;
  waystone_regex: string;
  checklist: string[];
  conquerors: FarmingKitConquerorsBlock;
  website_guide?: WebsiteGuideCompact;
}

interface FarmingKitPresetSpec {
  id: FarmingKitPresetId;
  title: string;
  master: string;
  biomes: string[];
  strategyRefId?: string;
  defaultMinMonsterRarity: number;
  tabletParams: (league: string) => Trade2SearchParams;
  atlasNotes: string[];
  tabletNotes: string[];
  checklist: string[];
}

const DEFAULT_AVOID_HAZARDS: readonly string[] = [
  "temp chains",
  "enfeeble",
  "monster ailment threshold",
];

const STRATEGY_BY_ID = new Map<string, FarmingStrategy>(
  POE2_FARMING_STRATEGIES.map((s) => [s.id, s]),
);

function findStrategyEstDivPerHour(id?: string): string | undefined {
  if (!id) return undefined;
  return STRATEGY_BY_ID.get(id)?.estDivPerHour;
}

const PRESET_SPECS: Record<FarmingKitPresetId, FarmingKitPresetSpec> = {
  abyss_low: {
    id: "abyss_low",
    title: "Low-Budget Abyssal Depths Rush",
    master: "Doryani",
    biomes: ["Desert", "Forest", "Grass"],
    defaultMinMonsterRarity: 30,
    tabletParams: (league) => ({
      league,
      base_type: "Abyss Tablet",
      stats: [{ text: "abyssal depths", min: 18 }],
    }),
    atlasNotes: [
      "Master: Doryani for steady low-investment Abyss progression and Waystone sustain.",
      "Path through Desert, Forest, and Grass biomes to chain fast layouts.",
      "Prioritise Ulaman lineage, Monster Effectiveness, Omen chance, and Rogue Exile nodes.",
    ],
    tabletNotes: [
      "Socket 3x Abyss Tablet with at least 18% increased chance for Abysses in Map to lead to an Abyssal Depths.",
      "Roll secondary mods for additional Abysses, increased Monsters from Abysses, or Monster Effectiveness.",
    ],
    checklist: [
      "Assign Doryani and aim for connected Desert, Forest, or Grass nodes.",
      "Buy 3x Abyss Tablet via the tablet search link (18%+ Abyssal Depths chance).",
      "Buy or roll 6-mod T16 corrupted Waystones via the Waystone search link or regex.",
      "Prioritise Ulaman encounters, Effectiveness, Omens, and Rogue Exiles on the Atlas.",
      "Convert spare Omens and liquid drops to div or ex on the Currency Exchange.",
    ],
  },
  abyss_mid: {
    id: "abyss_mid",
    title: "Mid-Budget Cleansed Fracturing Orb & Omen Farm",
    master: "Jado",
    biomes: ["Cleansed Areas"],
    defaultMinMonsterRarity: 30,
    tabletParams: (league) => ({
      league,
      base_type: "Abyss Tablet",
      stats: [{ text: "abyssal depths", min: 18 }],
    }),
    atlasNotes: [
      "Master: Jado for Cleansed Area payouts and Ornate Strongbox synergy.",
      "Focus exclusively on Cleansed Areas to maximise Fracturing Orb and Omen drop tables.",
      "Remember that Amanamu's Void Omens are no longer 100% guaranteed in 1.0.0 and scale with quantity.",
    ],
    tabletNotes: [
      "Run Abyss Tablets with Abyssal Depths (18%+), Rare Monsters, and Monster Rarity rolls.",
      "Prioritise Rare Monster count and Monster Rarity alongside Depths chance for Fracturing Orb value.",
    ],
    checklist: [
      "Assign Jado and locate a cluster of Cleansed Areas before slotting tablets.",
      "Buy Abyss Tablets with 18%+ Abyssal Depths plus Rare Monsters and Monster Rarity.",
      "Prepare juiced 6-mod T16 corrupted Waystones filtered with the hazard-free regex.",
      "Clear every Abyssal Depths and Ornate Strongbox inside Cleansed Areas.",
      "Price Fracturing Orbs and rare Omens in div terms before listing on trade.",
    ],
  },
  abyss_high: {
    id: "abyss_high",
    title: "High-Budget Unforeseen Consequences City Farm",
    master: "Hilda",
    biomes: ["Cities"],
    defaultMinMonsterRarity: 30,
    tabletParams: (league) => ({
      league,
      unique_name: "Unforeseen Consequences",
    }),
    atlasNotes: [
      "Master: Hilda for the +32% 4-tablet-type bonus inside dense City layouts.",
      "Target Cities only so monster density and tablet multipliers compound cleanly.",
      "Keep Boss Fragments on Waystone-chance rolls rather than Tablet Waystone-chance modifiers.",
    ],
    tabletNotes: [
      "Slot 1x Unforeseen Consequences paired with 3x different non-Abyss tablets.",
      "Look for +1 Rogue Exile plus Monster Rarity or Monster Effectiveness on the 3 non-Abyss tablets.",
      "Keep all 4 tablet slots on distinct types to activate Hilda's +32% bonus.",
    ],
    checklist: [
      "Assign Hilda and path straight to high-density City nodes.",
      "Pick up 1x Unforeseen Consequences via the tablet search link.",
      "Add 3x different non-Abyss tablets with +1 Rogue Exile and Rarity or Effectiveness.",
      "Stock juiced 6-mod T16 corrupted Waystones using the Waystone link and regex.",
      "Liquidate high-value Omens and raw drops on the Currency Exchange in div.",
    ],
  },
  breach: {
    id: "breach",
    title: "Breach Pinnacle Splinter & Density Farm",
    master: "Doryani",
    biomes: ["Desert", "Grass", "Open Layouts"],
    strategyRefId: "breach-delirium-packsize",
    defaultMinMonsterRarity: 30,
    tabletParams: (league) => ({
      league,
      base_type: "Breach Tablet",
    }),
    atlasNotes: [
      "Breach League Pinnacle Boss (Xesht) awards 3 Atlas Passive Points per defeat in 1.0.0.",
      "Boss Fragments do not scale with Tablet Waystone-chance modifiers; invest tablet slots in Breach density and pack size.",
      `Benchmark range from repo strategy table: ${findStrategyEstDivPerHour("breach-delirium-packsize") ?? "5 - 9 div/hr"}.`,
    ],
    tabletNotes: [
      "Run Breach Precursor Tablets rolled for Breaches have increased Pack Size and additional Breaches.",
      "Pair with Monster Effectiveness or Item Rarity rolls on open layouts to maximise splinter pickup per minute.",
    ],
    checklist: [
      "Pick open layouts (Desert, Grass, or wide corridors) so Breaches do not clip on walls.",
      "Buy Breach Precursor Tablets with pack size and Breach density rolls.",
      "Roll or buy 6-mod T16 corrupted Waystones avoiding your selected hazards.",
      "Loot Breach Splinters and Breach Rings promptly before moving to the next pack.",
      "Sell Breachstones and spare rings in div or ex on the Currency Exchange.",
    ],
  },
  ritual: {
    id: "ritual",
    title: "Ritual Omen & An Audience with the King Farm",
    master: "Jado",
    biomes: ["Cleansed Areas", "Cities", "High-Density Layouts"],
    strategyRefId: "ritual-omen-hunting",
    defaultMinMonsterRarity: 30,
    tabletParams: (league) => ({
      league,
      base_type: "Ritual Tablet",
    }),
    atlasNotes: [
      "Defeating The King in the Mists grants 3 Ritual Atlas Passive Points in 1.0.0.",
      "Omen of Chaotic Rarity, Quantity, Monsters, and Effectiveness were removed in 1.0.0 and no longer appear.",
      "Amanamu's Void Omens are no longer 100% guaranteed and scale with quantity modifiers.",
      `Benchmark range from repo strategy table: ${findStrategyEstDivPerHour("ritual-omen-hunting") ?? "6 - 11 div/hr"}.`,
    ],
    tabletNotes: [
      "Buy Ritual Precursor Tablets with increased chance for Ritual Favours to be Omens.",
      "Stack reduced Tribute cost for Deferring Favours and free reroll chance to chase An Audience with the King and Omen of Whittling.",
    ],
    checklist: [
      "Pick dense layouts so every Ritual Altar fills Tribute quickly without wasted backtracking.",
      "Buy Ritual Precursor Tablets with Omen favour chance and cheaper deferrals.",
      "Load 6-mod T16 corrupted Waystones filtered through the hazard-free regex.",
      "Always check Favours after each altar and defer Omen of Whittling or An Audience with the King.",
      "Ignore removed Chaotic Ritual Omens when tracking chase drops and price wins in div.",
    ],
  },
  delirium: {
    id: "delirium",
    title: "Delirium Simulacrum Splinter & Liquid Emotion Farm",
    master: "Hilda",
    biomes: ["Desert", "Open Layouts", "Cities"],
    strategyRefId: "breach-delirium-packsize",
    defaultMinMonsterRarity: 30,
    tabletParams: (league) => ({
      league,
      base_type: "Delirium Tablet",
    }),
    atlasNotes: [
      "Simulacrum Splinters now drop mid-encounter in 1.0.0 instead of waiting until the fog ends.",
      "Delirium League Pinnacle Boss awards 3 Atlas Passive Points per defeat in 1.0.0.",
      `Benchmark range from repo strategy table: ${findStrategyEstDivPerHour("breach-delirium-packsize") ?? "5 - 9 div/hr"}.`,
    ],
    tabletNotes: [
      "Buy Delirium Precursor Tablets with slower Delirium Fog dissipation and extra pack size.",
      "Pair with Pack Size or Monster Rarity rolls to raise Simulacrum Splinter and Liquid Emotion output per map.",
    ],
    checklist: [
      "Choose linear or open layouts so Delirium Fog reaches the boss and distant rares.",
      "Buy Delirium Precursor Tablets with slower fog dissipation and density modifiers.",
      "Stock 6-mod T16 corrupted Waystones using the Waystone link and regex.",
      "Loot Simulacrum Splinters and Liquid Emotions mid-encounter as you clear forward.",
      "Batch-sell Liquid Emotions and Simulacrum Splinters on the Currency Exchange for div.",
    ],
  },
};

const PRESET_ALIASES: Record<string, FarmingKitPresetId> = {
  abyss_low: "abyss_low",
  "abyss low": "abyss_low",
  "abyss-low": "abyss_low",
  low_abyss: "abyss_low",
  "low abyss": "abyss_low",
  "low-budget abyss": "abyss_low",
  depths: "abyss_low",
  "abyssal depths": "abyss_low",
  ulaman: "abyss_low",
  doryani: "abyss_low",
  abyss_mid: "abyss_mid",
  "abyss mid": "abyss_mid",
  "abyss-mid": "abyss_mid",
  mid_abyss: "abyss_mid",
  "mid abyss": "abyss_mid",
  cleansed: "abyss_mid",
  "cleansed areas": "abyss_mid",
  jado: "abyss_mid",
  fracturing: "abyss_mid",
  "fracturing orb": "abyss_mid",
  abyss_high: "abyss_high",
  "abyss high": "abyss_high",
  "abyss-high": "abyss_high",
  high_abyss: "abyss_high",
  "high abyss": "abyss_high",
  unforeseen: "abyss_high",
  "unforeseen consequences": "abyss_high",
  hilda: "abyss_high",
  city: "abyss_high",
  cities: "abyss_high",
  "4 tablet": "abyss_high",
  "4-tablet": "abyss_high",
  breach: "breach",
  xesht: "breach",
  breachstone: "breach",
  "breach splinter": "breach",
  "breach splinters": "breach",
  ritual: "ritual",
  audience: "ritual",
  "audience with the king": "ritual",
  "an audience with the king": "ritual",
  "king in the mists": "ritual",
  omen: "ritual",
  omens: "ritual",
  delirium: "delirium",
  simulacrum: "delirium",
  "simulacrum splinter": "delirium",
  "simulacrum splinters": "delirium",
  "liquid emotion": "delirium",
  "liquid emotions": "delirium",
};

function resolveFarmingKitPreset(raw: string): FarmingKitPresetId {
  const normalized = raw.trim().toLowerCase().replace(/\s+/g, " ");
  const exact = PRESET_ALIASES[normalized] ?? PRESET_ALIASES[normalized.replace(/[-\s]+/g, "_")];
  if (exact) return exact;

  if (normalized.includes("unforeseen") || normalized.includes("hilda") || normalized.includes("city")) {
    return "abyss_high";
  }
  if (normalized.includes("cleansed") || normalized.includes("jado") || normalized.includes("fractur")) {
    return "abyss_mid";
  }
  if (normalized.includes("abyss") || normalized.includes("ulaman") || normalized.includes("depth")) {
    return normalized.includes("high")
      ? "abyss_high"
      : normalized.includes("mid")
        ? "abyss_mid"
        : "abyss_low";
  }
  if (normalized.includes("breach") || normalized.includes("xesht")) return "breach";
  if (normalized.includes("ritual") || normalized.includes("audience") || normalized.includes("king")) return "ritual";
  if (normalized.includes("delir") || normalized.includes("simulac") || normalized.includes("emotion")) return "delirium";

  throw new Error(
    `Unknown farming kit strategy "${raw}". Supported presets: ${Object.keys(PRESET_SPECS).join(", ")}.`,
  );
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function compileKitWaystoneRegex(
  avoidHazards: string[],
  minWaystoneTier: number,
  corruptedWaystones: boolean,
): string {
  const maxChars = 50;
  const baseExcludeOnly = compilePoe2Regex({
    domain: "waystone",
    exclude: avoidHazards,
    poe2_re_compatible: true,
    optimize_tokens: true,
    max_chars: maxChars,
  });

  const withFilters = compilePoe2Regex({
    domain: "waystone",
    exclude: avoidHazards,
    min_tier: minWaystoneTier,
    corrupted: corruptedWaystones ? true : undefined,
    uncorrupted: corruptedWaystones ? undefined : true,
    poe2_re_compatible: true,
    optimize_tokens: true,
    max_chars: maxChars,
  });
  if (
    withFilters.regex.length <= maxChars &&
    withFilters.false_positives === 0 &&
    withFilters.omitted_clauses.length === 0
  ) {
    return withFilters.regex;
  }

  // Drop optional corrupted token before dropping tier or ever evicting `!` hazards.
  const withTierOnly = compilePoe2Regex({
    domain: "waystone",
    exclude: avoidHazards,
    min_tier: minWaystoneTier,
    poe2_re_compatible: true,
    optimize_tokens: true,
    max_chars: maxChars,
  });
  if (
    withTierOnly.regex.length <= maxChars &&
    withTierOnly.false_positives === 0 &&
    withTierOnly.omitted_clauses.length === 0
  ) {
    return withTierOnly.regex;
  }

  return baseExcludeOnly.regex;
}

/**
 * Generates a deterministic PoE2 1.0 one-shot farming kit containing:
 * - Trade2 Tablet search URL
 * - Trade2 Waystone search URL (map filters, modifier count, hazard exclusions)
 * - In-game Waystone rolling regex (<= 50 chars, 0 false positives)
 * - Atlas, biome, master, and player-natural checklist
 */
export function generateFarmingKit(input: GenerateFarmingKitInput): FarmingKitResult {
  const presetId = resolveFarmingKitPreset(input.strategy);
  const spec = PRESET_SPECS[presetId];
  const league = resolveTradeLeague(input.league, DEFAULT_POE2_LEAGUE);
  const avoidHazards = input.avoid_hazards
    ? input.avoid_hazards.map((h) => h.trim()).filter(Boolean)
    : [...DEFAULT_AVOID_HAZARDS];
  const minWaystoneTier = clampInt(input.min_waystone_tier, 16, 1, 16);
  const minModifiers = clampInt(input.min_modifiers, 6, 1, 8);
  const corruptedWaystones = input.corrupted_waystones ?? true;
  const minMonsterRarity =
    input.min_monster_rarity === undefined
      ? spec.defaultMinMonsterRarity
      : Number.isFinite(input.min_monster_rarity) && input.min_monster_rarity > 0
        ? Math.floor(input.min_monster_rarity)
        : undefined;

  const tabletTrade = buildTrade2SearchUrl(spec.tabletParams(league));
  const waystoneTrade = buildTrade2SearchUrl({
    league,
    category: "map.waystone",
    min_waystone_tier: minWaystoneTier,
    ...(minMonsterRarity !== undefined ? { min_monster_rarity: minMonsterRarity } : {}),
    min_modifiers: minModifiers,
    corrupted: corruptedWaystones,
    exclude_stats: avoidHazards,
  });

  const waystoneRegex = compileKitWaystoneRegex(
    avoidHazards,
    minWaystoneTier,
    corruptedWaystones,
  );

  const matchedGuide = matchFarmingWebsiteGuides([spec.id, spec.title], 1)[0];

  return {
    preset: spec.id,
    title: spec.title,
    league,
    master: spec.master,
    biomes: [...spec.biomes],
    atlas_notes: [...spec.atlasNotes],
    tablet_notes: [...spec.tabletNotes],
    tablet_trade_url: tabletTrade.url,
    waystone_trade_url: waystoneTrade.url,
    waystone_regex: waystoneRegex,
    checklist: [...spec.checklist],
    conquerors: {
      castle_waystone_reward_scaling: CASTLE_WAYSTONE_REWARD_SCALING_STATUS,
      castle_waystone_disclosure: CASTLE_WAYSTONE_REWARD_SCALING_DISCLOSURE,
      castle_waystone_tiers: CASTLE_WAYSTONE_TIER_SCALING_1_0.map((row) => ({
        tier: row.tier,
        monster_level: row.areaLevel,
        confirmed_effect: row.confirmedEffect,
      })),
      stronghold_supplies_priority: STRONGHOLD_SUPPLIES_PRIORITY_1_0.map(
        (step) => `${step.order}. ${step.action} — ${step.detail}`,
      ),
    },
    ...(matchedGuide ? { website_guide: toWebsiteGuideCompact(matchedGuide, FARMING_HUB_URL) } : {}),
  };
}
