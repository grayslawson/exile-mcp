import { resolveBundledModPool } from "../data/pools.js";
import { waystoneTierAreaLevel } from "../data/conquerors-1.0.js";
import { WAYSTONE_MODS, type WaystoneMod } from "../data/waystone-mods.js";
import { buildTrade2SearchUrl } from "../trade/url.js";
import type { ModPoolSpec, ParsedPoe2Item, TabletType } from "../types.js";
import { DEFAULT_EX_PER_DIV } from "./divineRate.js";
import { DEFAULT_LEAGUE_STAGE_EX_PER_DIV } from "./defaultPrices.js";
import type {
  LeaguePricingStage,
  MetaPricingContext,
  PricedModAssessment,
  PricingCalibrationProfile,
  ResistanceSummary,
  ZeroCompPriceEstimate,
} from "./pricing.js";

const ZERO_RES: ResistanceSummary = { fire: 0, cold: 0, lightning: 0, chaos: 0, elemental: 0, total: 0 };

const DEFAULT_TABLET_USES = 10;

const TABLET_BASE_FLOOR_DIV: Record<TabletType, number> = {
  ritual: 0.06,
  breach: 0.05,
  abyss: 0.05,
  delirium: 0.045,
  overseer: 0.04,
  expedition: 0.035,
  temple: 0.035,
  irradiated: 0.03,
  unique: 0.15,
};

const TABLET_POOL_NAME: Record<Exclude<TabletType, "unique">, string> = {
  abyss: "Abyss Tablet",
  breach: "Breach Tablet",
  delirium: "Delirium Tablet",
  expedition: "Expedition Tablet",
  irradiated: "Irradiated Tablet",
  overseer: "Overseer Tablet",
  ritual: "Ritual Tablet",
  temple: "Temple Tablet",
};

interface TabletModRule {
  key: string;
  pattern: RegExp;
  weight: number;
  range?: readonly [number, number];
  bucket: string;
  domain?: Exclude<TabletType, "unique"> | "universal";
  /** For multi-use / additive flat integer mods like "additional time" where each unit adds meaningful value. */
  scalePerUnit?: boolean;
}

/**
 * Domain-specific + universal PoE2 1.0 Tablet chase-mod weights.
 * Deliberately ignores the broken `tier: 1` flag on bundled tablet mod pools (every tablet mod is flagged T1).
 * Roll ranges match `data/mod-pools-1.0.json.gz`.
 */
export const TABLET_MOD_RULES: readonly TabletModRule[] = [
  // --- Ritual ---
  {
    key: "ritual_omen_chance",
    domain: "ritual",
    pattern: /Ritual Favours in Map have (\d+)% increased chance to be Omens/i,
    weight: 8.5,
    range: [35, 70],
    bucket: "ritual_chase",
  },
  {
    key: "ritual_additional_reroll",
    domain: "ritual",
    pattern: /Ritual Altars in Map allow rerolling Favours (?:an additional time|(\d+) additional times?)/i,
    weight: 7.5,
    range: [1, 3],
    bucket: "ritual_chase",
  },
  {
    key: "ritual_free_reroll",
    domain: "ritual",
    pattern: /Favours Rerolled at Ritual Altars in Map have (\d+)% chance to cost no Tribute/i,
    weight: 6.8,
    range: [3, 6],
    bucket: "ritual_chase",
  },
  {
    key: "ritual_reroll_cost",
    domain: "ritual",
    pattern: /Rerolling Favours at Ritual Altars in Map costs (\d+)% reduced Tribute/i,
    weight: 4.5,
    range: [20, 30],
    bucket: "ritual_utility",
  },
  {
    key: "ritual_tribute",
    domain: "ritual",
    pattern: /Monsters Sacrificed at Ritual Altars in Map grant (\d+)% increased Tribute/i,
    weight: 3.8,
    range: [18, 30],
    bucket: "ritual_utility",
  },
  {
    key: "ritual_defer_cost",
    domain: "ritual",
    pattern: /Deferring Favours at Ritual Altars in Map costs (\d+)% reduced Tribute/i,
    weight: 2.2,
    range: [20, 30],
    bucket: "ritual_utility",
  },
  {
    key: "ritual_defer_speed",
    domain: "ritual",
    pattern: /Favours Deferred at Ritual Altars in Map reappear (\d+)% sooner/i,
    weight: 2.0,
    range: [25, 40],
    bucket: "ritual_utility",
  },
  {
    key: "ritual_rare_monsters",
    domain: "ritual",
    pattern: /Revived Monsters from Ritual Altars in Map have (\d+)% increased chance to be Rare/i,
    weight: 2.0,
    range: [25, 40],
    bucket: "ritual_utility",
  },
  {
    key: "ritual_magic_monsters",
    domain: "ritual",
    pattern: /Revived Monsters from Ritual Altars in Map have (\d+)% increased chance to be Magic/i,
    weight: 0.9,
    range: [35, 70],
    bucket: "utility",
  },

  // --- Abyss ---
  {
    key: "abyss_four_additional",
    domain: "abyss",
    pattern: /Map has (\d+)% chance to contain four additional Abysses/i,
    weight: 9.0,
    range: [20, 40],
    bucket: "abyss_chase",
  },
  {
    key: "abyss_depths_chance",
    domain: "abyss",
    pattern: /Abysses in Map have (\d+)% increased chance to lead to an Abyssal Depths/i,
    weight: 8.2,
    range: [10, 20],
    bucket: "abyss_chase",
  },
  {
    key: "abyss_additional",
    domain: "abyss",
    pattern: /Map contains (?:an|(\d+)) additional Abyss(?:es)?\b/i,
    weight: 7.2,
    range: [1, 1],
    bucket: "abyss_chase",
  },
  {
    key: "abyss_desecrated_currency",
    domain: "abyss",
    pattern: /(\d+)% increased chance for Desecrated Currency from Abysses in Map/i,
    weight: 7.0,
    range: [20, 30],
    bucket: "abyss_chase",
  },
  {
    key: "abyss_twice_rewards",
    domain: "abyss",
    pattern: /Abyss Pits in Map are twice as likely to have Rewards/i,
    weight: 6.5,
    bucket: "abyss_chase",
  },
  {
    key: "abyss_rare_monsters",
    domain: "abyss",
    pattern: /(\d+) additional Rare Monsters are spawned from Abysses in Map/i,
    weight: 5.0,
    range: [2, 3],
    bucket: "abyss_utility",
  },
  {
    key: "abyss_pit_effectiveness",
    domain: "abyss",
    pattern: /Abyssal Monsters have (\d+)% increased Effectiveness for each closed Pit/i,
    weight: 4.2,
    range: [8, 12],
    bucket: "abyss_utility",
  },
  {
    key: "abyss_monsters",
    domain: "abyss",
    pattern: /Abysses in Map spawn (\d+)% increased Monsters/i,
    weight: 3.6,
    range: [20, 30],
    bucket: "abyss_utility",
  },
  {
    key: "abyss_modifiers",
    domain: "abyss",
    pattern: /(\d+)% increased chance for Abyssal monsters in Map to have Abyssal Modifiers/i,
    weight: 3.2,
    range: [20, 30],
    bucket: "abyss_utility",
  },

  // --- Breach ---
  {
    key: "breach_pack_size",
    domain: "breach",
    pattern: /Breaches in Map have (\d+)% increased Pack Size/i,
    weight: 7.8,
    range: [5, 15],
    bucket: "breach_chase",
  },
  {
    key: "breach_boss_chance",
    domain: "breach",
    pattern: /Unstable Breaches in Map have (\d+)% increased chance to contain Vruun/i,
    weight: 7.2,
    range: [20, 50],
    bucket: "breach_chase",
  },
  {
    key: "breach_additional_rare",
    domain: "breach",
    pattern: /Unstable Breaches in Map spawn (?:an|(\d+)) additional Rare Monsters? when Stabilised/i,
    weight: 6.4,
    range: [1, 2],
    bucket: "breach_chase",
  },
  {
    key: "breach_rare_effectiveness",
    domain: "breach",
    pattern: /(\d+)% increased Effectiveness of Rare Breach Monsters in Map/i,
    weight: 5.2,
    range: [5, 20],
    bucket: "breach_chase",
  },
  {
    key: "breach_wombgift_level",
    domain: "breach",
    pattern: /Wombgifts have (\d+)% chance to drop one Level higher in Map/i,
    weight: 5.0,
    range: [10, 30],
    bucket: "breach_utility",
  },
  {
    key: "breach_wombgift_qty",
    domain: "breach",
    pattern: /(\d+)% increased Quantity of Wombgifts found in Map/i,
    weight: 4.2,
    range: [30, 60],
    bucket: "breach_utility",
  },
  {
    key: "breach_hiveblood_qty",
    domain: "breach",
    pattern: /(\d+)% increased Quantity of Hiveblood found in Map/i,
    weight: 3.2,
    range: [30, 60],
    bucket: "breach_utility",
  },

  // --- Expedition ---
  {
    key: "expedition_duplicate_runic",
    domain: "expedition",
    pattern: /Expeditions have \+?(\d+)% (?:Surpassing )?chance to Duplicate Runic Monsters/i,
    weight: 8.2,
    range: [30, 40],
    bucket: "expedition_chase",
  },
  {
    key: "expedition_verisium_remnant",
    domain: "expedition",
    pattern: /Expeditions have \+?(\d+)% (?:Surpassing )?chance to contain an additional Verisium Remnant/i,
    weight: 7.5,
    range: [30, 40],
    bucket: "expedition_chase",
  },
  {
    key: "expedition_runic_mod",
    domain: "expedition",
    pattern: /Verisium Remnants have \+?(\d+)% chance to add an additional Runic Modifier/i,
    weight: 6.2,
    range: [25, 35],
    bucket: "expedition_chase",
  },
  {
    key: "expedition_logbook_qty",
    domain: "expedition",
    pattern: /(\d+)% increased Quantity of Expedition Logbooks dropped by Runic Monsters/i,
    weight: 5.5,
    range: [15, 25],
    bucket: "expedition_utility",
  },
  {
    key: "expedition_verisium_qty",
    domain: "expedition",
    pattern: /Monsters from Verisium Remnants drop (\d+)% increased Verisium/i,
    weight: 5.0,
    range: [15, 25],
    bucket: "expedition_utility",
  },
  {
    key: "expedition_runic_markers",
    domain: "expedition",
    pattern: /Map contains (\d+)% increased number of Runic Monster Markers/i,
    weight: 4.2,
    range: [15, 25],
    bucket: "expedition_utility",
  },
  {
    key: "expedition_monster_rarity",
    domain: "expedition",
    pattern: /(\d+)% increased Expedition Monster Rarity in Map/i,
    weight: 3.8,
    range: [15, 25],
    bucket: "expedition_utility",
  },
  {
    key: "expedition_frozen_boss",
    domain: "expedition",
    pattern: /Expeditions contain (\d+) Additional Boss encased in ice/i,
    weight: 4.5,
    range: [1, 2],
    bucket: "expedition_utility",
  },
  {
    key: "expedition_verisium_sentry",
    domain: "expedition",
    pattern: /Expeditions contain (\d+) Additional Verisium Sentry/i,
    weight: 4.2,
    range: [1, 2],
    bucket: "expedition_utility",
  },
  {
    key: "expedition_buried_strongbox",
    domain: "expedition",
    pattern: /Expeditions contain (\d+) buried Strongbox/i,
    weight: 3.5,
    range: [1, 2],
    bucket: "expedition_utility",
  },
  {
    key: "expedition_vaal_relic",
    domain: "expedition",
    pattern: /Expeditions contain (\d+) Vaal Relic/i,
    weight: 4.0,
    range: [1, 2],
    bucket: "expedition_utility",
  },
  {
    key: "expedition_aoe",
    domain: "expedition",
    pattern: /(\d+)% increased Expedition Explosive Area of Effect/i,
    weight: 1.8,
    range: [5, 10],
    bucket: "utility",
  },
  {
    key: "expedition_first_rare",
    domain: "expedition",
    pattern: /The first unearthed Runic Monster will be a Rare Monster/i,
    weight: 1.5,
    bucket: "utility",
  },

  // --- Overseer ---
  {
    key: "overseer_boss_quantity",
    domain: "overseer",
    pattern: /(\d+)% increased Quantity of Items dropped by Map Bosses/i,
    weight: 8.0,
    range: [13, 20],
    bucket: "overseer_chase",
  },
  {
    key: "overseer_boss_rarity",
    domain: "overseer",
    pattern: /(\d+)% increased Rarity of Items dropped by Map Bosses/i,
    weight: 7.2,
    range: [35, 60],
    bucket: "overseer_chase",
  },
  {
    key: "overseer_boss_waystone",
    domain: "overseer",
    pattern: /(\d+)% increased Quantity of Waystones dropped by Map Bosses/i,
    weight: 4.5,
    range: [18, 30],
    bucket: "overseer_utility",
  },
  {
    key: "overseer_boss_exp",
    domain: "overseer",
    pattern: /Map Bosses grant (\d+)% increased Experience/i,
    weight: 3.2,
    range: [40, 80],
    bucket: "overseer_utility",
  },

  // --- Delirium ---
  {
    key: "delirium_mirror_shards",
    domain: "delirium",
    pattern: /Delirium Fog in Map spawns (\d+)% increased Mirror Shards/i,
    weight: 8.0,
    range: [12, 26],
    bucket: "delirium_chase",
  },
  {
    key: "delirium_fracturing_mirrors",
    domain: "delirium",
    pattern: /Delirium Fog in Map spawns (\d+)% increased Fracturing Mirrors/i,
    weight: 7.2,
    range: [15, 30],
    bucket: "delirium_chase",
  },
  {
    key: "delirium_rare_pause",
    domain: "delirium",
    pattern: /Slaying Rare Monsters in Map pauses the Delirium Mirror Timer for (\d+) seconds?/i,
    weight: 7.0,
    range: [3, 5],
    bucket: "delirium_chase",
  },
  {
    key: "delirium_pack_size",
    domain: "delirium",
    pattern: /Delirium Monsters in Map have (\d+)% increased Pack Size/i,
    weight: 6.0,
    range: [15, 30],
    bucket: "delirium_chase",
  },
  {
    key: "delirium_splinters",
    domain: "delirium",
    pattern: /(\d+)% increased Stack size of Simulacrum Splinters found in Map/i,
    weight: 5.5,
    range: [15, 30],
    bucket: "delirium_utility",
  },
  {
    key: "delirium_boss_chance",
    domain: "delirium",
    pattern: /Delirium Encounters in Map are (\d+)% more likely to spawn Unique Bosses/i,
    weight: 5.2,
    range: [15, 30],
    bucket: "delirium_utility",
  },
  {
    key: "delirium_deliriousness",
    domain: "delirium",
    pattern: /Delirium Fog in Map applies (\d+)% increased Deliriousness to Players/i,
    weight: 4.5,
    range: [15, 30],
    bucket: "delirium_utility",
  },
  {
    key: "delirium_fog_slower",
    domain: "delirium",
    pattern: /Delirium Fog in Map dissipates (\d+)% slower/i,
    weight: 2.8,
    range: [20, 30],
    bucket: "utility",
  },
  {
    key: "delirium_fog_delay",
    domain: "delirium",
    pattern: /Delirium Fog in Map lasts (\d+) additional seconds before dissipating/i,
    weight: 2.5,
    range: [6, 12],
    bucket: "utility",
  },

  // --- Temple ---
  {
    key: "temple_additional_crystal",
    domain: "temple",
    pattern: /(\d+)% chance to gain an additional Crystal from Vaal Beacons in Map/i,
    weight: 8.0,
    range: [5, 10],
    bucket: "temple_chase",
  },
  {
    key: "temple_unique_monster",
    domain: "temple",
    pattern: /(\d+)% chance to add a Vaal Beacon Unique Monster to the Map/i,
    weight: 6.8,
    range: [10, 25],
    bucket: "temple_chase",
  },
  {
    key: "temple_pack_size",
    domain: "temple",
    pattern: /(\d+)% increased Pack Size for Monsters around Vaal Beacons in Map/i,
    weight: 6.5,
    range: [10, 30],
    bucket: "temple_chase",
  },
  {
    key: "temple_extra_pack",
    domain: "temple",
    pattern: /(\d+) extra packs? of Monsters around Vaal Beacons in Map/i,
    weight: 5.5,
    range: [1, 1],
    bucket: "temple_utility",
  },
  {
    key: "temple_extra_pack_chance",
    domain: "temple",
    pattern: /(\d+)% chance for an extra packs? of Monsters around Vaal Beacons in Map/i,
    weight: 4.2,
    range: [30, 60],
    bucket: "temple_utility",
  },
  {
    key: "temple_secondary_encounters",
    domain: "temple",
    pattern: /(\d+)% increased chance Vaal Beacons summon additional Monsters in Map/i,
    weight: 4.0,
    range: [25, 50],
    bucket: "temple_utility",
  },
  {
    key: "temple_rare_chest",
    domain: "temple",
    pattern: /(\d+)% increased chance Vaal Beacon Chests are Rare in Map/i,
    weight: 3.5,
    range: [30, 60],
    bucket: "temple_utility",
  },

  // --- Universal (shared across all 8 tablet types, key for Irradiated) ---
  {
    key: "univ_additional_modifier",
    domain: "universal",
    pattern: /Map has (?:an|(\d+)) additional random Modifier/i,
    weight: 6.8,
    range: [1, 1],
    bucket: "universal_chase",
  },
  {
    key: "univ_rogue_exile",
    domain: "universal",
    pattern: /Map is inhabited by (\d+) additional Rogue Exiles?/i,
    weight: 6.5,
    range: [1, 1],
    bucket: "universal_chase",
  },
  {
    key: "univ_unique_rare_mod",
    domain: "universal",
    pattern: /Unique Monsters have (\d+) additional Rare Modifiers?/i,
    weight: 5.5,
    range: [1, 1],
    bucket: "universal_chase",
  },
  {
    key: "univ_rarity",
    domain: "universal",
    pattern: /(\d+)% increased Rarity of Items found in Map/i,
    weight: 5.2,
    range: [8, 12],
    bucket: "universal_juice",
  },
  {
    key: "univ_pack_size",
    domain: "universal",
    pattern: /(\d+)% increased Pack Size in Map/i,
    weight: 5.0,
    range: [5, 7],
    bucket: "universal_juice",
  },
  {
    key: "univ_azmeri_spirit",
    domain: "universal",
    pattern: /Map contains (?:an|(\d+)) additional Azmeri Spirits?/i,
    weight: 5.0,
    range: [1, 2],
    bucket: "universal_chase",
  },
  {
    key: "univ_monster_rarity",
    domain: "universal",
    pattern: /Map has (\d+)% increased Monster Rarity/i,
    weight: 4.5,
    range: [15, 20],
    bucket: "universal_juice",
  },
  {
    key: "univ_rare_monsters",
    domain: "universal",
    pattern: /Map has (\d+)% increased number of Rare Monsters/i,
    weight: 4.4,
    range: [25, 35],
    bucket: "universal_juice",
  },
  {
    key: "univ_monster_effectiveness",
    domain: "universal",
    pattern: /Monsters have (\d+)% increased Effectiveness/i,
    weight: 4.2,
    range: [10, 15],
    bucket: "universal_juice",
  },
  {
    key: "univ_summoning_circle",
    domain: "universal",
    pattern: /Map contains (?:an|(\d+)) additional Summoning Circles?/i,
    weight: 3.2,
    range: [1, 1],
    bucket: "universal_utility",
  },
  {
    key: "univ_additional_essence",
    domain: "universal",
    pattern: /Map contains (?:an|(\d+)) additional Essences?/i,
    weight: 3.0,
    range: [1, 1],
    bucket: "universal_utility",
  },
  {
    key: "univ_additional_strongbox",
    domain: "universal",
    pattern: /Map contains (?:an|(\d+)) additional Strongbox(?:es)?/i,
    weight: 2.8,
    range: [1, 1],
    bucket: "universal_utility",
  },
  {
    key: "univ_waystone_qty",
    domain: "universal",
    pattern: /(\d+)% increased Quantity of Waystones found in Map/i,
    weight: 2.8,
    range: [30, 40],
    bucket: "universal_utility",
  },
  {
    key: "univ_rare_chests",
    domain: "universal",
    pattern: /Map contains (\d+) additional Rare Chests/i,
    weight: 2.6,
    range: [2, 3],
    bucket: "universal_utility",
  },
  {
    key: "univ_magic_monsters",
    domain: "universal",
    pattern: /Map has (\d+)% increased Magic Monsters/i,
    weight: 2.5,
    range: [30, 40],
    bucket: "universal_juice",
  },
  {
    key: "univ_experience",
    domain: "universal",
    pattern: /(\d+)% increased Experience gain in Map/i,
    weight: 2.4,
    range: [12, 18],
    bucket: "universal_utility",
  },
  {
    key: "univ_additional_shrine",
    domain: "universal",
    pattern: /Map contains (?:an|(\d+)) additional Shrines?/i,
    weight: 1.8,
    range: [1, 1],
    bucket: "utility",
  },
  {
    key: "univ_gold",
    domain: "universal",
    pattern: /(\d+)% increased Gold found in Map/i,
    weight: 1.4,
    range: [25, 35],
    bucket: "utility",
  },
  {
    key: "univ_chance_encounter",
    domain: "universal",
    pattern: /Map has (\d+)% increased chance to contain (?:Shrines|Strongboxes|Essences|Azmeri Spirits|Rogue Exiles|a Summoning Circle)/i,
    weight: 1.1,
    range: [70, 100],
    bucket: "utility",
  },
];

export interface TabletModScore {
  key: string | null;
  weight: number;
  rollFactor: number;
  score: number;
  bucket: string;
}

const TABLET_TYPE_TEXT_RE = /\b(abyss|breach|delirium|expedition|irradiated|overseer|ritual|temple)(?:\s+precursor)?\s+tablet\b/i;

export function inferTabletType(
  item: Pick<ParsedPoe2Item, "itemClass" | "baseType" | "name" | "rarity" | "tabletMeta">,
): TabletType | null {
  if (item.tabletMeta?.tabletType) return item.tabletMeta.tabletType;
  const hay = `${item.baseType ?? ""} ${item.name ?? ""} ${item.itemClass ?? ""}`;
  const m = hay.match(TABLET_TYPE_TEXT_RE);
  if (m) {
    if (item.rarity === "unique") return "unique";
    return m[1]!.toLowerCase() as Exclude<TabletType, "unique">;
  }
  if (/\btablet\b/i.test(item.itemClass ?? "") && item.rarity === "unique") {
    return "unique";
  }
  return null;
}

export function isTabletItem(
  item: Pick<ParsedPoe2Item, "itemClass" | "baseType" | "name" | "tabletMeta">,
): boolean {
  if (item.tabletMeta) return true;
  if (/\btablet(?:s)?\b/i.test(item.itemClass ?? "")) return true;
  return TABLET_TYPE_TEXT_RE.test(`${item.baseType ?? ""} ${item.name ?? ""}`);
}

export function isWaystoneItem(
  item: Pick<ParsedPoe2Item, "itemClass" | "baseType" | "name" | "waystoneMeta">,
): boolean {
  if (item.waystoneMeta) return true;
  if (/\bwaystone(?:s)?\b/i.test(item.itemClass ?? "")) return true;
  return /\bwaystone\b/i.test(`${item.baseType ?? ""} ${item.name ?? ""}`);
}

export function isEndgameConsumableItem(
  item: Pick<ParsedPoe2Item, "itemClass" | "baseType" | "name" | "tabletMeta" | "waystoneMeta">,
): boolean {
  return isTabletItem(item) || isWaystoneItem(item);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function isValidPositiveFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function resolveDivRate(stage: LeaguePricingStage, inputRate?: number): number {
  if (isValidPositiveFinite(inputRate)) return inputRate;
  return DEFAULT_LEAGUE_STAGE_EX_PER_DIV[stage] ?? DEFAULT_EX_PER_DIV;
}

function resolveStageLiquidityFactor(stage: LeaguePricingStage): number {
  if (stage === "day1_3") return 0.72;
  if (stage === "mid_late") return 1.1;
  return 1.0;
}

function applyCalibration(
  minDiv: number,
  maxDiv: number,
  stage: LeaguePricingStage,
  tierBand: ZeroCompPriceEstimate["tierBand"],
  bucketKey: string,
  cal?: PricingCalibrationProfile,
): [number, number] {
  if (!cal || tierBand === "vendor") return [minDiv, maxDiv];
  const finitePos = (v: unknown): number => (isValidPositiveFinite(v) ? v : 1);
  const g = finitePos(cal.globalMultiplier);
  const s = finitePos(cal.stageMultipliers?.[stage]);
  const b = finitePos(cal.tierBandMultipliers?.[tierBand]);
  const k = finitePos(cal.bucketMultipliers?.[bucketKey]);
  const mult = g * s * b * k;
  return [minDiv * mult, maxDiv * mult];
}

function classifyTierBandFromDiv(midDiv: number, divRate: number): ZeroCompPriceEstimate["tierBand"] {
  const midEx = midDiv * divRate;
  if (midEx <= 8) return "vendor";
  if (midDiv < 0.25) return "below_average";
  if (midDiv < 0.65) return "average";
  if (midDiv < 1.5) return "above_average";
  if (midDiv < 3.5) return "good";
  if (midDiv < 7.0) return "great";
  return "gg_premium";
}

function formatEndgamePriceFields(
  minDivRaw: number,
  maxDivRaw: number,
  divRate: number,
  chaosPerDivineRaw?: number,
  tierBand?: ZeroCompPriceEstimate["tierBand"],
) {
  const safeMinDiv = Math.max(0, minDivRaw);
  const safeMaxDiv = Math.max(safeMinDiv, maxDivRaw);
  const estimatedMinDiv = Math.round(safeMinDiv * 100) / 100;
  const estimatedMaxDiv = Math.round(safeMaxDiv * 100) / 100;
  // Derive ex and chaos amounts from unrounded div values so tiny/vendor prices
  // do not suffer ±(0.005 * divRate) quantization distortion (e.g. 2 ex -> 4 ex at 350 ex/div).
  const estimatedMinEx = Math.round(safeMinDiv * divRate);
  const estimatedMaxEx = Math.round(safeMaxDiv * divRate);
  const chaosPerDivine = isValidPositiveFinite(chaosPerDivineRaw) ? chaosPerDivineRaw : null;
  const estimatedMinChaos = chaosPerDivine ? Math.round(safeMinDiv * chaosPerDivine * 10) / 10 : null;
  const estimatedMaxChaos = chaosPerDivine ? Math.round(safeMaxDiv * chaosPerDivine * 10) / 10 : null;
  const canListInChaos =
    tierBand !== "vendor" &&
    chaosPerDivine !== null &&
    estimatedMaxChaos !== null &&
    estimatedMaxChaos >= 1;
  const recommendedListCurrency: ZeroCompPriceEstimate["recommendedListCurrency"] =
    estimatedMinDiv >= 1 ? "divine" : canListInChaos ? "chaos" : "exalted";
  const recommendedStartPrice =
    recommendedListCurrency === "divine"
      ? `${estimatedMaxDiv} div (walk down toward ${estimatedMinDiv} div if unsold)`
      : recommendedListCurrency === "chaos"
        ? `~${Math.max(1, Math.round(estimatedMaxChaos!))} chaos (~${estimatedMaxEx} ex, ~${estimatedMaxDiv} div at 1 div = ${chaosPerDivine} chaos = ${divRate} ex)`
        : `${estimatedMaxEx} ex (walk down toward ${estimatedMinEx} ex)`;
  return {
    estimatedMinDiv,
    estimatedMaxDiv,
    estimatedMinEx,
    estimatedMaxEx,
    chaosPerDivine,
    estimatedMinChaos,
    estimatedMaxChaos,
    recommendedListCurrency,
    recommendedStartPrice,
  };
}

export function scoreTabletMod(line: string, _tabletType: TabletType | null): TabletModScore {
  const cleaned = line.replace(/(?<=\d)\([+-]?\d+(?:\.\d+)?(?:-[+-]?\d+(?:\.\d+)?)?\)/g, "").trim();
  for (const rule of TABLET_MOD_RULES) {
    const m = cleaned.match(rule.pattern);
    if (!m) continue;
    let rollFactor = 1.0;
    if (rule.range && m[1] != null) {
      const val = Number(m[1]);
      const [lo, hi] = rule.range;
      if (Number.isFinite(val)) {
        if (hi > lo) {
          const pct = clamp((val - lo) / (hi - lo), 0, 1.3);
          rollFactor = 0.72 + 0.53 * pct;
        } else if (val > lo) {
          rollFactor = Math.min(1.4, 1 + (val - lo) * 0.25);
        }
      }
    }
    const score = Math.round(rule.weight * rollFactor * 100) / 100;
    return {
      key: rule.key,
      weight: rule.weight,
      rollFactor: Math.round(rollFactor * 1000) / 1000,
      score,
      bucket: rule.bucket,
    };
  }
  return { key: null, weight: 0.5, rollFactor: 1.0, score: 0.5, bucket: "utility" };
}

function computeTabletSynergy(keys: ReadonlySet<string>, tabletType: TabletType | null): { mult: number; notes: string[] } {
  let mult = 1.0;
  const notes: string[] = [];

  const hasUnivJuice = (k: string) =>
    keys.has(k) &&
    (k === "univ_rarity" ||
      k === "univ_pack_size" ||
      k === "univ_monster_rarity" ||
      k === "univ_rare_monsters" ||
      k === "univ_monster_effectiveness");
  const univJuiceCount = [...keys].filter(hasUnivJuice).length;

  // Ritual synergies
  if (keys.has("ritual_omen_chance") && keys.has("ritual_additional_reroll") && keys.has("ritual_free_reroll")) {
    mult = Math.max(mult, 2.2);
    notes.push("Ritual jackpot synergy (Omen chance + Additional Reroll + Free Reroll) -> 2.2x.");
  } else if (keys.has("ritual_omen_chance") && (keys.has("ritual_additional_reroll") || keys.has("ritual_free_reroll"))) {
    mult = Math.max(mult, 1.85);
    notes.push("Ritual Omen + Reroll synergy -> 1.85x.");
  } else if (keys.has("ritual_additional_reroll") && keys.has("ritual_free_reroll")) {
    mult = Math.max(mult, 1.6);
    notes.push("Ritual Additional Reroll + Free Reroll synergy -> 1.6x.");
  } else if (keys.has("ritual_omen_chance") && (keys.has("ritual_reroll_cost") || keys.has("ritual_tribute"))) {
    mult = Math.max(mult, 1.45);
    notes.push("Ritual Omen + Tribute/Cost reduction synergy -> 1.45x.");
  }

  // Abyss synergies
  const abyssBigChase = keys.has("abyss_depths_chance") || keys.has("abyss_four_additional") || keys.has("abyss_additional");
  const abyssPayoff =
    keys.has("abyss_desecrated_currency") ||
    keys.has("abyss_twice_rewards") ||
    keys.has("abyss_rare_monsters") ||
    univJuiceCount >= 1;
  if (keys.has("abyss_depths_chance") && (keys.has("abyss_four_additional") || keys.has("abyss_additional")) && (keys.has("abyss_desecrated_currency") || keys.has("abyss_twice_rewards") || univJuiceCount >= 1)) {
    mult = Math.max(mult, 1.85);
    notes.push("Abyss mega synergy (Depths + Extra Abysses + Payoff/Juice) -> 1.85x.");
  } else if (abyssBigChase && abyssPayoff) {
    mult = Math.max(mult, 1.55);
    notes.push("Abyss Depths/Additional + Rare/Rarity/Rewards synergy -> 1.55x.");
  }

  // Breach synergies
  if (keys.has("breach_pack_size") && (keys.has("breach_boss_chance") || keys.has("breach_additional_rare") || keys.has("breach_rare_effectiveness"))) {
    const count =
      (keys.has("breach_boss_chance") ? 1 : 0) +
      (keys.has("breach_additional_rare") ? 1 : 0) +
      (keys.has("breach_rare_effectiveness") ? 1 : 0) +
      univJuiceCount;
    mult = Math.max(mult, count >= 2 ? 1.85 : 1.6);
    notes.push(`Breach Pack Size + Boss/Rare synergy -> ${count >= 2 ? "1.85x" : "1.6x"}.`);
  } else if (keys.has("breach_wombgift_qty") && keys.has("breach_wombgift_level")) {
    mult = Math.max(mult, 1.45);
    notes.push("Breach Wombgift quantity + level synergy -> 1.45x.");
  }

  // Expedition synergies
  if (keys.has("expedition_duplicate_runic") && (keys.has("expedition_verisium_remnant") || keys.has("expedition_logbook_qty") || keys.has("expedition_verisium_qty"))) {
    mult = Math.max(mult, 1.75);
    notes.push("Expedition Duplicate Runic + Verisium/Logbook synergy -> 1.75x.");
  } else if (keys.has("expedition_verisium_remnant") && keys.has("expedition_runic_mod")) {
    mult = Math.max(mult, 1.5);
    notes.push("Expedition Verisium Remnant + Runic Modifier synergy -> 1.5x.");
  }

  // Overseer synergies
  if (keys.has("overseer_boss_quantity") && keys.has("overseer_boss_rarity")) {
    const boost = keys.has("univ_azmeri_spirit") || univJuiceCount >= 1 ? 1.9 : 1.75;
    mult = Math.max(mult, boost);
    notes.push(`Overseer Boss Quantity + Rarity synergy -> ${boost}x.`);
  }

  // Irradiated / universal synergies
  if (tabletType === "irradiated" && keys.has("univ_rogue_exile") && keys.has("univ_additional_modifier")) {
    const boost = univJuiceCount >= 1 ? 1.75 : 1.55;
    mult = Math.max(mult, boost);
    notes.push(`Irradiated Rogue Exile + Extra Modifier synergy -> ${boost}x.`);
  }

  // Delirium synergies
  if (keys.has("delirium_mirror_shards") && (keys.has("delirium_fracturing_mirrors") || keys.has("delirium_rare_pause") || keys.has("delirium_pack_size"))) {
    const boost =
      (keys.has("delirium_fracturing_mirrors") ? 1 : 0) +
      (keys.has("delirium_rare_pause") ? 1 : 0) +
      (keys.has("delirium_pack_size") ? 1 : 0) >= 2
        ? 1.85
        : 1.65;
    mult = Math.max(mult, boost);
    notes.push(`Delirium Mirror Shards + Fracturing/Pause/Pack Size synergy -> ${boost}x.`);
  }

  // Temple synergies
  if (keys.has("temple_additional_crystal") && (keys.has("temple_pack_size") || keys.has("temple_unique_monster"))) {
    mult = Math.max(mult, 1.65);
    notes.push("Temple Vaal Beacon Crystal + Pack Size/Unique synergy -> 1.65x.");
  }

  // General universal juice combo
  if (univJuiceCount >= 3 && mult < 1.45) {
    mult = 1.45;
    notes.push("Triple universal juice synergy (Rarity / Pack Size / Rare Monsters / Effectiveness) -> 1.45x.");
  }

  return { mult: Math.round(mult * 100) / 100, notes };
}

export interface EndgamePricingInput {
  item: ParsedPoe2Item;
  pool?: ModPoolSpec | null;
  league?: string;
  league_stage?: LeaguePricingStage;
  divine_in_exalted?: number;
  chaos_per_divine?: number;
  meta_context?: MetaPricingContext;
  calibration?: PricingCalibrationProfile;
  dataPath?: string;
}

export function priceTablet(input: EndgamePricingInput): ZeroCompPriceEstimate {
  const { item } = input;
  const stage: LeaguePricingStage = input.league_stage ?? "week1_2";
  const divRate = resolveDivRate(stage, input.divine_in_exalted);
  const stageFactor = resolveStageLiquidityFactor(stage);
  const tabletType: TabletType = inferTabletType(item) ?? "irradiated";
  const resolvedPoolName = tabletType === "unique" ? "Unique Tablet" : TABLET_POOL_NAME[tabletType];
  const pool =
    input.pool ??
    (tabletType === "unique" ? null : resolveBundledModPool(resolvedPoolName, input.dataPath));

  const allLines = [...new Set([...item.explicits, ...item.desecrated, ...(item.fracturedMods ?? [])])];
  const matchedKeys = new Set<string>();
  const modBreakdown: PricedModAssessment[] = [];

  let modScoreSum = 0;
  for (const line of allLines) {
    const scored = scoreTabletMod(line, tabletType);
    if (scored.key) matchedKeys.add(scored.key);
    modScoreSum += scored.score;
    modBreakdown.push({
      line,
      tier: null, // Tablet bundled pools mark every mod T1; intentionally scored by domain weight + roll quality
      side: item.affixHints?.[line]?.side ?? null,
      synergyBucket: scored.bucket,
      weightScore: scored.score,
      fractured: false,
      desecrated: item.desecrated.some((d) => d.toLowerCase() === line.toLowerCase()),
    });
  }

  const synergy = computeTabletSynergy(matchedKeys, tabletType);
  const effectiveScore = Math.round(modScoreSum * synergy.mult * 10) / 10;

  const usesRemaining = item.tabletMeta?.usesRemaining;
  const usesScale =
    usesRemaining == null
      ? 1.0
      : usesRemaining <= 0
        ? 0
        : Math.min(1.5, usesRemaining / DEFAULT_TABLET_USES);

  const baseFloorDiv = TABLET_BASE_FLOOR_DIV[tabletType] ?? 0.035;
  const scoreValueDiv =
    effectiveScore <= 0 ? 0 : Math.pow(effectiveScore / 12, 2.35) * 0.18;

  let midDiv = (baseFloorDiv + scoreValueDiv) * stageFactor * usesScale;
  if (usesRemaining === 0) {
    midDiv = 0;
  }

  // Vendor low-value empty/junk or exhausted tablets
  let tierBand = classifyTierBandFromDiv(midDiv, divRate);
  if (usesRemaining === 0 || (effectiveScore <= 1.6 && usesScale <= 1.0 && tabletType !== "unique")) {
    tierBand = "vendor";
    midDiv = Math.min(midDiv, 1 / divRate);
  }

  let minDiv = tierBand === "vendor" ? 0 : midDiv * 0.68;
  let maxDiv =
    usesRemaining === 0
      ? 0
      : tierBand === "vendor"
        ? Math.min(2 / divRate, Math.max(1 / divRate, midDiv * 1.5))
        : midDiv * 1.48;

  const bucketKey = `${(tabletType === "unique" ? item.baseType || "unique tablet" : resolvedPoolName).toLowerCase()}::tablet`;
  [minDiv, maxDiv] = applyCalibration(minDiv, maxDiv, stage, tierBand, bucketKey, input.calibration);

  const priceFields = formatEndgamePriceFields(minDiv, maxDiv, divRate, input.chaos_per_divine, tierBand);

  const canonicalBase = tabletType === "unique" ? undefined : TABLET_POOL_NAME[tabletType];
  const tradeLink = buildTrade2SearchUrl({
    league: input.league,
    base_type: canonicalBase,
    unique_name: tabletType === "unique" ? item.name || undefined : undefined,
    corrupted: item.corrupted ? true : undefined,
  });

  const sellingTips: string[] = [];
  if (usesRemaining === 0) {
    sellingTips.push("0 uses remaining — exhausted Tablet has no mapping value.");
  } else if (usesRemaining != null && usesRemaining < DEFAULT_TABLET_USES) {
    sellingTips.push(
      `Partially spent Tablet (${usesRemaining}/${DEFAULT_TABLET_USES} uses remaining): price scales proportionally (${Math.round(usesScale * 100)}% of fresh equivalent).`,
    );
  }
  const rollQuality = evaluateTabletRollQuality(item);
  if (rollQuality.floorRolledMods.length > 0 && usesRemaining !== 0) {
    sellingTips.push(
      `Low-rolled modifier(s) detected (mean ${rollQuality.meanRollPct}% of range): ${rollQuality.floorRolledMods.map((m) => `${m.value} in ${m.min}-${m.max} (${m.rollPct}%)`).join(", ")} — price below max-roll comps.`,
    );
  }
  for (const n of synergy.notes) sellingTips.push(n);
  if (item.rarity === "magic" && allLines.length <= 2 && tierBand !== "gg_premium" && tierBand !== "great") {
    sellingTips.push(
      "2-mod Magic Tablet: valued strictly on its rolled farming modifiers and remaining uses — NOT as an equipment clean crafting base.",
    );
  }
  if (tierBand === "gg_premium" || tierBand === "great") {
    sellingTips.push(
      "High-synergy chase Tablet: check live Trade2 comps filtered by the exact tablet type and top 2–3 chase mods before listing.",
    );
  }

  return {
    item,
    league: tradeLink.league,
    resolvedPool: pool?.itemClass ?? (tabletType === "unique" ? null : resolvedPoolName),
    leagueStage: stage,
    pricingMethod: "heuristic_fallback",
    priceSource: "heuristic",
    zeroCompFallback: true,
    confidence: "low",
    tierBand,
    ...priceFields,
    divineInExalted: divRate,
    defenseCeilingRatio: null,
    totalResistance: 0,
    resistances: ZERO_RES,
    rateSource: isValidPositiveFinite(input.divine_in_exalted) ? "input" : "stage_default",
    synergyScore: effectiveScore,
    metaDemandMultiplier: synergy.mult,
    metaDemandBuilds: [],
    metaDemandReasons: synergy.notes,
    modBreakdown,
    sellingTips,
    tradeSearchUrl: tradeLink.url,
    caveat: `Endgame Tablet zero-comp valuation (${tabletType}${usesRemaining != null ? `, ${usesRemaining} uses remaining` : ""}). Mod pools mark all Tablet affixes as T1, so value is scored by domain chase-mod weights, roll quality, and synergy instead of tier flags. Cross-check live Trade2 listings via tradeSearchUrl.`,
  };
}

function buildWaystoneModMatchers(): Array<{ mod: WaystoneMod; regexes: RegExp[] }> {
  return WAYSTONE_MODS.map((mod) => {
    const rawParts = (mod.rawText ?? mod.text).split(/\r?\n|\|/).map((p) => p.trim()).filter(Boolean);
    const regexes = rawParts.map((part) => {
      const MARK = "\u0000RNG\u0000";
      const safe = part
        .replace(/\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, MARK)
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replaceAll(MARK, "\\d+(?:\\.\\d+)?")
        .replace(/\s+/g, "\\s+");
      return new RegExp(`^${safe}$`, "i");
    });
    return { mod, regexes };
  });
}

const WAYSTONE_MATCHERS = buildWaystoneModMatchers();

function matchWaystoneMod(line: string): WaystoneMod | null {
  const cleaned = line
    .replace(/(?<=\d)\([+-]?\d+(?:\.\d+)?(?:-[+-]?\d+(?:\.\d+)?)?\)/g, "")
    .replace(/\{[^}]+\}/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  for (const { mod, regexes } of WAYSTONE_MATCHERS) {
    if (regexes.some((re) => re.test(cleaned))) return mod;
  }
  return null;
}

const WAYSTONE_TIER_BASE_DIV: Record<number, number> = {
  1: 0.004, 2: 0.004, 3: 0.004, 4: 0.005, 5: 0.005,
  6: 0.006, 7: 0.006, 8: 0.007, 9: 0.007, 10: 0.008,
  11: 0.025, 12: 0.035, 13: 0.05, 14: 0.07,
  15: 0.095,
  16: 0.55,
};

function waystonePoolNameForTier(tier: number): string {
  if (tier >= 16) return "Waystones (UBER)";
  if (tier >= 11) return "Waystones (HIGH)";
  if (tier >= 6) return "Waystones (MID)";
  return "Waystones (LOW)";
}

export function priceWaystone(input: EndgamePricingInput): ZeroCompPriceEstimate {
  const { item } = input;
  const stage: LeaguePricingStage = input.league_stage ?? "week1_2";
  const divRate = resolveDivRate(stage, input.divine_in_exalted);
  const stageFactor = resolveStageLiquidityFactor(stage);
  const meta = item.waystoneMeta ?? {};
  const tier = clamp(Math.round(meta.tier ?? 15), 1, 16);
  const resolvedPoolName = waystonePoolNameForTier(tier);
  const pool = input.pool ?? resolveBundledModPool(resolvedPoolName, input.dataPath);

  const allLines = [...new Set([...item.explicits, ...item.desecrated])];
  const matchedModIds = new Set<string>();
  const modBreakdown: PricedModAssessment[] = [];

  for (const line of allLines) {
    const matched = matchWaystoneMod(line);
    if (matched) matchedModIds.add(matched.id);
    const isLethalMod =
      matched?.id === "less_recovery" ||
      matched?.id === "minus_max_res" ||
      matched?.id === "ele_pen" ||
      matched?.id === "extra_chaos";
    const isModerateMod =
      matched?.id === "temporal_chains" ||
      matched?.id === "ele_weakness" ||
      matched?.id === "monster_crit";
    modBreakdown.push({
      line,
      tier: null,
      side: matched?.side ?? null,
      synergyBucket: isLethalMod ? "hazard_lethal" : isModerateMod ? "hazard_moderate" : "waystone_mod",
      weightScore: isLethalMod ? -1.5 : isModerateMod ? -0.6 : 0.4,
      fractured: false,
      desecrated: false,
    });
  }

  // Juice index across Waystone header properties
  const juiceIndex =
    Math.max(0, meta.packSizePct ?? 0) * 0.025 +
    Math.max(0, meta.monsterRarityPct ?? 0) * 0.022 +
    Math.max(0, meta.itemRarityPct ?? 0) * 0.018 +
    Math.max(0, meta.monsterEffectivenessPct ?? 0) * 0.02 +
    Math.max(0, meta.rareMonstersPct ?? 0) * 0.018 +
    Math.max(0, meta.waystoneDropPct ?? 0) * 0.004 +
    Math.max(0, meta.magicMonstersPct ?? 0) * 0.006 +
    Math.max(0, meta.experiencePct ?? 0) * 0.01;

  const baseTierDiv = WAYSTONE_TIER_BASE_DIV[tier] ?? 0.035;
  const juiceMult = juiceIndex <= 0 ? 1.0 : Math.min(12, 1 + Math.pow(juiceIndex, 1.35) * 0.55);

  // State multipliers
  let stateMult = 1.0;
  const stateNotes: string[] = [];
  if (meta.deliriousPct && meta.deliriousPct > 0) {
    const delMult = Math.min(3.2, 1 + (meta.deliriousPct / 100) * 1.4);
    stateMult *= delMult;
    stateNotes.push(`${meta.deliriousPct}% Delirious premium (${Math.round(delMult * 100) / 100}x).`);
  }
  if (meta.unidentified) {
    stateMult *= 1.2;
    stateNotes.push("Unidentified bonus pack/rarity gamble premium (1.2x).");
  }
  if (item.corrupted) {
    if (tier >= 16) {
      stateMult *= 1.15;
      stateNotes.push("Corrupted T16 chase tier (1.15x).");
    } else if (juiceIndex < 1.5) {
      stateMult *= 0.88;
      stateNotes.push("Corrupted lower-juice Waystone cannot be modified further (0.88x).");
    }
  }
  if (meta.revivesAvailable != null) {
    if (meta.revivesAvailable === 0) {
      stateMult *= 0.82;
      stateNotes.push("0 revives available — single-portal rip risk (0.82x).");
    } else if (meta.revivesAvailable === 1) {
      stateMult *= 0.92;
    } else if (meta.revivesAvailable >= 3) {
      stateMult *= 1.12;
      stateNotes.push(`${meta.revivesAvailable} revives available — forgiving high-juice map (1.12x).`);
    }
  }

  // Hazard cross-check against WAYSTONE_MODS
  let hazardMult = 1.0;
  const hazardWarnings: string[] = [];
  const hasLessRecovery = matchedModIds.has("less_recovery");
  const hasMinusMax = matchedModIds.has("minus_max_res");
  const hasElePen = matchedModIds.has("ele_pen");
  const hasExtraChaos = matchedModIds.has("extra_chaos");
  const hasTempChains = matchedModIds.has("temporal_chains");

  if (hasLessRecovery && hasMinusMax) {
    hazardMult = Math.min(hazardMult, 0.38);
    hazardWarnings.push("Lethal combo: less Recovery Rate + -max Player Resistances bricks ES/CI and most recovery builds.");
  }
  if (hasElePen && hasMinusMax) {
    hazardMult = Math.min(hazardMult, 0.42);
    hazardWarnings.push("Lethal combo: Elemental Penetration + -max Player Resistances causes extreme elemental one-shots.");
  }
  if (hasExtraChaos && hasMinusMax) {
    hazardMult = Math.min(hazardMult, 0.45);
    hazardWarnings.push("Lethal combo: Extra Chaos + -max Player Resistances bricks low-chaos-res builds (CI or chaos-capped buyers only).");
  }
  if (hazardMult === 1.0) {
    if (hasLessRecovery) {
      hazardMult *= 0.78;
      hazardWarnings.push("Hazard: less Recovery Rate hurts ES/CI and regen builds (0.78x).");
    }
    if (hasMinusMax) {
      hazardMult *= 0.82;
      hazardWarnings.push("Hazard: -max Player Resistances raises burst danger (0.82x).");
    }
    if (hasElePen) {
      hazardMult *= 0.88;
      hazardWarnings.push("Hazard: Elemental Penetration increases incoming elemental damage (0.88x).");
    }
    if (hasExtraChaos) {
      hazardMult *= 0.9;
      hazardWarnings.push("Hazard: Extra Chaos punishes non-CI builds with low chaos resistance (0.90x).");
    }
  }
  if (hasTempChains) {
    hazardMult *= 0.82;
    hazardWarnings.push("Temporal Chains slows clear speed; expect a discount unless heavily juiced (0.82x).");
  }
  hazardMult = Math.max(0.25, hazardMult);

  let midDiv = baseTierDiv * juiceMult * stateMult * hazardMult * stageFactor;
  let tierBand = classifyTierBandFromDiv(midDiv, divRate);
  if (tier <= 10 && juiceIndex < 1.5 && !(meta.deliriousPct && meta.deliriousPct > 0)) {
    tierBand = "vendor";
    midDiv = Math.min(midDiv, 2 / divRate);
  }

  let minDiv = tierBand === "vendor" ? 0 : midDiv * 0.65;
  let maxDiv =
    tierBand === "vendor"
      ? tier <= 10
        ? Math.min(2 / divRate, Math.max(1 / divRate, midDiv * 1.6))
        : midDiv * 1.52
      : midDiv * 1.52;

  const bucketKey = `${resolvedPoolName.toLowerCase()}::t${tier}`;
  [minDiv, maxDiv] = applyCalibration(minDiv, maxDiv, stage, tierBand, bucketKey, input.calibration);

  const priceFields = formatEndgamePriceFields(minDiv, maxDiv, divRate, input.chaos_per_divine, tierBand);

  const tradeLink = buildTrade2SearchUrl({
    league: input.league,
    category: "Waystones",
    min_waystone_tier: tier,
    max_waystone_tier: tier,
    ...(meta.packSizePct ? { min_pack_size: Math.floor(meta.packSizePct * 0.85) } : {}),
    ...(meta.monsterRarityPct ? { min_monster_rarity: Math.floor(meta.monsterRarityPct * 0.85) } : {}),
    ...(meta.monsterEffectivenessPct ? { min_monster_effectiveness: Math.floor(meta.monsterEffectivenessPct * 0.85) } : {}),
    ...(meta.itemRarityPct ? { min_waystone_iir: Math.floor(meta.itemRarityPct * 0.85) } : {}),
    ...(meta.waystoneDropPct ? { min_waystone_drop: Math.floor(meta.waystoneDropPct * 0.85) } : {}),
    ...(meta.revivesAvailable != null ? { min_revives: meta.revivesAvailable } : {}),
    corrupted: item.corrupted ? true : undefined,
  });

  const sellingTips: string[] = [...stateNotes, ...hazardWarnings];
  const lootDiag = diagnoseWaystoneLoot(item);
  if (lootDiag.isAllSuffixBrick) {
    sellingTips.push(
      `All-suffix Waystone (0 prefixes, ${lootDiag.suffixCount} suffixes): suffixes mostly add Waystone Drop Chance (+${lootDiag.waystoneDropPct}%) and danger rather than rare-monster loot — do not treat this as a juiced farm map.`,
    );
  } else if (lootDiag.isLowLootBrick && tier >= 14) {
    sellingTips.push(
      `Low-loot high-tier Waystone (+${lootDiag.itemRarityPct}% Item Rarity, +${lootDiag.packSizePct}% Pack Size, +${lootDiag.monsterEffectivenessPct}% Effectiveness): upgrade loot modifiers before worrying about T16 or Irradiated Tablets.`,
    );
  }
  if (hazardMult <= 0.48) {
    sellingTips.push(
      "Brick / narrow-buyer verdict: lethal hazard combo restricts this Waystone to immune archetypes. Price steeply below clean comps or reroll/vendor unless heavily juiced T16.",
    );
  } else if (tier >= 15 && juiceIndex >= 3.5 && hazardMult >= 0.82) {
    sellingTips.push(
      "Sellable high-juice Waystone: clean modifier set with strong juice index — list near the top of the range.",
    );
  } else if (tier <= 10 && juiceIndex < 1.5) {
    sellingTips.push("Low-tier bulk Waystone (T1–T10): sell in bulk tabs rather than listing individually.");
  }

  return {
    item,
    league: tradeLink.league,
    resolvedPool: pool?.itemClass ?? resolvedPoolName,
    leagueStage: stage,
    pricingMethod: "heuristic_fallback",
    priceSource: "heuristic",
    zeroCompFallback: true,
    confidence: "low",
    tierBand,
    ...priceFields,
    divineInExalted: divRate,
    defenseCeilingRatio: null,
    totalResistance: 0,
    resistances: ZERO_RES,
    rateSource: isValidPositiveFinite(input.divine_in_exalted) ? "input" : "stage_default",
    synergyScore: Math.round(juiceIndex * 100) / 10,
    metaDemandMultiplier: Math.round(stateMult * hazardMult * 100) / 100,
    metaDemandBuilds: [],
    metaDemandReasons: [...stateNotes, ...hazardWarnings],
    modBreakdown,
    sellingTips,
    tradeSearchUrl: tradeLink.url,
    caveat: `Waystone Tier ${tier} zero-comp valuation (juice index ${juiceIndex.toFixed(2)}, hazard mult ${hazardMult.toFixed(2)}x). Cross-check live Trade2 listings via tradeSearchUrl.`,
  };
}

export interface TabletModRollAssessment {
  line: string;
  key: string | null;
  value: number;
  min: number;
  max: number;
  /** Roll percentile within [min, max], clamped to 0..100. */
  rollPct: number;
  tier: "floor" | "mid" | "high";
}

export interface TabletRollQualityReport {
  tabletType: TabletType | null;
  mods: TabletModRollAssessment[];
  floorRolledMods: TabletModRollAssessment[];
  highRolledMods: TabletModRollAssessment[];
  meanRollPct: number | null;
  weakestMod: TabletModRollAssessment | null;
  summary: string;
}

const INLINE_ROLL_RANGE_RE = /(-?\d+(?:\.\d+)?)\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/;

/**
 * Evaluates how well a Tablet's numeric affixes rolled within their possible `[min, max]` ranges.
 * Prefers explicit inline Ctrl+Alt+C ranges (`10(5-20)`) and falls back to `TABLET_MOD_RULES` ranges.
 */
export function evaluateTabletRollQuality(
  item: Pick<ParsedPoe2Item, "itemClass" | "baseType" | "name" | "rarity" | "tabletMeta" | "explicits" | "desecrated" | "fracturedMods">,
): TabletRollQualityReport {
  const tabletType = inferTabletType(item);
  const lines = [...new Set([...item.explicits, ...item.desecrated, ...(item.fracturedMods ?? [])])];
  const mods: TabletModRollAssessment[] = [];

  for (const line of lines) {
    const cleaned = line.replace(/(?<=\d)\([+-]?\d+(?:\.\d+)?(?:-[+-]?\d+(?:\.\d+)?)?\)/g, "").trim();
    const matchedRule = TABLET_MOD_RULES.find((r) => r.pattern.test(cleaned)) ?? null;

    let value: number | null = null;
    let min: number | null = null;
    let max: number | null = null;

    const inlineMatch = line.match(INLINE_ROLL_RANGE_RE);
    if (inlineMatch) {
      value = Number(inlineMatch[1]);
      const a = Number(inlineMatch[2]);
      const b = Number(inlineMatch[3]);
      min = Math.min(a, b);
      max = Math.max(a, b);
    } else if (matchedRule?.range) {
      const m = cleaned.match(matchedRule.pattern);
      if (m && m[1] != null) {
        value = Number(m[1]);
        const [lo, hi] = matchedRule.range;
        min = Math.min(lo, hi);
        max = Math.max(lo, hi);
      }
    }

    if (
      value === null ||
      min === null ||
      max === null ||
      !Number.isFinite(value) ||
      !Number.isFinite(min) ||
      !Number.isFinite(max) ||
      max <= min
    ) {
      continue;
    }

    const rollPct = Math.round(clamp((value - min) / (max - min), 0, 1) * 100);
    const tier: TabletModRollAssessment["tier"] = rollPct <= 25 ? "floor" : rollPct >= 75 ? "high" : "mid";
    mods.push({
      line,
      key: matchedRule?.key ?? null,
      value,
      min,
      max,
      rollPct,
      tier,
    });
  }

  const floorRolledMods = mods.filter((m) => m.tier === "floor");
  const highRolledMods = mods.filter((m) => m.tier === "high");
  const meanRollPct =
    mods.length > 0 ? Math.round(mods.reduce((acc, m) => acc + m.rollPct, 0) / mods.length) : null;
  const weakestMod =
    mods.length > 0 ? mods.reduce((w, cur) => (cur.rollPct < w.rollPct ? cur : w)) : null;

  let summary: string;
  if (mods.length === 0) {
    summary = "No ranged Tablet modifiers detected to score roll quality.";
  } else if (floorRolledMods.length > 0 && weakestMod) {
    summary = `${floorRolledMods.length}/${mods.length} ranged Tablet mod(s) are floor-rolled (<=25%); weakest is ${weakestMod.value} in ${weakestMod.min}-${weakestMod.max} (${weakestMod.rollPct}%). Mean roll: ${meanRollPct}%.`;
  } else {
    summary = `Mean Tablet roll quality: ${meanRollPct}% across ${mods.length} ranged mod(s) (${highRolledMods.length} high-rolled).`;
  }

  return {
    tabletType,
    mods,
    floorRolledMods,
    highRolledMods,
    meanRollPct,
    weakestMod,
    summary,
  };
}

export interface WaystoneLootDiagnosticOptions {
  /** True when the Atlas node is Irradiated (+1 area level). */
  irradiated?: boolean;
  /** True when the Atlas node has Corruption (+1 area level). */
  corruptedArea?: boolean;
}

export type WaystoneLootPriorityFix = "fix_waystone_mods" | "upgrade_to_t16" | "add_irradiated" | "ready";

export interface WaystoneLootDiagnostic {
  tier: number;
  baseAreaLevel: number;
  effectiveAreaLevel: number;
  prefixCount: number;
  suffixCount: number;
  itemRarityPct: number;
  packSizePct: number;
  monsterRarityPct: number;
  monsterEffectivenessPct: number;
  waystoneDropPct: number;
  isAllSuffixBrick: boolean;
  isLowLootBrick: boolean;
  /** True at area level 75+ (T11+), where high-tier Ritual Omens like Omen of Whittling begin appearing. */
  omenOfWhittlingEligible: boolean;
  /** True at area level 81+, unlocking top-end Wombgift and base item level drops. */
  highIlvlWombgiftReady: boolean;
  priorityFix: WaystoneLootPriorityFix;
  reasons: string[];
}

/**
 * Diagnoses whether a Waystone is actually juiced for monster/rare loot versus an
 * all-suffix / Waystone-drop-heavy brick, and reports effective area-level breakpoints
 * (`T11 = 75` for Omen of Whittling, `T15 = 79`, `T16 = 80`, `+1` Irradiated, `+1` Corrupted area).
 */
export function diagnoseWaystoneLoot(
  item: Pick<ParsedPoe2Item, "waystoneMeta" | "explicits" | "desecrated" | "affixHints">,
  opts: WaystoneLootDiagnosticOptions = {},
): WaystoneLootDiagnostic {
  const meta = item.waystoneMeta ?? {};
  const tier = clamp(Math.round(meta.tier ?? 15), 1, 16);
  const baseAreaLevel = waystoneTierAreaLevel(tier);
  const effectiveAreaLevel = baseAreaLevel + (opts.irradiated ? 1 : 0) + (opts.corruptedArea ? 1 : 0);

  const allLines = [...new Set([...item.explicits, ...item.desecrated])];
  let prefixCount = 0;
  let suffixCount = 0;
  for (const line of allLines) {
    const hintSide = item.affixHints?.[line]?.side;
    if (hintSide === "prefix") {
      prefixCount++;
    } else if (hintSide === "suffix") {
      suffixCount++;
    } else {
      const matched = matchWaystoneMod(line);
      if (matched?.side === "prefix") prefixCount++;
      else if (matched?.side === "suffix") suffixCount++;
    }
  }

  const itemRarityPct = Math.max(0, meta.itemRarityPct ?? 0);
  const packSizePct = Math.max(0, meta.packSizePct ?? 0);
  const monsterRarityPct = Math.max(0, meta.monsterRarityPct ?? 0);
  const monsterEffectivenessPct = Math.max(0, meta.monsterEffectivenessPct ?? 0);
  const waystoneDropPct = Math.max(0, meta.waystoneDropPct ?? 0);

  const isAllSuffixBrick = prefixCount === 0 && suffixCount >= 3;
  const isLowLootBrick =
    isAllSuffixBrick ||
    (itemRarityPct < 60 && packSizePct < 20 && monsterEffectivenessPct < 20 && monsterRarityPct < 30);

  const omenOfWhittlingEligible = effectiveAreaLevel >= 75;
  const highIlvlWombgiftReady = effectiveAreaLevel >= 81;

  const reasons: string[] = [];
  let priorityFix: WaystoneLootPriorityFix = "ready";

  if (isAllSuffixBrick) {
    priorityFix = "fix_waystone_mods";
    reasons.push(
      `0 prefixes and ${suffixCount} suffixes: suffixes mainly scale difficulty and Waystone Drop Chance (+${waystoneDropPct}%), not rare-monster loot.`,
    );
  } else if (isLowLootBrick) {
    priorityFix = "fix_waystone_mods";
    reasons.push(
      `Low monster loot multipliers (+${itemRarityPct}% Item Rarity, +${packSizePct}% Pack Size, +${monsterEffectivenessPct}% Effectiveness, +${monsterRarityPct}% Monster Rarity). Fix Waystone rolls before moving to T16 or Irradiated Tablets.`,
    );
  } else if (tier < 15) {
    priorityFix = "upgrade_to_t16";
    reasons.push(
      `Tier ${tier} (area level ${baseAreaLevel}) leaves loot and ilvl on the table; move up to well-rolled T15 (79) or T16 (80) Waystones.`,
    );
  } else if (!highIlvlWombgiftReady && tier < 16) {
    priorityFix = "upgrade_to_t16";
    reasons.push(
      `T15 well-rolled Waystone is fine for rare-loot volume; upgrade to well-rolled T16 (area level 80) when chasing higher-ilvl Wombgifts or bases.`,
    );
  } else if (!highIlvlWombgiftReady) {
    priorityFix = "add_irradiated";
    reasons.push(
      `Effective area level is ${effectiveAreaLevel}; add an Irradiated Tablet or run an Irradiated/Corrupted Atlas node to reach area level 81+.`,
    );
  } else {
    reasons.push(
      `Solid loot-rolled Waystone at effective area level ${effectiveAreaLevel} (high-ilvl Wombgifts and bases unlocked).`,
    );
  }

  if (!omenOfWhittlingEligible) {
    reasons.push(
      `Effective area level ${effectiveAreaLevel} is below 75 (T11): Ritual Omen of Whittling requires area level 75+.`,
    );
  }

  return {
    tier,
    baseAreaLevel,
    effectiveAreaLevel,
    prefixCount,
    suffixCount,
    itemRarityPct,
    packSizePct,
    monsterRarityPct,
    monsterEffectivenessPct,
    waystoneDropPct,
    isAllSuffixBrick,
    isLowLootBrick,
    omenOfWhittlingEligible,
    highIlvlWombgiftReady,
    priorityFix,
    reasons,
  };
}
