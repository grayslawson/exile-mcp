import { DEFAULT_EX_PER_CHAOS, DEFAULT_EX_PER_DIV } from "./divineRate.js";
import {
  loadBundledFarmingPack,
  searchIndexedFarmingStrategies,
  type FarmingAntiRecommendation,
  type IndexedFarmingSource,
  type IndexedFarmingStrategy,
} from "../data/farmingStrategies.js";

const chaosToEx = (chaos: number): number => Math.round(chaos * DEFAULT_EX_PER_CHAOS * 100) / 100;
const divToEx = (div: number): number => Math.round(div * DEFAULT_EX_PER_DIV);

export interface BossDropSpec {
  item: string;
  dropRate: number; // 0..1
  defaultPriceEx: number;
  /** Present when the dated source snapshot quoted this drop in Chaos Orbs: defaultPriceEx = chaosPrice * DEFAULT_EX_PER_CHAOS. */
  chaosPrice?: number;
}

export interface BossSpec {
  id: string;
  name: string;
  entryItem: string;
  defaultEntryEx: number;
  drops: BossDropSpec[];
  /** Set when drop rates come from a recorded community sample instead of provisional estimates. */
  provenance?: "community_sample_100_runs";
  sourceUrl?: string;
  /** ISO date the community page's Current Value price column was read; absent = provisional pre-launch defaults. */
  pricesAsOf?: string;
}

export const POE2_PINNACLE_BOSSES: readonly BossSpec[] = [
  {
    id: "arbiter",
    name: "The Arbiter of Ash",
    entryItem: "Crisis Fragment Set (3x)",
    defaultEntryEx: 420,
    drops: [
      { item: "Morior Invictus", dropRate: 0.14, defaultPriceEx: 950 },
      { item: "Sine Aequo", dropRate: 0.22, defaultPriceEx: 180 },
      { item: "Ab Aeterno", dropRate: 0.28, defaultPriceEx: 90 },
      { item: "Solus Ipse", dropRate: 0.18, defaultPriceEx: 240 },
    ],
  },
  {
    id: "xesht",
    name: "Xesht, We That Are One (Breach)",
    entryItem: "Breachstone",
    defaultEntryEx: 140,
    drops: [
      { item: "Hand of Wisdom and Action", dropRate: 0.08, defaultPriceEx: 1100 },
      { item: "Beyond Reach", dropRate: 0.22, defaultPriceEx: 70 },
      { item: "Choir of the Storm", dropRate: 0.18, defaultPriceEx: 160 },
      { item: "Controlled Metamorphosis", dropRate: 0.05, defaultPriceEx: 650 },
    ],
  },
  {
    id: "king_in_the_mists",
    name: "The King in the Mists (Ritual)",
    entryItem: "An Audience with the King",
    defaultEntryEx: 650,
    drops: [
      { item: "Ingenuity", dropRate: 0.16, defaultPriceEx: 3200 },
      { item: "From Nothing", dropRate: 0.14, defaultPriceEx: 900 },
    ],
  },
  {
    // Drop rates = counts per 100 recorded empowered runs (Farm of Exile). Grip of Kulemak (guaranteed ring) is
    // excluded on purpose: its value depends on the desecrated mods it rolls.
    // Default prices are the same page's "Current Value" column read 2026-12-22 (page written 12/3/2026):
    // div quotes at DEFAULT_EX_PER_DIV (266 ex/div, live 1.0.0c poe2scout rate) and chaos-only drops (Darkness
    // Enthroned, The Unborn Lich, Tecrod's Revenge) at DEFAULT_EX_PER_CHAOS (11.79 ex per Chaos Orb). They are a
    // dated snapshot, not a live quote: pass priceOverrides for current ROI.
    id: "kulemak",
    name: "Vessel of Kulemak (empowered)",
    entryItem: "Kulemak's Invitation",
    defaultEntryEx: divToEx(3.1),
    provenance: "community_sample_100_runs",
    sourceUrl: "https://farmofexile.com/poe2/article/vessel-of-kulemak-empowered",
    pricesAsOf: "2026-12-22",
    drops: [
      { item: "Ancient Jawbone", dropRate: 0.36, defaultPriceEx: divToEx(6.1) },
      { item: "Ancient Rib", dropRate: 0.35, defaultPriceEx: divToEx(2.2) },
      { item: "Ancient Collarbone", dropRate: 0.29, defaultPriceEx: divToEx(2.7) },
      { item: "Divine Orb", dropRate: 0.16, defaultPriceEx: DEFAULT_EX_PER_DIV },
      { item: "Darkness Enthroned", dropRate: 0.59, defaultPriceEx: chaosToEx(0.3), chaosPrice: 0.3 },
      { item: "The Unborn Lich", dropRate: 0.38, defaultPriceEx: chaosToEx(0.1), chaosPrice: 0.1 },
      { item: "Undying Hate", dropRate: 0.03, defaultPriceEx: divToEx(1.1) },
      { item: "Tecrod's Revenge", dropRate: 0.07, defaultPriceEx: chaosToEx(3.07), chaosPrice: 3.07 },
    ],
  },
  {
    id: "trialmaster",
    name: "The Trialmaster (Trial of Chaos)",
    entryItem: "3x Fate Fragments",
    defaultEntryEx: 180,
    drops: [
      { item: "The Adorned", dropRate: 0.06, defaultPriceEx: 2200 },
      { item: "Mahuxotl's Machination", dropRate: 0.14, defaultPriceEx: 450 },
      { item: "Glimpse of Chaos", dropRate: 0.25, defaultPriceEx: 110 },
    ],
  },
];

export type BossEvRowProvenance = "provisional_pre_launch_estimates" | "community_sample_100_runs";
export type BossEvProvenance = BossEvRowProvenance | "mixed_community_sample_and_provisional";

export interface BossEvRow {
  boss: string;
  entry_item: string;
  entry_cost_ex: number;
  expected_return_ex: number;
  expected_profit_ex: number;
  roi_pct: number;
  top_chase: string;
  provenance: BossEvRowProvenance;
  /** ISO date the row's default prices were read from the dated community snapshot; absent = provisional defaults. */
  prices_as_of?: string;
  source_url?: string;
}

export interface BossEvResult {
  patch: string;
  /** Aggregate of the per-row provenance values: one source if all rows agree, otherwise `mixed_community_sample_and_provisional`. */
  provenance: BossEvProvenance;
  /** Per-row provenance keyed by boss id (kulemak = community sample, the rest = provisional pre-launch estimates). */
  provenance_by_boss: Record<string, BossEvRowProvenance>;
  caveat: string;
  bosses: BossEvRow[];
}

/**
 * Computes expected value (EV) and ROI for PoE2 Pinnacle bosses using live market prices (with defaults).
 */
export function computeBossEv(priceOverrides: Record<string, number> = {}): BossEvResult {
  const lookup = (name: string, fallback: number) => {
    const lc = name.toLowerCase();
    for (const [k, v] of Object.entries(priceOverrides)) {
      if (k.toLowerCase() === lc && Number.isFinite(v) && v > 0) return v;
    }
    return fallback;
  };

  const provenanceByBoss: Record<string, BossEvRowProvenance> = {};
  const bosses: BossEvRow[] = POE2_PINNACLE_BOSSES.map((b) => {
    const entry = lookup(b.entryItem, b.defaultEntryEx);
    let ev = 0;
    let topChase = b.drops[0]?.item ?? "";
    let topContrib = -1;
    for (const d of b.drops) {
      const p = lookup(d.item, d.defaultPriceEx);
      const contrib = d.dropRate * p;
      ev += contrib;
      if (contrib > topContrib) {
        topContrib = contrib;
        topChase = `${d.item} (${Math.round(d.dropRate * 100)}% @ ~${Math.round(p)} ex)`;
      }
    }
    const profit = ev - entry;
    const roi = entry > 0 ? (profit / entry) * 100 : 0;
    const provenance: BossEvRowProvenance = b.provenance ?? "provisional_pre_launch_estimates";
    provenanceByBoss[b.id] = provenance;
    return {
      boss: b.name,
      entry_item: b.entryItem,
      entry_cost_ex: Math.round(entry),
      expected_return_ex: Math.round(ev),
      expected_profit_ex: Math.round(profit),
      roi_pct: Math.round(roi * 10) / 10,
      top_chase: topChase,
      provenance,
      ...(b.pricesAsOf ? { prices_as_of: b.pricesAsOf } : {}),
      ...(b.sourceUrl ? { source_url: b.sourceUrl } : {}),
    };
  }).sort((a, b) => b.expected_profit_ex - a.expected_profit_ex);

  const distinct = [...new Set(Object.values(provenanceByBoss))];
  const provenance: BossEvProvenance =
    distinct.length === 1 ? distinct[0]! : "mixed_community_sample_and_provisional";

  const caveat =
    "Per-row provenance: Vessel of Kulemak drop rates are a 100-run community sample (Farm of Exile) and its default prices are that page's Current Value column read 2026-12-22 (div quotes at 266 ex/div, Chaos Orb quotes at 11.79 ex/chaos); the other four pinnacle bosses still use provisional pre-launch drop rates and prices. Pass live priceOverrides from poe2scout for current ROI.";

  return {
    patch: "1.0.1",
    provenance,
    provenance_by_boss: provenanceByBoss,
    caveat,
    bosses,
  };
}

export interface FarmingStrategy {
  id: string;
  name: string;
  stage: "league_start" | "mid" | "endgame";
  budget: "low" | "mid" | "high";
  atlasPointsNeeded: number;
  mechanics: string[];
  bestBuilds: string[];
  estDivPerHour: string;
  summary: string;
  requirements: string[];
  tips: string[];
  /** Optional database metadata populated when served from `data/farming-1.0.json`. */
  source?: IndexedFarmingSource;
  url?: string | null;
  creator?: string | null;
  master?: string | null;
  biomes?: string[];
  entryCost?: string | null;
  profitDrivers?: string[];
  warnings?: string[];
  provenance?: IndexedFarmingStrategy["provenance"];
  estDivPerHourLow?: number | null;
  estDivPerHourHigh?: number | null;
  updatedAt?: string;
}

export const POE2_FARMING_STRATEGIES: readonly FarmingStrategy[] = [
  {
    id: "expedition-logbooks",
    name: "Expedition & Tujen/Rog Currency Rush",
    stage: "league_start",
    budget: "low",
    atlasPointsNeeded: 30,
    mechanics: ["Expedition", "Essence"],
    bestBuilds: ["Any starter", "DoT", "Minions"],
    estDivPerHour: "2.5 – 4.5 div/hr",
    summary:
      "Zero-investment raw currency, ilvl 81+ crafting bases, and Logbooks with liquid Currency Exchange exits; Expedition Atlas progression is unaffected by the 1.0.0 3-point League Pinnacle reduction.",
    requirements: [
      "30 Core Atlas points (toward the 75-point 1.0.0 Core Atlas)",
      "Low-budget league-starter clear",
      "Expedition Precursor Tablets / Logbooks",
    ],
    tips: [
      "Expedition is unaffected by the 1.0.0 League Pinnacle reduction (other League Pinnacle Bosses now award 3 Atlas Passive Points instead of 6).",
      "Dormant Burrowers in Sloughed Gully Grand Expeditions no longer have collision blocking paths, speeding up full Logbook clears.",
      "Sell liquid currency and Logbooks on the Currency Exchange for div early instead of holding spare ex.",
    ],
  },
  {
    id: "essence-strongbox-alch-go",
    name: "Essence + Strongbox Alch-and-Go Waystones",
    stage: "league_start",
    budget: "low",
    atlasPointsNeeded: 25,
    mechanics: ["Essence", "Strongboxes", "Doryani's Archaic Corruption", "Waystone Sustain"],
    bestBuilds: ["Any league starter", "Melee", "Casters"],
    estDivPerHour: "2 – 3.5 div/hr",
    summary:
      "Fast early-Atlas Essence and Ornate Strongbox farming powered by Doryani's Archaic Corruption (+13% double-corrupt Essences) and Essence of the Breach (+20% max quality fractured demand).",
    requirements: [
      "25 Core Atlas points (toward the 75-point 1.0.0 Core Atlas)",
      "Vaal Orbs for corrupting Essences",
      "Alch-and-go T1–T11 Waystones",
    ],
    tips: [
      "Take Doryani's Archaic Corruption for a 13% chance when corrupting Essences to corrupt them an additional time (applies to corrupting the Essence itself).",
      "Prioritise Essence of the Breach drops to supply +20% max quality fractured crafting demand (hard item quality cap is 50% in 1.0.0).",
      "Jado's Stolen Relics now spawns an Ornate Strongbox, so Intriguing Designs no longer disables it.",
    ],
  },
  {
    id: "trial-sekhemas-chaos-rush",
    name: "Trial of the Sekhemas / Chaos Soul Core & Jewel Rush",
    stage: "league_start",
    budget: "low",
    atlasPointsNeeded: 0,
    mechanics: ["Trial of the Sekhemas", "Trial of Chaos", "Soul Cores"],
    bestBuilds: ["High movement speed", "ES/Evasion", "Ranged"],
    estDivPerHour: "3 – 5 div/hr",
    summary:
      "Zero-Atlas-point farming for high-demand Soul Cores, Time-Lost Jewels, and Sanctum relics on day 1–3 before completing your 75-point Core Atlas.",
    requirements: [
      "0 Core Atlas points required",
      "Honour / Chaos mitigation and high movement speed",
      "Djinn Barya / Inscribed Ultimatum keys",
    ],
    tips: [
      "Farmable from day 1–3 with 0 Core Atlas points while working toward the 75-point Core Atlas.",
      "Rattlecage, the Earthbreaker in Trial of the Sekhemas drops an Uncut Spirit Gem on first defeat.",
    ],
  },
  {
    id: "breach-delirium-packsize",
    name: "Breach + Delirium High Pack-Size T15/T16",
    stage: "mid",
    budget: "mid",
    atlasPointsNeeded: 55,
    mechanics: ["Breach", "Delirium", "Simulacrum Splinters", "Waystone Quant"],
    bestBuilds: ["Deadeye", "Assassin", "Stormweaver", "Clear-speed mappers"],
    estDivPerHour: "5 – 9 div/hr",
    summary:
      "Stack Breach and Delirium Precursor Tablets on high Pack-Size Waystones for dense Breach Rings, raw div drops, Liquid Emotions, and Simulacrum Splinters that now drop mid-encounter.",
    requirements: [
      "55 Core Atlas points (75-point 1.0.0 Core Atlas)",
      "Breach + Delirium Precursor Tablets",
      "High clear-speed T15/T16 mapper",
    ],
    tips: [
      "Do not buy Liquid Emotions to instill Waystones — Waystone instilling was removed; Liquid Emotions are used on Rare Jewels or sold on the Currency Exchange.",
      "Simulacrum Splinter drops are no longer withheld until the end of Delirium encounters—loot Splinters mid-encounter as you clear.",
      "Breach and Delirium League Pinnacle Bosses now award 3 Atlas Passive Points per defeat (down from 6; Expedition unchanged).",
      "Boss Fragments no longer scale with Tablet Waystone-chance modifiers, so dedicate Tablet slots to Breach density and pack size.",
    ],
  },
  {
    id: "ritual-omen-hunting",
    name: "Ritual Omen & Audience with the King",
    stage: "mid",
    budget: "mid",
    atlasPointsNeeded: 60,
    mechanics: ["Ritual", "Deferred Omens", "Abyssal Omens"],
    bestBuilds: ["Tanky", "ES/CI", "Minions", "Totem Shaman"],
    estDivPerHour: "6 – 11 div/hr",
    summary:
      "High-variance jackpot farming targeting Omen of Whittling, Sinistral/Dextral Exaltation, and Audience with the King; adjusted for 1.0.0 removal of Chaotic Ritual Omens and non-guaranteed Amanamu's Void drops.",
    requirements: [
      "60 Core Atlas points (75-point 1.0.0 Core Atlas)",
      "Ritual / Abyss Precursor Tablets with quantity modifiers",
      "Tanky build able to clear dense Ritual altars without dying",
    ],
    tips: [
      "Omen of Chaotic Rarity, Omen of Chaotic Quantity, Omen of Chaotic Monsters, and Omen of Chaotic Effectiveness were removed in 1.0.0 and are no longer obtainable.",
      "Amanamu's Void Omens are no longer 100% guaranteed drops; all Abyssal Omens now have a lower base drop chance and scale with quantity modifiers.",
      "Defeating The King in the Mists grants 3 Ritual Atlas Passive Points (down from 6); Lament, Portent, and Absent amulets are weighted with Absent rarest.",
    ],
  },
  {
    id: "conquerors-fortress-pinnacle",
    name: "1.0 Conquerors Fortress Siege & Pinnacle Boss Rush",
    stage: "endgame",
    budget: "high",
    atlasPointsNeeded: 75,
    mechanics: ["Conquerors of Wraeclast", "Castle Sieges", "Treasury Reforging", "Atlas Commanders", "Pinnacle Bosses"],
    bestBuilds: ["High single-target", "Boss killers"],
    estDivPerHour: "8 – 16 div/hr",
    summary:
      "Full 75-point Core Atlas endgame loop combining 3-Faction Castle sieges (100+ Castles), Treasury fractured reforging, real-time Atlas Commanders, and Pinnacle Boss Fragment farming.",
    requirements: [
      "Full 75-point Core Atlas (3 points per League Pinnacle Boss; Expedition unchanged)",
      "High single-target boss killer + recruited Commander troops",
      "High Waystone-chance mods rolled on Waystones for Boss Fragment drops",
    ],
    tips: [
      "Boss Fragments (Ancient Crisis Fragment, Faded Crisis Fragment, Weathered Crisis Fragment, Origin Cradle, Origin Spark) scale with Waystone-chance mods on the Waystone itself—NOT Tablet Waystone-chance modifiers.",
      "Choose one of the 3 Factions to siege 100+ Castles for increased item rarity, special maps, Atlas launch points, and Castle Treasury fractured reforging materials; keep real-time Atlas Commanders clearing safe Waystones.",
      "Beware the 6 fail-on-death maps that cannot be repeated on death: The Jade Isles, Sacred Reservoir, Derelict Mansion, Sealed Vault, The Patriarch Halls, and The Matriarch Halls.",
      "The streamlined 1.0.0 Core Atlas requires 75 points for full allocation (typically finished alongside the Fortress Pinnacle boss), while League Pinnacle Bosses award 3 Atlas Passive Points (down from 6; Expedition unchanged).",
    ],
  },
  {
    id: "city-expedition-uncoveringexile",
    name: "City Expedition (Vaal & Ezomyte Cities + Grand Mirror Deli)",
    stage: "endgame",
    budget: "high",
    atlasPointsNeeded: 75,
    mechanics: ["Expedition", "Cities", "Delirium", "Grand Mirror", "Verisium Remnants"],
    bestBuilds: ["Very strong / high-investment endgame builds", "Meta clear + rare-killer builds"],
    estDivPerHour: "50 – 100+ div/hr",
    summary:
      "UncoveringExile's 1.0.1 City Expedition strategy [Community estimate]: Grand Mirror Delirium fog over Vaal or Ezomyte Cities, 3x Expedition Tablets (Surpassing additional Verisium Remnant) + 1x Irradiated Tablet under Hilda (or 4-tablet Doryani), and Gaining Traction remnant ordering for 50 - 100+ div/hr solo.",
    requirements: [
      "Full 75-point Core Atlas (Expedition progression unaffected by 1.0.0 3-point League Pinnacle reduction) + Nemesis Rising + Gaining Traction + Feeling Lucky?",
      "High-power endgame build capable of clearing the hardest City rare-monster content in the game",
      "Grand Mirrors spawned via boss rushing (or Delirium tablets with fracturing mirrors) placed on Vaal or Ezomyte Cities",
      "Liquid Verisium purchased from Farrow (trading regular Verisium) to reroll weak remnants",
    ],
    tips: [
      "Balance Monster Rarity, Monster Effectiveness, and Pack Size across your Waystone and Tablets — avoid stacking pure Effectiveness or pure Monster Rarity.",
      "Use Hilda on budget/3+1 setups (3x Expedition Tablets with Surpassing additional Verisium Remnant + 1x cheap Irradiated Tablet with +1 Map Mod / juice prefixes). Swap to Doryani only once you own high-end Expedition Tablets.",
      "Avoid Jado for City Expedition in 1.0: remnant reroll chance was removed, leaving only ~20% increased tablet effect (can low-roll to 1%) and +1 map mod.",
      "Target Vaal Cities (forest biome, ~48% increased rare monsters) first, then Ezomyte Cities (grass biome, ~20% effectiveness + pack size; pivot to Swamp Exalted Orb to Chaos Orb conversion only if chaos falls under 20 chaos per div). Faridun Cities are weakest after the desert nerf.",
      "Skip forcing 200% Delirium unless using very expensive tablets or skipping Surpassing remnant chance; just run your Expedition Tablets straight onto low-Deli fog.",
      "Remnant order with Gaining Traction: run the weaker expedition first and the better one second, EXCEPT when the better expedition has an early proliferating Opulent rune (run Opulent first since it already floods Monster Rarity). Save 5+ / 9-mod individual remnants for last when pathing allows.",
    ],
  },
];

const STAGE_ALIASES: Record<string, FarmingStrategy["stage"]> = {
  day1_3: "league_start",
  "day1-3": "league_start",
  early: "league_start",
  starter: "league_start",
  league_start: "league_start",
  "league-start": "league_start",
  week1_2: "mid",
  "week1-2": "mid",
  mid: "mid",
  midgame: "mid",
  mid_late: "endgame",
  "mid-late": "endgame",
  late: "endgame",
  endgame: "endgame",
};

const BUDGET_ALIASES: Record<string, FarmingStrategy["budget"]> = {
  low: "low",
  budget: "low",
  starter: "low",
  mid: "mid",
  medium: "mid",
  moderate: "mid",
  high: "high",
  endgame: "high",
  juiced: "high",
};

function normalizeStage(raw?: string): string | undefined {
  const key = raw?.trim().toLowerCase();
  if (!key) return undefined;
  return STAGE_ALIASES[key] ?? key;
}

function normalizeBudget(raw?: string): string | undefined {
  const key = raw?.trim().toLowerCase();
  if (!key) return undefined;
  return BUDGET_ALIASES[key] ?? key;
}

function mapIndexedToFarmingStrategy(s: IndexedFarmingStrategy): FarmingStrategy {
  return {
    id: s.id,
    name: s.title,
    stage: s.stage,
    budget: s.budget,
    atlasPointsNeeded: s.atlasPointsNeeded,
    mechanics: [...s.mechanics],
    bestBuilds: [...s.bestBuilds],
    estDivPerHour: s.estDivPerHour,
    summary: s.summary,
    requirements: [...s.requirements],
    tips: [...s.tips],
    source: s.source,
    url: s.url,
    creator: s.creator,
    master: s.master,
    biomes: [...s.biomes],
    entryCost: s.entryCost,
    profitDrivers: [...s.profitDrivers],
    warnings: [...s.warnings],
    provenance: s.provenance,
    estDivPerHourLow: s.estDivPerHourLow,
    estDivPerHourHigh: s.estDivPerHourHigh,
    updatedAt: s.updatedAt,
  };
}

export function rankFarmingStrategies(opts: {
  stage?: string;
  budget?: string;
  query?: string;
  mechanic?: string;
  source?: string;
} = {}): {
  strategies: FarmingStrategy[];
  antiRecommendations: FarmingAntiRecommendation[];
  databaseCount: number;
} {
  const pack = loadBundledFarmingPack();
  if (pack.strategies.length > 0) {
    const matched = searchIndexedFarmingStrategies({
      stage: opts.stage,
      budget: opts.budget,
      query: opts.query,
      mechanic: opts.mechanic,
      source: opts.source,
      limit: 50,
    });
    const finalRows = matched.length > 0 ? matched : searchIndexedFarmingStrategies({ limit: 50 });
    return {
      strategies: finalRows.map(mapIndexedToFarmingStrategy),
      antiRecommendations: [...pack.antiRecommendations],
      databaseCount: pack.strategies.length,
    };
  }

  const stage = normalizeStage(opts.stage);
  const budget = normalizeBudget(opts.budget);
  const list = [...POE2_FARMING_STRATEGIES].filter((s) =>
    (!stage || s.stage === stage) && (!budget || s.budget === budget),
  );
  return {
    strategies: list.length ? list : [...POE2_FARMING_STRATEGIES],
    antiRecommendations: [],
    databaseCount: POE2_FARMING_STRATEGIES.length,
  };
}
