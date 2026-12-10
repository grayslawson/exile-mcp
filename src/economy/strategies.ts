export interface BossDropSpec {
  item: string;
  dropRate: number; // 0..1
  defaultPriceEx: number;
}

export interface BossSpec {
  id: string;
  name: string;
  entryItem: string;
  defaultEntryEx: number;
  drops: BossDropSpec[];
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
      { item: "Beetlebite", dropRate: 0.35, defaultPriceEx: 45 },
    ],
  },
  {
    id: "trialmaster",
    name: "The Trialmaster (Trial of Chaos)",
    entryItem: "3x Fate Fragments",
    defaultEntryEx: 180,
    drops: [
      { item: "Adorned", dropRate: 0.06, defaultPriceEx: 2200 },
      { item: "Mahuxotl's Machination", dropRate: 0.14, defaultPriceEx: 450 },
      { item: "Glimpse of Chaos", dropRate: 0.25, defaultPriceEx: 110 },
    ],
  },
];

export interface BossEvRow {
  boss: string;
  entry_item: string;
  entry_cost_ex: number;
  expected_return_ex: number;
  expected_profit_ex: number;
  roi_pct: number;
  top_chase: string;
}

/**
 * Computes expected value (EV) and ROI for PoE2 Pinnacle bosses using live market prices (with defaults).
 */
export function computeBossEv(priceOverrides: Record<string, number> = {}): { bosses: BossEvRow[] } {
  const lookup = (name: string, fallback: number) => {
    const lc = name.toLowerCase();
    for (const [k, v] of Object.entries(priceOverrides)) {
      if (k.toLowerCase() === lc && Number.isFinite(v) && v > 0) return v;
    }
    return fallback;
  };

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
    return {
      boss: b.name,
      entry_item: b.entryItem,
      entry_cost_ex: Math.round(entry),
      expected_return_ex: Math.round(ev),
      expected_profit_ex: Math.round(profit),
      roi_pct: Math.round(roi * 10) / 10,
      top_chase: topChase,
    };
  }).sort((a, b) => b.expected_profit_ex - a.expected_profit_ex);

  return { bosses };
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
    summary: "Zero-investment raw currency, ilvl 81+ crafting bases, and Logbooks with liquid Currency Exchange exits.",
  },
  {
    id: "essence-strongbox-alch-go",
    name: "Essence + Strongbox Alch-and-Go Waystones",
    stage: "league_start",
    budget: "low",
    atlasPointsNeeded: 25,
    mechanics: ["Essence", "Strongboxes", "Waystone Sustain"],
    bestBuilds: ["Any league starter", "Melee", "Casters"],
    estDivPerHour: "2 – 3.5 div/hr",
    summary: "Fast early-Atlas Essence and Research/Arcanist Strongbox farming for instant Greater Essence liquidity on Alva's Exchange.",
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
    summary: "Zero-Atlas-point farming for high-demand Soul Cores, Time-Lost Jewels, and Sanctum relics on Day 1–3.",
  },
  {
    id: "breach-delirium-packsize",
    name: "Breach + Delirium High Pack-Size T15/T16",
    stage: "mid",
    budget: "mid",
    atlasPointsNeeded: 55,
    mechanics: ["Breach", "Delirium", "Waystone Quant"],
    bestBuilds: ["Deadeye", "Assassin", "Stormweaver", "Clear-speed mappers"],
    estDivPerHour: "5 – 9 div/hr",
    summary: "Stack Breach Precursor Tablets + Distilled Paranoia/Greed for dense Splinter, Breach Ring, and raw Divine drops.",
  },
  {
    id: "ritual-omen-hunting",
    name: "Ritual Omen & Audience with the King",
    stage: "mid",
    budget: "mid",
    atlasPointsNeeded: 60,
    mechanics: ["Ritual", "Deferred Omens"],
    bestBuilds: ["Tanky", "ES/CI", "Minions", "Totem Shaman"],
    estDivPerHour: "6 – 11 div/hr",
    summary: "High-variance jackpot farming targeting Omen of Whittling, Sinistral/Dextral Exaltation, and King Audiences.",
  },
  {
    id: "conquerors-fortress-pinnacle",
    name: "1.0 Conquerors Fortress Siege & Pinnacle Boss Rush",
    stage: "endgame",
    budget: "high",
    atlasPointsNeeded: 75,
    mechanics: ["Conquerors of Wraeclast", "Pinnacle Bosses", "Lineage Supports"],
    bestBuilds: ["High single-target", "Boss killers"],
    estDivPerHour: "8 – 16 div/hr",
    summary: "Full 75-point Core Atlas boss-rush farming Lineage Support Gems, Crisis Fragments, and chase uniques.",
  },
];

export function rankFarmingStrategies(opts: { stage?: string; budget?: string } = {}): { strategies: FarmingStrategy[] } {
  const stage = opts.stage?.toLowerCase();
  const budget = opts.budget?.toLowerCase();
  const list = [...POE2_FARMING_STRATEGIES].filter((s) =>
    (!stage || s.stage === stage) && (!budget || s.budget === budget),
  );
  return { strategies: list.length ? list : [...POE2_FARMING_STRATEGIES] };
}
