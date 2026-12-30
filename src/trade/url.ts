import { gzipSync } from "node:zlib";
import { loadBasesPack10 } from "../data/gamedata.js";
import { lookupBase } from "./defence.js";
import { POE2_TRADE2_OPTION_STATS } from "./trade2-stat-options.js";

/**
 * Deterministic, zero-API-call PoE2 Trade2 search & bulk exchange URL builder.
 *
 * Generates official `https://www.pathofexile.com/trade2/search/poe2/<league>?q=...` and
 * `/trade2/exchange/poe2/<league>?q=...` links without consuming GGG trade rate-limit budget.
 */

export interface Trade2StatFilterInput {
  id?: string;
  text?: string;
  stat?: string;
  mod?: string;
  name?: string;
  min?: number;
  max?: number;
  weight?: number;
  local?: boolean;
  fractured?: boolean;
  desecrated?: boolean;
  implicit?: boolean;
  enchant?: boolean;
  value?: { min?: number; max?: number; weight?: number };
}

export type Trade2SortOption =
  | "price_asc"
  | "price_desc"
  | "dps_desc"
  | "pdps_desc"
  | "edps_desc"
  | "es_desc"
  | "evasion_desc"
  | "armour_desc"
  | "weight_desc"
  | "indexed_desc"
  | "spirit_desc"
  | "block_desc"
  | "crit_desc"
  | "aps_desc"
  | (`stat.explicit.stat_${string}` & {});

export interface Trade2FilterBucket {
  disabled?: boolean;
  filters?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface Trade2ExtraFilters {
  type_filters?: Trade2FilterBucket;
  equipment_filters?: Trade2FilterBucket;
  misc_filters?: Trade2FilterBucket;
  req_filters?: Trade2FilterBucket;
  map_filters?: Trade2FilterBucket;
  trade_filters?: Trade2FilterBucket;
  [bucket: string]: unknown;
}

export interface Trade2SearchParams {
  league?: string;
  base_type?: string;
  unique_name?: string;
  category?: string;
  rarity?: "normal" | "magic" | "rare" | "unique" | "nonunique";
  min_ilvl?: number;
  max_ilvl?: number;
  max_level_req?: number;
  max_req_str?: number;
  seller_account?: string;
  min_quality?: number;
  min_sockets?: number;
  min_gem_sockets?: number;
  max_gem_sockets?: number;
  min_gem_level?: number;
  max_gem_level?: number;
  min_unidentified_tier?: number;
  max_unidentified_tier?: number;
  min_area_level?: number;
  max_area_level?: number;
  min_stack_size?: number;
  max_stack_size?: number;
  min_sanctum_gold?: number;
  min_rune_sockets?: number;
  min_total_augment_sockets?: number;
  min_dps?: number;
  min_pdps?: number;
  min_edps?: number;
  min_armour?: number;
  min_evasion?: number;
  min_es?: number;
  /** Upper bounds on equipment defences; `0` excludes items that carry that defence type. */
  max_armour?: number;
  max_evasion?: number;
  max_es?: number;
  min_spirit?: number;
  min_block?: number;
  min_ward?: number;
  min_charm_slots?: number;
  open_prefixes?: number;
  open_suffixes?: number;
  open_affixes?: number;
  min_modifiers?: number;
  max_modifiers?: number;
  min_waystone_tier?: number;
  max_waystone_tier?: number;
  min_monster_rarity?: number;
  max_monster_rarity?: number;
  min_monster_effectiveness?: number;
  max_monster_effectiveness?: number;
  min_pack_size?: number;
  max_pack_size?: number;
  min_waystone_iir?: number;
  max_waystone_iir?: number;
  min_revives?: number;
  max_revives?: number;
  min_waystone_drop?: number;
  max_waystone_drop?: number;
  stats?: Array<Trade2StatFilterInput | string | unknown> | Record<string, unknown> | string;
  any_stats?: Array<Trade2StatFilterInput | string | unknown> | string;
  min_any_match?: number;
  weighted_stats?: Array<Trade2StatFilterInput | unknown> | Record<string, number>;
  min_weighted_sum?: number;
  weight_mode?: "weight" | "weight2";
  exclude_stats?: Array<Trade2StatFilterInput | string | unknown> | string;
  exclude_locked_sockets?: boolean;
  exclude_base_types?: string[];
  timeless_seeds?: {
    jewel: TimelessJewelKind;
    leader: string;
    seeds: number[];
    chunk_size?: number;
  };
  corrupted?: boolean;
  uncorrupted?: boolean;
  twice_corrupted?: boolean;
  fractured?: boolean;
  mirrored?: boolean;
  non_mirrored?: boolean;
  desecrated?: boolean;
  sanctified?: boolean;
  unrevealed?: boolean;
  identified?: boolean;
  crafted?: boolean;
  /** Cultivated Vaal Unique (`misc_filters.filters.mutated`). */
  mutated?: boolean;
  indexed?: string;
  collapse?: boolean;
  sale_type?: "any" | "priced_with_info" | "unpriced" | null;
  max_price?: string | { amount: number; currency: string };
  status?: "securable" | "available" | "onlineleague" | "online" | "any";
  sort?: Trade2SortOption | string;
  live?: boolean;
  /** Extra raw Trade2 filter buckets (e.g. `equipment_filters`, `req_filters`). */
  filters?: Trade2ExtraFilters;
  /** Direct Trade2 filter buckets (also populated when MCP flattens `args.filters`). */
  type_filters?: Trade2FilterBucket;
  equipment_filters?: Trade2FilterBucket;
  misc_filters?: Trade2FilterBucket;
  req_filters?: Trade2FilterBucket;
  map_filters?: Trade2FilterBucket;
  trade_filters?: Trade2FilterBucket;
}

export interface ResolvedTrade2Stat {
  input: string;
  id: string;
  /** All equivalent twin IDs when Trade2 lists exact duplicate `(domain, text)` entries. */
  ids?: string[];
  text: string;
  matchType: "id" | "exact" | "alias" | "fuzzy";
  scope?: "local" | "global";
  min?: number;
  max?: number;
  weight?: number;
  negateBounds?: boolean;
}

export interface Trade2LinkResult {
  url: string;
  live_url?: string;
  league: string;
  title: string;
  filters: string[];
  query: Record<string, unknown>;
  resolved_stats?: ResolvedTrade2Stat[];
  unresolved_stats?: string[];
  stat_candidates?: Record<string, Trade2StatCandidate[]>;
  warnings?: string[];
}

/**
 * Single canonical PoE2 league definition shared across trade URLs, live prices, meta, and item pricing.
 * Override at runtime via explicit `league` arg, `POE2_LEAGUE`, or `POE_LEAGUE`.
 */
export const DEFAULT_POE2_LEAGUE = "Conquerors of Wraeclast";

/**
 * PoE2 challenge leagues ordered newest-first for deterministic fallback when upstream APIs
 * report no league with `IsCurrent: true` (e.g. between-league / pre-launch cutover windows).
 */
export const POE2_LEAGUE_CHRONOLOGY: readonly string[] = [
  "Conquerors of Wraeclast",
  "Forbidden Rites",
  "Runes of Aldur",
  "Fate of the Vaal",
  "Rise of the Abyssal",
  "Dawn of the Hunt",
];

const BASE_LEAGUE_ALIASES: Record<string, string> = {
  conquerors: "Conquerors of Wraeclast",
  "conquerors of wraeclast": "Conquerors of Wraeclast",
  conquerorsofwraeclast: "Conquerors of Wraeclast",
  cow: "Conquerors of Wraeclast",
  forbidden: "Forbidden Rites",
  "forbidden rites": "Forbidden Rites",
  forbiddenrites: "Forbidden Rites",
  fr: "Forbidden Rites",
  runes: "Runes of Aldur",
  "runes of aldur": "Runes of Aldur",
  runesofaldur: "Runes of Aldur",
  rota: "Runes of Aldur",
  vaal: "Fate of the Vaal",
  "fate of the vaal": "Fate of the Vaal",
  fateofthevaal: "Fate of the Vaal",
  abyssal: "Rise of the Abyssal",
  "rise of the abyssal": "Rise of the Abyssal",
  riseoftheabyssal: "Rise of the Abyssal",
  dawn: "Dawn of the Hunt",
  hunt: "Dawn of the Hunt",
  "dawn of the hunt": "Dawn of the Hunt",
  dawnofthehunt: "Dawn of the Hunt",
  std: "Standard",
  standard: "Standard",
  hc: "Hardcore",
  hardcore: "Hardcore",
};

export function normalizeLeagueKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function resolveTradeLeague(league?: string, defaultLeague?: string): string {
  const raw =
    league?.trim() ||
    defaultLeague?.trim() ||
    process.env.POE2_LEAGUE?.trim() ||
    process.env.POE_LEAGUE?.trim() ||
    DEFAULT_POE2_LEAGUE;

  const lower = raw.toLowerCase().replace(/\s+/g, " ");
  if (BASE_LEAGUE_ALIASES[lower]) return BASE_LEAGUE_ALIASES[lower]!;

  // Handle prefixed mode variants like "HC Forbidden", "SSF Conquerors", "HC SSF Runes", or suffixed "forbiddenriteshc"
  const prefixMatch = lower.match(/^(hc\s+ssf|hardcore\s+ssf|hc|hardcore|ssf)\s+(.+)$/);
  if (prefixMatch) {
    const modeRaw = prefixMatch[1]!;
    const rest = prefixMatch[2]!.trim();
    const resolvedBase = BASE_LEAGUE_ALIASES[rest] ?? BASE_LEAGUE_ALIASES[normalizeLeagueKey(rest)];
    if (resolvedBase) {
      const modePrefix = modeRaw.includes("ssf") && (modeRaw.includes("hc") || modeRaw.includes("hardcore"))
        ? "HC SSF"
        : modeRaw.includes("ssf")
          ? "SSF"
          : "HC";
      return `${modePrefix} ${resolvedBase}`;
    }
  }

  const slug = normalizeLeagueKey(raw);
  if (BASE_LEAGUE_ALIASES[slug]) return BASE_LEAGUE_ALIASES[slug]!;
  if (slug.endsWith("hcssf")) {
    const base = BASE_LEAGUE_ALIASES[slug.slice(0, -5)];
    if (base) return `HC SSF ${base}`;
  } else if (slug.endsWith("ssf")) {
    const base = BASE_LEAGUE_ALIASES[slug.slice(0, -3)];
    if (base) return `SSF ${base}`;
  } else if (slug.endsWith("hc")) {
    const base = BASE_LEAGUE_ALIASES[slug.slice(0, -2)];
    if (base) return `HC ${base}`;
  }

  return raw;
}

export const CURRENCY_ALIASES: Record<string, string> = {
  ex: "exalted",
  exalt: "exalted",
  exalts: "exalted",
  exalted: "exalted",
  "exalted-orb": "exalted",
  "exalted orb": "exalted",
  "exalted orbs": "exalted",
  "greater exalt": "greater-exalted-orb",
  "greater exalts": "greater-exalted-orb",
  "greater exalted": "greater-exalted-orb",
  "greater exalted orb": "greater-exalted-orb",
  "greater exalted orbs": "greater-exalted-orb",
  "greater-exalted-orb": "greater-exalted-orb",
  "perfect exalt": "perfect-exalted-orb",
  "perfect exalts": "perfect-exalted-orb",
  "perfect exalted": "perfect-exalted-orb",
  "perfect exalted orb": "perfect-exalted-orb",
  "perfect exalted orbs": "perfect-exalted-orb",
  "perfect-exalted-orb": "perfect-exalted-orb",
  div: "divine",
  divs: "divine",
  divine: "divine",
  divines: "divine",
  "divine-orb": "divine",
  "divine orb": "divine",
  "divine orbs": "divine",
  d: "divine",
  c: "chaos",
  chaos: "chaos",
  "chaos-orb": "chaos",
  "chaos orb": "chaos",
  "chaos orbs": "chaos",
  "greater chaos": "greater-chaos-orb",
  "greater chaos orb": "greater-chaos-orb",
  "greater chaos orbs": "greater-chaos-orb",
  "greater-chaos-orb": "greater-chaos-orb",
  "perfect chaos": "perfect-chaos-orb",
  "perfect chaos orb": "perfect-chaos-orb",
  "perfect chaos orbs": "perfect-chaos-orb",
  "perfect-chaos-orb": "perfect-chaos-orb",
  annul: "annul",
  annuls: "annul",
  annulment: "annul",
  "orb-of-annulment": "annul",
  "orb of annulment": "annul",
  alch: "alch",
  alchs: "alch",
  "orb-of-alchemy": "alch",
  "orb of alchemy": "alch",
  regal: "regal",
  regals: "regal",
  "regal-orb": "regal",
  "regal orb": "regal",
  "greater regal": "greater-regal-orb",
  "greater regal orb": "greater-regal-orb",
  "greater regal orbs": "greater-regal-orb",
  "greater-regal-orb": "greater-regal-orb",
  "perfect regal": "perfect-regal-orb",
  "perfect regal orb": "perfect-regal-orb",
  "perfect regal orbs": "perfect-regal-orb",
  "perfect-regal-orb": "perfect-regal-orb",
  transmute: "transmute",
  "orb of transmutation": "transmute",
  "orb-of-transmutation": "transmute",
  "greater transmute": "greater-orb-of-transmutation",
  "greater orb of transmutation": "greater-orb-of-transmutation",
  "greater-orb-of-transmutation": "greater-orb-of-transmutation",
  "perfect transmute": "perfect-orb-of-transmutation",
  "perfect orb of transmutation": "perfect-orb-of-transmutation",
  "perfect-orb-of-transmutation": "perfect-orb-of-transmutation",
  aug: "aug",
  "orb of augmentation": "aug",
  "orb-of-augmentation": "aug",
  "greater aug": "greater-orb-of-augmentation",
  "greater orb of augmentation": "greater-orb-of-augmentation",
  "greater-orb-of-augmentation": "greater-orb-of-augmentation",
  "perfect aug": "perfect-orb-of-augmentation",
  "perfect orb of augmentation": "perfect-orb-of-augmentation",
  "perfect-orb-of-augmentation": "perfect-orb-of-augmentation",
  "lesser jewellers": "lesser-jewellers-orb",
  "lesser jeweller's orb": "lesser-jewellers-orb",
  "lesser jewellers orb": "lesser-jewellers-orb",
  "lesser-jewellers-orb": "lesser-jewellers-orb",
  "greater jewellers": "greater-jewellers-orb",
  "greater jeweller's orb": "greater-jewellers-orb",
  "greater jewellers orb": "greater-jewellers-orb",
  "greater-jewellers-orb": "greater-jewellers-orb",
  "perfect jewellers": "perfect-jewellers-orb",
  "perfect jeweller's orb": "perfect-jewellers-orb",
  "perfect jewellers orb": "perfect-jewellers-orb",
  "perfect-jewellers-orb": "perfect-jewellers-orb",
  fracture: "fracturing-orb",
  fracturing: "fracturing-orb",
  "fracturing orb": "fracturing-orb",
  "fracturing orbs": "fracturing-orb",
  "fracturing-orb": "fracturing-orb",
  chance: "chance",
  "orb of chance": "chance",
  "orb-of-chance": "chance",
  gcp: "gcp",
  "gemcutter's prism": "gcp",
  "gemcutters prism": "gcp",
  bauble: "bauble",
  "glassblower's bauble": "bauble",
  "glassblowers bauble": "bauble",
  artificer: "artificers",
  artificers: "artificers",
  "artificer's orb": "artificers",
  "artificers orb": "artificers",
  "hinekora's lock": "hinekoras-lock",
  "hinekoras lock": "hinekoras-lock",
  "hinekoras-lock": "hinekoras-lock",
  vaal: "vaal",
  "vaal-orb": "vaal",
  "vaal orb": "vaal",
  mirror: "mirror",
  mirrors: "mirror",
  "mirror-of-kalandra": "mirror",
  "mirror of kalandra": "mirror",
  // 1.0.0 Crafting Currencies (Essence of the Breach, Alloys, Fluxes)
  "essence of the breach": "essence-of-the-breach",
  "essence-of-the-breach": "essence-of-the-breach",
  "breach essence": "essence-of-the-breach",
  "celestial alloy": "celestial-alloy",
  "celestial-alloy": "celestial-alloy",
  "swift alloy": "swift-alloy",
  "swift-alloy": "swift-alloy",
  "runic alloy": "runic-alloy",
  "runic-alloy": "runic-alloy",
  "adaptive alloy": "adaptive-alloy",
  "adaptive-alloy": "adaptive-alloy",
  "protective alloy": "protective-alloy",
  "protective-alloy": "protective-alloy",
  "expansive alloy": "expansive-alloy",
  "expansive-alloy": "expansive-alloy",
  "cyclonic alloy": "cyclonic-alloy",
  "cyclonic-alloy": "cyclonic-alloy",
  "prismatic alloy": "prismatic-alloy",
  "prismatic-alloy": "prismatic-alloy",
  "mystic alloy": "mystic-alloy",
  "mystic-alloy": "mystic-alloy",
  "sovereign alloy": "sovereign-alloy",
  "sovereign-alloy": "sovereign-alloy",
  "transcendent alloy": "transcendent-alloy",
  "transcendent-alloy": "transcendent-alloy",
  "the runebinder's alloy": "the-runebinders-alloy",
  "the runebinders alloy": "the-runebinders-alloy",
  "the-runebinders-alloy": "the-runebinders-alloy",
  "runebinder's alloy": "the-runebinders-alloy",
  "runebinders alloy": "the-runebinders-alloy",
  "the runefather's alloy": "the-runefathers-alloy",
  "the runefathers alloy": "the-runefathers-alloy",
  "the-runefathers-alloy": "the-runefathers-alloy",
  "runefather's alloy": "the-runefathers-alloy",
  "runefathers alloy": "the-runefathers-alloy",
  "chilling flux": "chilling-flux",
  "chilling-flux": "chilling-flux",
  "blazing flux": "blazing-flux",
  "blazing-flux": "blazing-flux",
  "crackling flux": "crackling-flux",
  "crackling-flux": "crackling-flux",
  "void flux": "void-flux",
  "void-flux": "void-flux",
  "perfect flux": "perfect-flux",
  "perfect-flux": "perfect-flux",
  // Conquerors of Wraeclast (1.0 / 1.0.0c) Reforging Currencies, Forgemarks & Bloodvials
  "sanguar resin": "sanguar-resin",
  "sanguar-resin": "sanguar-resin",
  "sanguar resin forgemark": "sanguar-resin",
  "sanguar thread": "sanguar-thread",
  "sanguar-thread": "sanguar-thread",
  "sanguar thread forgemark": "sanguar-thread",
  "sanguar oil": "sanguar-oil",
  "sanguar-oil": "sanguar-oil",
  "sanguar oil forgemark": "sanguar-oil",
  "crimson copper": "sanguar-resin",
  "crimson copper forgemark": "sanguar-resin",
  "crimson-copper-forgemark": "sanguar-resin",
  "forgemark of crimson copper": "sanguar-resin",
  "crimson leather": "sanguar-thread",
  "crimson leather forgemark": "sanguar-thread",
  "crimson-leather-forgemark": "sanguar-thread",
  "forgemark of crimson leather": "sanguar-thread",
  "crimson silver": "sanguar-oil",
  "crimson silver forgemark": "sanguar-oil",
  "crimson-silver-forgemark": "sanguar-oil",
  "forgemark of crimson silver": "sanguar-oil",
  "crimson iron forgemark": "crimson-iron-forgemark",
  "crimson-iron-forgemark": "crimson-iron-forgemark",
  "forgemark of crimson iron": "crimson-iron-forgemark",
  "scarlet hide forgemark": "scarlet-hide-forgemark",
  "scarlet-hide-forgemark": "scarlet-hide-forgemark",
  "forgemark of scarlet hide": "scarlet-hide-forgemark",
  "vermilion gold forgemark": "vermilion-gold-forgemark",
  "vermilion-gold-forgemark": "vermilion-gold-forgemark",
  "forgemark of vermilion gold": "vermilion-gold-forgemark",
  "sanguine iron forgemark": "sanguine-iron-forgemark",
  "sanguine-iron-forgemark": "sanguine-iron-forgemark",
  "forgemark of sanguine iron": "sanguine-iron-forgemark",
  "incurable hide forgemark": "incurable-hide-forgemark",
  "incurable-hide-forgemark": "incurable-hide-forgemark",
  "forgemark of incurable hide": "incurable-hide-forgemark",
  "auric gold forgemark": "auric-gold-forgemark",
  "auric-gold-forgemark": "auric-gold-forgemark",
  "forgemark of auric gold": "auric-gold-forgemark",
  "sovereign iron forgemark": "sovereign-iron-forgemark",
  "sovereign-iron-forgemark": "sovereign-iron-forgemark",
  "forgemark of sovereign iron": "sovereign-iron-forgemark",
  "undying hide forgemark": "undying-hide-forgemark",
  "undying-hide-forgemark": "undying-hide-forgemark",
  "forgemark of undying hide": "undying-hide-forgemark",
  "eternal gold forgemark": "eternal-gold-forgemark",
  "eternal-gold-forgemark": "eternal-gold-forgemark",
  "forgemark of eternal gold": "eternal-gold-forgemark",
  "bloodvial of komaki": "bloodvial-of-komaki",
  "bloodvial-of-komaki": "bloodvial-of-komaki",
  "bloodvial of eldra": "bloodvial-of-eldra",
  "bloodvial-of-eldra": "bloodvial-of-eldra",
  "bloodvial of rithva": "bloodvial-of-rithva",
  "bloodvial-of-rithva": "bloodvial-of-rithva",
  "bloodvial of sevira": "bloodvial-of-sevira",
  "bloodvial-of-sevira": "bloodvial-of-sevira",
};

function normalizeCurrency(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
  return (
    CURRENCY_ALIASES[key] ??
    raw
      .trim()
      .toLowerCase()
      .replace(/['’]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
  );
}

export const CATEGORY_ALIASES: Record<string, string> = {
  // 1.0.0 Shield 3-way split & Bucklers
  shield: "armour.shield",
  shields: "armour.shield",
  "tower shield": "armour.shield",
  "tower shields": "armour.shield",
  "crest shield": "armour.shield",
  "crest shields": "armour.shield",
  targe: "armour.shield",
  targes: "armour.shield",
  "shields (str)": "armour.shield",
  "shields (str/dex)": "armour.shield",
  "shields (str/int)": "armour.shield",
  "shields (str/dex/int)": "armour.shield",
  buckler: "armour.buckler",
  bucklers: "armour.buckler",

  // 1.0.0 Duelist & Shadow weapons + renamed Bladed Spear
  sword: "weapon.onesword",
  swords: "weapon.onesword",
  "one hand sword": "weapon.onesword",
  "one hand swords": "weapon.onesword",
  "one-hand sword": "weapon.onesword",
  "one-hand swords": "weapon.onesword",
  "one-handed sword": "weapon.onesword",
  "one-handed swords": "weapon.onesword",
  "1h sword": "weapon.onesword",
  "1h swords": "weapon.onesword",
  "two hand sword": "weapon.twosword",
  "two hand swords": "weapon.twosword",
  "two-hand sword": "weapon.twosword",
  "two-hand swords": "weapon.twosword",
  "two-handed sword": "weapon.twosword",
  "two-handed swords": "weapon.twosword",
  "2h sword": "weapon.twosword",
  "2h swords": "weapon.twosword",
  greatsword: "weapon.twosword",
  greatswords: "weapon.twosword",
  dagger: "weapon.dagger",
  daggers: "weapon.dagger",
  trap: "weapon.trap",
  traps: "weapon.trap",
  spear: "weapon.spear",
  spears: "weapon.spear",
  "bladed spear": "weapon.spear",
  "bladed spears": "weapon.spear",
  "sword spear": "weapon.spear",
  "sword spears": "weapon.spear",

  // Existing weapon / armour / accessory classes
  claw: "weapon.claw",
  claws: "weapon.claw",
  axe: "weapon.oneaxe",
  axes: "weapon.oneaxe",
  "one hand axe": "weapon.oneaxe",
  "one hand axes": "weapon.oneaxe",
  "one-handed axe": "weapon.oneaxe",
  "1h axe": "weapon.oneaxe",
  "two hand axe": "weapon.twoaxe",
  "two hand axes": "weapon.twoaxe",
  "two-handed axe": "weapon.twoaxe",
  "2h axe": "weapon.twoaxe",
  mace: "weapon.onemace",
  maces: "weapon.onemace",
  "one hand mace": "weapon.onemace",
  "one hand maces": "weapon.onemace",
  "one-handed mace": "weapon.onemace",
  "1h mace": "weapon.onemace",
  "two hand mace": "weapon.twomace",
  "two hand maces": "weapon.twomace",
  "two-handed mace": "weapon.twomace",
  "2h mace": "weapon.twomace",
  flail: "weapon.flail",
  flails: "weapon.flail",
  quarterstaff: "weapon.warstaff",
  quarterstaves: "weapon.warstaff",
  warstaff: "weapon.warstaff",
  "weapon.quarterstaff": "weapon.warstaff",
  "weapon.quarterstaves": "weapon.warstaff",
  talisman: "weapon.talisman",
  talismans: "weapon.talisman",
  bow: "weapon.bow",
  bows: "weapon.bow",
  crossbow: "weapon.crossbow",
  crossbows: "weapon.crossbow",
  wand: "weapon.wand",
  wands: "weapon.wand",
  sceptre: "weapon.sceptre",
  sceptres: "weapon.sceptre",
  scepter: "weapon.sceptre",
  scepters: "weapon.sceptre",
  "weapon.scepter": "weapon.sceptre",
  staff: "weapon.staff",
  staves: "weapon.staff",
  helmet: "armour.helmet",
  helmets: "armour.helmet",
  "armour.helm": "armour.helmet",
  "body armour": "armour.chest",
  "body armours": "armour.chest",
  "body armor": "armour.chest",
  "body armors": "armour.chest",
  "armour.body_armour": "armour.chest",
  "armour.bodyarmour": "armour.chest",
  glove: "armour.gloves",
  gloves: "armour.gloves",
  boot: "armour.boots",
  boots: "armour.boots",
  quiver: "armour.quiver",
  quivers: "armour.quiver",
  focus: "armour.focus",
  foci: "armour.focus",
  amulet: "accessory.amulet",
  amulets: "accessory.amulet",
  belt: "accessory.belt",
  belts: "accessory.belt",
  ring: "accessory.ring",
  rings: "accessory.ring",
  jewel: "jewel",
  jewels: "jewel",

  // Endgame items (Waystones & Tablets)
  waystone: "map.waystone",
  waystones: "map.waystone",
  tablet: "map.tablet",
  tablets: "map.tablet",
  "precursor tablet": "map.tablet",
  "precursor tablets": "map.tablet",
};

export function resolveTrade2Category(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const key = trimmed.toLowerCase().replace(/\s+/g, " ");
  return CATEGORY_ALIASES[key] ?? trimmed;
}

export const REMOVED_RITUAL_OMENS: Record<string, string> = {
  "omen-of-chaotic-rarity": "Omen of Chaotic Rarity",
  "omen-of-chaotic-quantity": "Omen of Chaotic Quantity",
  "omen-of-chaotic-monsters": "Omen of Chaotic Monsters",
  "omen-of-chaotic-effectiveness": "Omen of Chaotic Effectiveness",
};

function findRemovedRitualOmen(raw: string): string | null {
  const slug = normalizeCurrency(raw);
  return REMOVED_RITUAL_OMENS[slug] ?? null;
}

export interface Trade2StatDictionaryEntry {
  id: string;
  localId?: string;
  localScope?: "weapon" | "armour" | "shield" | "sceptre";
  beltImplicitId?: string;
  sanctumId?: string;
  jewelId?: string;
  text: string;
  aliases?: readonly string[];
  /** Aliases whose wording has the opposite sign from `text` (e.g. "fewer" vs "additional"); `min`/`max` are swapped and negated. */
  negatedAliases?: readonly string[];
}

/**
 * Verified official PoE2 Trade2 stat IDs sourced directly from
 * `https://www.pathofexile.com/api/trade2/data/stats`.
 */
export const POE2_TRADE2_STAT_ENTRIES: readonly Trade2StatDictionaryEntry[] = [
  // --- Pseudo totals ---
  {
    id: "pseudo.pseudo_total_elemental_resistance",
    text: "+#% total Elemental Resistance",
    aliases: ["total elemental resistance", "total elemental resistances", "total ele res", "ele res total"],
  },
  {
    id: "pseudo.pseudo_total_resistance",
    text: "+#% total Resistance",
    aliases: ["total resistance", "total resistances", "total res"],
  },
  {
    id: "pseudo.pseudo_total_fire_resistance",
    text: "+#% total to Fire Resistance",
    aliases: ["total fire resistance", "total fire res"],
  },
  {
    id: "pseudo.pseudo_total_cold_resistance",
    text: "+#% total to Cold Resistance",
    aliases: ["total cold resistance", "total cold res"],
  },
  {
    id: "pseudo.pseudo_total_lightning_resistance",
    text: "+#% total to Lightning Resistance",
    aliases: ["total lightning resistance", "total lightning res"],
  },
  {
    id: "pseudo.pseudo_total_chaos_resistance",
    text: "+#% total to Chaos Resistance",
    aliases: ["total chaos resistance", "total chaos res"],
  },
  {
    id: "pseudo.pseudo_total_all_elemental_resistances",
    text: "+#% total to all Elemental Resistances",
    aliases: ["total all elemental resistances", "total all res"],
  },
  {
    id: "pseudo.pseudo_total_life",
    text: "+# total maximum Life",
    aliases: ["total maximum life", "total life"],
  },
  {
    id: "pseudo.pseudo_total_mana",
    text: "+# total maximum Mana",
    aliases: ["total maximum mana", "total mana"],
  },
  {
    id: "pseudo.pseudo_total_energy_shield",
    text: "+# total maximum Energy Shield",
    aliases: ["total maximum energy shield", "total energy shield", "total es"],
  },
  {
    id: "pseudo.pseudo_increased_energy_shield",
    text: "#% total increased maximum Energy Shield",
    aliases: ["total increased maximum energy shield", "total increased es"],
  },
  {
    id: "pseudo.pseudo_total_strength",
    text: "+# total to Strength",
    aliases: ["total strength"],
  },
  {
    id: "pseudo.pseudo_total_dexterity",
    text: "+# total to Dexterity",
    aliases: ["total dexterity"],
  },
  {
    id: "pseudo.pseudo_total_intelligence",
    text: "+# total to Intelligence",
    aliases: ["total intelligence"],
  },
  {
    id: "pseudo.pseudo_total_all_attributes",
    text: "+# total to all Attributes",
    aliases: ["total all attributes"],
  },
  {
    id: "pseudo.pseudo_total_attributes",
    text: "+# total to Attributes",
    aliases: ["total attributes"],
  },
  {
    id: "pseudo.pseudo_number_of_empty_prefix_mods",
    text: "# Empty Prefix Modifiers",
    aliases: [
      "empty prefix",
      "empty prefixes",
      "open prefix",
      "open prefixes",
      "empty prefix modifier",
      "empty prefix modifiers",
      "open prefix slot",
      "open prefix slots",
      "empty prefix slot",
      "empty prefix slots",
    ],
  },
  {
    id: "pseudo.pseudo_number_of_empty_suffix_mods",
    text: "# Empty Suffix Modifiers",
    aliases: [
      "empty suffix",
      "empty suffixes",
      "open suffix",
      "open suffixes",
      "empty suffix modifier",
      "empty suffix modifiers",
      "open suffix slot",
      "open suffix slots",
      "empty suffix slot",
      "empty suffix slots",
    ],
  },
  {
    id: "pseudo.pseudo_number_of_empty_affix_mods",
    text: "# Empty Modifiers",
    aliases: [
      "empty modifier",
      "empty modifiers",
      "open affix",
      "open affixes",
      "open affix slot",
      "open affix slots",
      "empty affix",
      "empty affixes",
      "empty affix slot",
      "empty affix slots",
    ],
  },
  {
    id: "pseudo.pseudo_number_of_prefix_mods",
    text: "# Prefix Modifiers",
    aliases: ["prefix mods", "prefix modifiers", "number of prefix modifiers"],
  },
  {
    id: "pseudo.pseudo_number_of_suffix_mods",
    text: "# Suffix Modifiers",
    aliases: ["suffix mods", "suffix modifiers", "number of suffix modifiers"],
  },
  {
    id: "pseudo.pseudo_number_of_affix_mods",
    text: "# Modifiers",
    aliases: ["affix mods", "affix modifiers", "number of modifiers"],
  },
  {
    id: "pseudo.pseudo_number_of_fractured_mods",
    text: "# Fractured Modifiers",
    aliases: ["fractured mods", "fractured modifiers", "number of fractured modifiers"],
  },
  {
    id: "pseudo.pseudo_number_of_desecrated_mods",
    text: "# Desecrated Modifiers",
    aliases: ["desecrated mods", "desecrated modifiers", "number of desecrated modifiers"],
  },
  {
    id: "pseudo.pseudo_number_of_desecrated_prefix_mods",
    text: "# Desecrated Prefix Modifiers",
    aliases: ["desecrated prefix mods", "desecrated prefix modifiers"],
  },
  {
    id: "pseudo.pseudo_number_of_desecrated_suffix_mods",
    text: "# Desecrated Suffix Modifiers",
    aliases: ["desecrated suffix mods", "desecrated suffix modifiers"],
  },
  {
    id: "pseudo.pseudo_number_of_unrevealed_mods",
    text: "# Unrevealed Modifiers",
    aliases: ["unrevealed mods", "unrevealed modifiers", "number of unrevealed modifiers"],
  },
  {
    id: "pseudo.pseudo_number_of_unrevealed_prefix_mods",
    text: "# Unrevealed Prefix Modifiers",
    aliases: ["unrevealed prefix mods", "unrevealed prefix modifiers"],
  },
  {
    id: "pseudo.pseudo_number_of_unrevealed_suffix_mods",
    text: "# Unrevealed Suffix Modifiers",
    aliases: ["unrevealed suffix mods", "unrevealed suffix modifiers"],
  },
  {
    id: "pseudo.pseudo_number_of_crafted_mods",
    text: "# Crafted Modifiers",
    aliases: ["crafted mods", "crafted modifiers", "number of crafted modifiers"],
  },
  {
    id: "pseudo.pseudo_count_resistances",
    text: "# Resistances",
    aliases: ["count resistances", "number of resistances"],
  },
  {
    id: "pseudo.pseudo_count_elemental_resistances",
    text: "# Elemental Resistances",
    aliases: ["count elemental resistances", "number of elemental resistances"],
  },
  {
    id: "pseudo.pseudo_increased_movement_speed",
    text: "#% total increased Movement Speed",
    aliases: ["total increased movement speed", "total movement speed"],
  },

  // --- Flat Damage to Attacks (Rings, Gloves, Amulets, Quivers) ---
  {
    id: "explicit.stat_3032590688",
    text: "Adds # to # Physical Damage to Attacks",
    aliases: ["flat physical damage to attacks", "flat phys to attacks", "added physical damage to attacks"],
  },
  {
    id: "explicit.stat_1573130764",
    text: "Adds # to # Fire damage to Attacks",
    aliases: ["flat fire damage to attacks", "added fire damage to attacks"],
  },
  {
    id: "explicit.stat_4067062424",
    text: "Adds # to # Cold damage to Attacks",
    aliases: ["flat cold damage to attacks", "added cold damage to attacks"],
  },
  {
    id: "explicit.stat_1754445556",
    text: "Adds # to # Lightning damage to Attacks",
    aliases: ["flat lightning damage to attacks", "added lightning damage to attacks"],
  },
  {
    id: "explicit.stat_674553446",
    text: "Adds # to # Chaos Damage to Attacks",
    aliases: ["flat chaos damage to attacks", "added chaos damage to attacks"],
  },

  // --- Flat Weapon Damage ---
  {
    id: "explicit.stat_1940865751",
    text: "Adds # to # Physical Damage",
    aliases: ["flat physical damage", "added physical damage"],
  },
  {
    id: "explicit.stat_709508406",
    text: "Adds # to # Fire Damage",
    aliases: ["flat fire damage", "added fire damage"],
  },
  {
    id: "explicit.stat_1037193709",
    text: "Adds # to # Cold Damage",
    aliases: ["flat cold damage", "added cold damage"],
  },
  {
    id: "explicit.stat_3336890334",
    text: "Adds # to # Lightning Damage",
    aliases: ["flat lightning damage", "added lightning damage"],
  },
  {
    id: "explicit.stat_2223678961",
    text: "Adds # to # Chaos damage",
    aliases: ["flat chaos damage", "added chaos damage"],
  },

  // --- Increased & Gain Extra Damage ---
  {
    id: "explicit.stat_1310194496",
    localId: "explicit.stat_1509134228",
    localScope: "weapon",
    text: "#% increased Physical Damage",
    aliases: ["increased physical damage", "physical damage"],
  },
  {
    id: "explicit.stat_1310194496",
    text: "#% increased Global Physical Damage",
    aliases: ["increased global physical damage", "global physical damage"],
  },
  {
    id: "explicit.stat_387439868",
    text: "#% increased Elemental Damage with Attacks",
    aliases: ["elemental damage with attacks", "increased elemental damage with attack skills", "wed"],
  },
  {
    id: "explicit.stat_2886964002",
    text: "#% more Spell Damage",
    aliases: ["more spell damage"],
  },
  {
    id: "explicit.stat_1727490735",
    text: "#% more Spell Fire Damage",
    aliases: ["more spell fire damage"],
  },
  {
    id: "explicit.stat_1545988421",
    text: "#% more Spell Cold Damage",
    aliases: ["more spell cold damage"],
  },
  {
    id: "explicit.stat_3353271318",
    text: "#% more Spell Physical Damage",
    aliases: ["more spell physical damage"],
  },
  {
    id: "explicit.stat_2974417149",
    text: "#% increased Spell Damage",
    aliases: ["increased spell damage", "spell damage"],
  },
  {
    id: "explicit.stat_3962278098",
    text: "#% increased Fire Damage",
    aliases: ["increased fire damage", "fire damage"],
  },
  {
    id: "explicit.stat_3291658075",
    text: "#% increased Cold Damage",
    aliases: ["increased cold damage", "cold damage"],
  },
  {
    id: "explicit.stat_2231156303",
    text: "#% increased Lightning Damage",
    aliases: ["increased lightning damage", "lightning damage"],
  },
  {
    id: "explicit.stat_736967255",
    text: "#% increased Chaos Damage",
    aliases: ["increased chaos damage", "chaos damage"],
  },
  {
    id: "explicit.stat_3141070085",
    text: "#% increased Elemental Damage",
    aliases: ["increased elemental damage", "elemental damage"],
  },
  {
    id: "explicit.stat_1839076647",
    text: "#% increased Projectile Damage",
    aliases: ["increased projectile damage", "projectile damage"],
  },
  {
    id: "explicit.stat_1002362373",
    text: "#% increased Melee Damage",
    aliases: ["increased melee damage", "melee damage"],
  },
  {
    id: "explicit.stat_2843214518",
    text: "#% increased Attack Damage",
    aliases: ["increased attack damage", "attack damage"],
  },
  {
    id: "explicit.stat_4188894176",
    text: "#% increased Damage with Bows",
    aliases: ["damage with bows"],
  },
  {
    id: "explicit.stat_1241625305",
    text: "#% increased Damage with Bow Skills",
    aliases: ["damage with bow skills"],
  },
  {
    id: "explicit.stat_427684353",
    text: "#% increased Damage with Crossbows",
    aliases: ["damage with crossbows"],
  },
  {
    id: "explicit.stat_2696027455",
    text: "#% increased Damage with Spears",
    aliases: ["damage with spears"],
  },
  {
    id: "explicit.stat_1181419800",
    text: "#% increased Damage with Maces",
    aliases: ["damage with maces"],
  },
  {
    id: "explicit.stat_3015669065",
    text: "Gain #% of Damage as Extra Fire Damage",
    aliases: ["extra fire damage", "gain damage as extra fire"],
  },
  {
    id: "explicit.stat_2505884597",
    text: "Gain #% of Damage as Extra Cold Damage",
    aliases: ["extra cold damage", "gain damage as extra cold"],
  },
  {
    id: "explicit.stat_3278136794",
    text: "Gain #% of Damage as Extra Lightning Damage",
    aliases: ["extra lightning damage", "gain damage as extra lightning"],
  },
  {
    id: "explicit.stat_3398787959",
    text: "Gain #% of Damage as Extra Chaos Damage",
    aliases: ["extra chaos damage", "gain damage as extra chaos"],
  },
  {
    id: "explicit.stat_4019237939",
    text: "Gain #% of Damage as Extra Physical Damage",
    aliases: ["extra physical damage", "gain damage as extra physical"],
  },

  // --- Speed & Critical ---
  {
    id: "explicit.stat_681332047",
    localId: "explicit.stat_210067635",
    localScope: "weapon",
    text: "#% increased Attack Speed",
    aliases: ["increased attack speed", "attack speed"],
  },
  {
    id: "explicit.stat_3759735052",
    text: "#% increased Attack Speed with Bows",
    aliases: ["attack speed with bows", "increased attack speed with bows"],
  },
  {
    id: "explicit.stat_1135928777",
    text: "#% increased Attack Speed with Crossbows",
    aliases: ["attack speed with crossbows", "increased attack speed with crossbows"],
  },
  {
    id: "explicit.stat_1165163804",
    text: "#% increased Attack Speed with Spears",
    aliases: ["attack speed with spears", "increased attack speed with spears"],
  },
  {
    id: "explicit.stat_3283482523",
    text: "#% increased Attack Speed with Quarterstaves",
    aliases: ["attack speed with quarterstaves", "increased attack speed with quarterstaves"],
  },
  {
    id: "explicit.stat_970213192",
    text: "#% increased Skill Speed",
    aliases: ["skill speed", "increased skill speed"],
  },
  {
    id: "explicit.stat_1207554355",
    text: "#% increased Arrow Speed",
    aliases: ["arrow speed", "increased arrow speed"],
  },
  {
    id: "explicit.stat_3192728503",
    text: "#% increased Crossbow Reload speed",
    aliases: ["crossbow reload speed", "reload speed", "increased reload speed"],
  },
  {
    id: "explicit.stat_2891184298",
    text: "#% increased Cast Speed",
    aliases: ["increased cast speed", "cast speed"],
  },
  {
    id: "explicit.stat_2250533757",
    sanctumId: "sanctum.stat_1416455556",
    text: "#% increased Movement Speed",
    aliases: [
      "increased movement speed",
      "movement speed",
      "move speed",
      "players have #% increased movement speed",
      "players have increased movement speed",
    ],
  },
  {
    id: "explicit.stat_587431675",
    localId: "explicit.stat_2375316951",
    localScope: "weapon",
    text: "#% increased Critical Hit Chance",
    aliases: [
      "increased critical hit chance",
      "critical hit chance",
      "crit chance",
      "increased critical strike chance",
      "local critical hit chance",
      "local crit chance",
      "local increased critical hit chance",
      "weapon critical hit chance",
      "weapon crit chance",
      "global critical hit chance",
      "global crit chance",
    ],
  },
  {
    id: "explicit.stat_737908626",
    text: "#% increased Critical Hit Chance for Spells",
    aliases: ["spell crit chance", "critical hit chance for spells", "increased critical strike chance for spells"],
  },
  {
    id: "explicit.stat_2194114101",
    text: "#% increased Critical Hit Chance for Attacks",
    aliases: ["attack crit chance", "critical hit chance for attacks"],
  },
  {
    id: "explicit.stat_518292764",
    text: "#% to Critical Hit Chance",
    aliases: [
      "flat critical hit chance",
      "base critical hit chance",
      "+#% to critical hit chance",
      "legacy weapon critical hit chance",
      "legacy crit chance",
    ],
  },
  {
    id: "explicit.stat_3556824919",
    text: "#% increased Critical Damage Bonus",
    aliases: ["critical damage bonus", "crit damage", "crit damage bonus", "critical strike multiplier", "crit multi"],
  },
  {
    id: "explicit.stat_274716455",
    text: "#% increased Critical Spell Damage Bonus",
    aliases: ["spell crit damage", "critical spell damage bonus"],
  },
  {
    id: "explicit.stat_3714003708",
    text: "#% increased Critical Damage Bonus for Attack Damage",
    aliases: ["attack crit damage", "critical damage bonus for attacks"],
  },
  {
    id: "explicit.stat_2694482655",
    text: "#% to Critical Damage Bonus",
    aliases: ["+#% to critical damage bonus"],
  },

  // --- Life / Mana / Energy Shield / Spirit ---
  {
    id: "explicit.stat_3299347043",
    text: "# to maximum Life",
    aliases: ["maximum life", "max life", "life", "flat life"],
  },
  {
    id: "explicit.stat_983749596",
    text: "#% increased maximum Life",
    aliases: ["increased maximum life", "percent life", "% maximum life"],
  },
  {
    id: "explicit.stat_1050105434",
    text: "# to maximum Mana",
    aliases: ["maximum mana", "max mana", "mana"],
  },
  {
    id: "explicit.stat_2748665614",
    text: "#% increased maximum Mana",
    aliases: ["increased maximum mana", "% maximum mana"],
  },
  {
    id: "explicit.stat_3489782002",
    localId: "explicit.stat_4052037485",
    localScope: "armour",
    text: "# to maximum Energy Shield",
    aliases: ["maximum energy shield", "max energy shield", "flat energy shield", "flat es"],
  },
  {
    id: "explicit.stat_2482852589",
    localId: "explicit.stat_4015621042",
    localScope: "armour",
    text: "#% increased Energy Shield",
    aliases: ["increased energy shield", "energy shield"],
  },
  {
    id: "explicit.stat_2482852589",
    text: "#% increased maximum Energy Shield",
    aliases: ["increased maximum energy shield", "% maximum energy shield"],
  },
  {
    id: "explicit.stat_3981240776",
    text: "# to Spirit",
    aliases: ["spirit", "flat spirit", "maximum spirit"],
  },
  {
    id: "explicit.stat_1416406066",
    localId: "explicit.stat_3984865854",
    localScope: "sceptre",
    text: "#% increased Spirit",
    aliases: ["increased spirit"],
  },

  // --- Defences & Block ---
  {
    id: "explicit.stat_809229260",
    localId: "explicit.stat_3484657501",
    localScope: "armour",
    text: "# to Armour",
    aliases: ["flat armour", "flat armor", "# to armor"],
  },
  {
    id: "explicit.stat_2866361420",
    localId: "explicit.stat_1062208444",
    localScope: "armour",
    text: "#% increased Armour",
    aliases: ["increased armour", "increased armor", "#% increased armor", "armour", "armor"],
  },
  {
    id: "explicit.stat_2144192055",
    localId: "explicit.stat_53045048",
    localScope: "armour",
    text: "# to Evasion Rating",
    aliases: ["flat evasion", "flat evasion rating", "# to evasion"],
  },
  {
    id: "explicit.stat_2106365538",
    localId: "explicit.stat_124859000",
    localScope: "armour",
    text: "#% increased Evasion Rating",
    aliases: ["increased evasion rating", "increased evasion", "#% increased evasion", "evasion"],
  },
  {
    id: "explicit.stat_2451402625",
    text: "#% increased Armour and Evasion",
    aliases: ["increased armour and evasion", "armour and evasion"],
  },
  {
    id: "explicit.stat_3321629045",
    text: "#% increased Armour and Energy Shield",
    aliases: ["increased armour and energy shield", "armour and energy shield"],
  },
  {
    id: "explicit.stat_1999113824",
    text: "#% increased Evasion and Energy Shield",
    aliases: ["increased evasion and energy shield", "evasion and energy shield"],
  },
  {
    id: "explicit.stat_3523867985",
    text: "#% increased Armour, Evasion and Energy Shield",
    aliases: ["increased armour evasion and energy shield"],
  },
  {
    id: "explicit.stat_4147897060",
    localId: "explicit.stat_2481353198",
    localScope: "shield",
    text: "#% increased Block chance",
    aliases: ["increased block chance", "block chance", "#% increased chance to block"],
  },
  {
    id: "explicit.stat_1702195217",
    text: "#% to Block chance",
    aliases: ["flat block chance", "+#% to block chance", "+#% chance to block"],
  },
  {
    id: "explicit.stat_480796730",
    text: "#% to maximum Block chance",
    aliases: ["maximum block chance", "max block chance"],
  },
  {
    id: "explicit.stat_3040571529",
    text: "#% increased Deflection Rating",
    aliases: ["#% increased deflection", "increased deflection", "deflection", "deflection rating"],
  },
  {
    id: "explicit.stat_3033371881",
    text: "Gain Deflection Rating equal to #% of Evasion Rating",
    aliases: ["deflection % of evasion", "deflection rating equal to % of evasion", "deflection equal to evasion"],
  },
  {
    id: "explicit.stat_3174700878",
    text: "#% increased Energy Shield from Equipped Focus",
    aliases: ["energy shield from equipped focus", "es from equipped focus"],
  },
  {
    id: "explicit.stat_53386210",
    text: "#% increased Spirit Reservation Efficiency of Skills",
    aliases: ["spirit reservation efficiency", "reservation efficiency of skills"],
  },
  {
    id: "explicit.stat_474294393",
    text: "#% reduced Mana Cost of Skills",
    aliases: ["reduced mana cost", "mana cost of skills"],
  },
  {
    id: "explicit.stat_1444556985",
    text: "#% of Damage taken Recouped as Life",
    aliases: ["life recoup", "damage taken recouped as life"],
  },
  {
    id: "explicit.stat_472520716",
    text: "#% of Damage taken Recouped as Mana",
    aliases: ["mana recoup", "damage taken recouped as mana"],
  },
  {
    id: "explicit.stat_680068163",
    text: "#% increased Stun Threshold",
    aliases: ["increased stun threshold", "stun threshold"],
  },
  {
    id: "explicit.stat_2339757871",
    text: "#% increased Energy Shield Recharge Rate",
    aliases: ["energy shield recharge rate", "es recharge rate"],
  },
  {
    id: "explicit.stat_1782086450",
    text: "#% faster start of Energy Shield Recharge",
    aliases: ["faster start of energy shield recharge", "faster es recharge"],
  },

  // --- Resistances ---
  {
    id: "explicit.stat_3372524247",
    text: "#% to Fire Resistance",
    aliases: ["fire resistance", "fire res"],
  },
  {
    id: "explicit.stat_4220027924",
    text: "#% to Cold Resistance",
    aliases: ["cold resistance", "cold res"],
  },
  {
    id: "explicit.stat_1671376347",
    text: "#% to Lightning Resistance",
    aliases: ["lightning resistance", "lightning res", "light res"],
  },
  {
    id: "explicit.stat_2923486259",
    text: "#% to Chaos Resistance",
    aliases: ["chaos resistance", "chaos res"],
  },
  {
    id: "explicit.stat_1471804875",
    text: "#% more Spell Damage while wielding a Melee Weapon",
    aliases: ["more spell damage while wielding a melee weapon", "spell damage while wielding a melee weapon (more)"],
  },
  {
    id: "explicit.stat_3191479793",
    text: "Offering Skills have #% increased Buff effect",
    aliases: [
      "Offering Skills have #% increased Buff Effect",
      "offering skills have increased buff effect",
      "offering buff effect",
    ],
  },
  {
    id: "explicit.stat_4097212302",
    text: "# to maximum number of Elemental Infusions",
    aliases: ["+# to maximum number of Elemental Infusions", "maximum number of elemental infusions"],
  },
  {
    id: "explicit.stat_2901986750",
    text: "#% to all Elemental Resistances",
    aliases: [
      "+#% to all Elemental Resistances",
      "+# to all Elemental Resistances",
      "to all elemental resistances",
      "to all elemental resistance",
      "all elemental resistances",
      "all elemental resistance",
      "all res",
      "all ele res",
    ],
  },
  // --- Against the Darkness small-passive resistance mods ---
  {
    id: "explicit.stat_3994876825",
    text: "Small Passive Skills in Radius also grant #% to Lightning Resistance",
    aliases: ["small passives lightning resistance", "small passives lightning res"],
  },
  {
    id: "explicit.stat_2884937919",
    text: "Small Passive Skills in Radius also grant #% to Cold Resistance",
    aliases: ["small passives cold resistance", "small passives cold res"],
  },
  {
    id: "explicit.stat_2264240911",
    text: "Small Passive Skills in Radius also grant #% to Chaos Resistance",
    aliases: ["small passives chaos resistance", "small passives chaos res"],
  },
  // --- Corrupted Jewel Enchant resistance mods ---
  {
    id: "enchant.stat_1671376347",
    text: "#% to Lightning Resistance (enchant)",
    aliases: [
      "enchant lightning resistance",
      "enchant lightning res",
      "corrupted lightning resistance",
      "corrupted lightning res",
    ],
  },
  {
    id: "enchant.stat_2923486259",
    text: "#% to Chaos Resistance (enchant)",
    aliases: [
      "enchant chaos resistance",
      "enchant chaos res",
      "corrupted chaos resistance",
      "corrupted chaos res",
    ],
  },
  {
    id: "enchant.stat_4220027924",
    text: "#% to Cold Resistance (enchant)",
    aliases: [
      "enchant cold resistance",
      "enchant cold res",
      "corrupted cold resistance",
      "corrupted cold res",
    ],
  },
  {
    id: "enchant.stat_3372524247",
    text: "#% to Fire Resistance (enchant)",
    aliases: [
      "enchant fire resistance",
      "enchant fire res",
      "corrupted fire resistance",
      "corrupted fire res",
    ],
  },
  {
    id: "explicit.stat_4095671657",
    text: "#% to Maximum Fire Resistance",
    aliases: ["maximum fire resistance", "max fire res"],
  },
  {
    id: "explicit.stat_3676141501",
    text: "#% to Maximum Cold Resistance",
    aliases: ["maximum cold resistance", "max cold res"],
  },
  {
    id: "explicit.stat_1011760251",
    text: "#% to Maximum Lightning Resistance",
    aliases: ["maximum lightning resistance", "max lightning res"],
  },
  {
    id: "explicit.stat_1301765461",
    text: "#% to Maximum Chaos Resistance",
    aliases: ["maximum chaos resistance", "max chaos res"],
  },
  {
    id: "explicit.stat_1978899297",
    text: "#% to all Maximum Elemental Resistances",
    aliases: ["all maximum elemental resistances", "max all res"],
  },

  // --- Attributes ---
  {
    id: "explicit.stat_4080418644",
    text: "# to Strength",
    aliases: ["strength", "str"],
  },
  {
    id: "explicit.stat_3261801346",
    text: "# to Dexterity",
    aliases: ["dexterity", "dex"],
  },
  {
    id: "explicit.stat_328541901",
    text: "# to Intelligence",
    aliases: ["intelligence", "int"],
  },
  {
    id: "explicit.stat_1379411836",
    text: "# to all Attributes",
    aliases: ["all attributes"],
  },

  // --- Skill Levels ---
  {
    id: "explicit.stat_1202301673",
    text: "# to Level of all Projectile Skills",
    aliases: ["level of all projectile skills", "projectile skills", "projectile skill levels"],
  },
  {
    id: "explicit.stat_9187492",
    text: "# to Level of all Melee Skills",
    aliases: ["level of all melee skills", "to level of all melee skills", "melee skills", "melee skill levels"],
  },
  {
    id: "explicit.stat_2162097452",
    text: "# to Level of all Minion Skills",
    aliases: ["level of all minion skills", "minion skills", "minion skill levels"],
  },
  {
    id: "explicit.stat_124131830",
    text: "# to Level of all Spell Skills",
    aliases: ["level of all spell skills", "spell skills", "spell skill levels"],
  },
  {
    id: "explicit.stat_3035140377",
    text: "# to Level of all Attack Skills",
    aliases: ["level of all attack skills", "to level of all attack skills", "attack skills", "attack skill levels"],
  },
  {
    id: "explicit.stat_4283407333",
    text: "# to Level of all Skills",
    aliases: ["level of all skills", "all skills"],
  },
  {
    id: "explicit.stat_599749213",
    text: "# to Level of all Fire Skills",
    aliases: ["level of all fire skills", "fire skills"],
  },
  {
    id: "explicit.stat_1078455967",
    text: "# to Level of all Cold Skills",
    aliases: ["level of all cold skills", "cold skills"],
  },
  {
    id: "explicit.stat_1147690586",
    text: "# to Level of all Lightning Skills",
    aliases: ["level of all lightning skills", "lightning skills"],
  },
  {
    id: "explicit.stat_67169579",
    text: "# to Level of all Chaos Skills",
    aliases: ["level of all chaos skills", "chaos skills"],
  },
  {
    id: "explicit.stat_2901213448",
    text: "# to Level of all Elemental Skills",
    aliases: ["level of all elemental skills", "elemental skills"],
  },
  {
    id: "explicit.stat_591105508",
    text: "# to Level of all Fire Spell Skills",
    aliases: ["level of all fire spell skills", "fire spell skills"],
  },
  {
    id: "explicit.stat_2254480358",
    text: "# to Level of all Cold Spell Skills",
    aliases: ["level of all cold spell skills", "cold spell skills"],
  },
  {
    id: "explicit.stat_1545858329",
    text: "# to Level of all Lightning Spell Skills",
    aliases: ["level of all lightning spell skills", "lightning spell skills"],
  },
  {
    id: "explicit.stat_4226189338",
    text: "# to Level of all Chaos Spell Skills",
    aliases: ["level of all chaos spell skills", "chaos spell skills"],
  },
  {
    id: "explicit.stat_1600707273",
    text: "# to Level of all Physical Spell Skills",
    aliases: ["level of all physical spell skills", "physical spell skills"],
  },
  {
    id: "explicit.stat_805298720",
    text: "# to Level of all Curse Skills",
    aliases: ["level of all curse skills", "curse skills"],
  },
  {
    id: "explicit.stat_1992191903",
    text: "# to Level of all Mark Skills",
    aliases: ["level of all mark skills", "mark skills"],
  },
  {
    id: "explicit.stat_239953100",
    text: "# to Level of all Trap Skills",
    aliases: ["level of all trap skills", "trap skills", "trap skill levels"],
  },
  {
    id: "explicit.stat_2941585404",
    text: "#% increased Trap Damage",
    aliases: ["increased trap damage", "trap damage"],
  },
  {
    id: "explicit.stat_4001105802",
    text: "Skills which Throw Traps have +# Cooldown Use",
    aliases: ["trap cooldown use", "trap cooldown"],
  },
  {
    id: "explicit.stat_493812998",
    text: "# to Level of all Skills with an Intelligence requirement",
    aliases: ["level of intelligence skills", "int requirement skills"],
  },
  {
    id: "explicit.stat_2339012908",
    text: "# to Level of all Skills with a Strength requirement",
    aliases: ["level of strength skills", "str requirement skills"],
  },
  {
    id: "explicit.stat_146924886",
    text: "# to Level of all Skills with a Dexterity requirement",
    aliases: ["level of dexterity skills", "dex requirement skills"],
  },

  // --- Ailments & Bleeding ---
  {
    id: "explicit.stat_538241406",
    text: "Damaging Ailments deal damage #% faster",
    aliases: ["damaging ailments deal damage faster", "ailments deal damage faster", "ailments deal damage #% faster"],
  },
  {
    id: "explicit.stat_3166958180",
    text: "#% increased Magnitude of Bleeding you inflict",
    aliases: ["#% increased magnitude of bleeding", "increased magnitude of bleeding", "magnitude of bleeding", "bleed magnitude", "bleeding magnitude"],
  },
  {
    id: "explicit.stat_1381474422",
    text: "#% increased Magnitude of Damaging Ailments you inflict",
    aliases: ["#% increased magnitude of damaging ailments", "magnitude of damaging ailments"],
  },
  {
    id: "explicit.stat_1303248024",
    text: "#% increased Magnitude of Ailments you inflict",
    aliases: ["#% increased magnitude of ailments", "magnitude of ailments"],
  },
  {
    id: "explicit.stat_2487305362",
    text: "#% increased Magnitude of Poison you inflict",
    aliases: ["#% increased magnitude of poison", "magnitude of poison", "poison magnitude"],
  },
  {
    id: "explicit.stat_2527686725",
    text: "#% increased Magnitude of Shock you inflict",
    aliases: ["#% increased magnitude of shock", "magnitude of shock", "shock magnitude"],
  },
  {
    id: "explicit.stat_242637938",
    text: "#% increased chance to inflict Bleeding",
    aliases: ["chance to inflict bleeding", "bleed chance"],
  },
  {
    id: "explicit.stat_2174054121",
    text: "#% chance to inflict Bleeding on Hit",
    aliases: ["bleeding on hit", "chance to bleed on hit"],
  },
  {
    id: "explicit.stat_1459321413",
    text: "#% increased Bleeding Duration",
    aliases: ["bleeding duration", "bleed duration"],
  },
  {
    id: "explicit.stat_1009412152",
    text: "#% chance to Aggravate Bleeding on Hit",
    aliases: ["aggravate bleeding on hit", "chance to aggravate bleeding"],
  },
  {
    id: "explicit.stat_293638271",
    text: "#% increased chance to Shock",
    aliases: ["chance to shock", "shock chance"],
  },
  {
    id: "explicit.stat_795138349",
    text: "#% chance to Poison on Hit",
    aliases: ["poison on hit", "chance to poison on hit"],
  },
  {
    id: "explicit.stat_3481083201",
    text: "#% increased chance to Poison",
    aliases: ["chance to poison", "poison chance"],
  },

  // --- Leech / Regeneration / Recovery / Utility ---
  {
    id: "explicit.stat_2557965901",
    text: "Leech #% of Physical Attack Damage as Life",
    aliases: ["#% of physical attack damage leeched as life", "physical attack life leech", "life leech"],
  },
  {
    id: "explicit.stat_707457662",
    text: "Leech #% of Physical Attack Damage as Mana",
    aliases: ["#% of physical attack damage leeched as mana", "physical attack mana leech", "mana leech"],
  },
  {
    id: "explicit.stat_55876295",
    text: "Leeches #% of Physical Damage as Life",
    aliases: ["#% of physical damage leeched as life"],
  },
  {
    id: "explicit.stat_669069897",
    text: "Leeches #% of Physical Damage as Mana",
    aliases: ["#% of physical damage leeched as mana"],
  },
  {
    id: "explicit.stat_782941180",
    text: "#% of Spell Damage Leeched as Life",
    aliases: ["spell life leech"],
  },
  {
    id: "explicit.stat_3325883026",
    text: "# Life Regeneration per second",
    aliases: ["regenerate # life per second", "life regeneration per second", "life regen", "flat life regen"],
  },
  {
    id: "explicit.stat_44972811",
    text: "#% increased Life Regeneration rate",
    aliases: ["life regeneration rate", "increased life regen"],
  },
  {
    id: "explicit.stat_836936635",
    text: "Regenerate #% of maximum Life per second",
    aliases: ["percent life regeneration", "% life regen"],
  },
  {
    id: "explicit.stat_789117908",
    text: "#% increased Mana Regeneration Rate",
    aliases: ["mana regeneration rate", "mana regen", "increased mana regen"],
  },
  {
    id: "explicit.stat_3917489142",
    text: "#% increased Rarity of Items found",
    aliases: ["increased rarity of items found", "item rarity", "rarity", "iir"],
  },
  {
    id: "explicit.stat_803737631",
    localId: "explicit.stat_691932474",
    localScope: "weapon",
    text: "# to Accuracy Rating",
    aliases: ["accuracy rating", "accuracy"],
  },
  {
    id: "explicit.stat_624954515",
    text: "#% increased Accuracy Rating",
    aliases: ["increased accuracy rating", "increased accuracy"],
  },
  {
    id: "explicit.stat_1004011302",
    text: "#% increased Cooldown Recovery Rate",
    aliases: ["cooldown recovery rate", "cdr"],
  },
  {
    id: "explicit.stat_3377888098",
    text: "#% increased Skill Effect Duration",
    aliases: ["skill effect duration"],
  },
  {
    id: "explicit.stat_280731498",
    text: "#% increased Area of Effect",
    aliases: ["area of effect", "aoe"],
  },
  {
    id: "explicit.stat_3759663284",
    text: "#% increased Projectile Speed",
    aliases: ["projectile speed"],
  },
  {
    // Trade2 text omits the "+" that in-game Ctrl+C text shows (e.g. "+29%"); foldStatText strips it.
    id: "explicit.stat_2463230181",
    text: "Bow Attacks have #% Surpassing chance to fire an additional Projectile",
    aliases: [
      "bow attacks have # surpassing chance to fire an additional projectile",
      "surpassing chance to fire an additional projectile",
      "surpassing chance additional projectile",
    ],
  },
  {
    id: "explicit.stat_3885405204",
    text: "Bow Attacks fire # additional Arrows",
    aliases: ["additional arrow", "additional arrows", "bow attacks fire an additional arrow"],
  },
  {
    id: "explicit.stat_2023107756",
    text: "Recover #% of maximum Life on Kill",
    aliases: ["life on kill", "% life on kill"],
  },
  {
    id: "explicit.stat_1030153674",
    jewelId: "explicit.stat_1604736568",
    text: "Recover #% of maximum Mana on Kill",
    aliases: ["mana on kill", "% mana on kill"],
  },
  {
    id: "explicit.stat_1604736568",
    text: "Recover #% of maximum Mana on Kill (Jewel)",
    aliases: ["mana on kill (jewel)", "recover #% of maximum mana on kill (jewel)"],
  },
  {
    id: "explicit.stat_3695891184",
    text: "Gain # Life per enemy killed",
    aliases: ["flat life on kill", "life per enemy killed"],
  },
  {
    id: "explicit.stat_1368271171",
    text: "Gain # Mana per enemy killed",
    aliases: ["flat mana on kill", "mana per enemy killed"],
  },
  {
    id: "explicit.stat_2797971005",
    text: "Gain # Life per Enemy Hit with Attacks",
    aliases: ["life on hit", "life per enemy hit"],
  },
  {
    id: "explicit.stat_820939409",
    text: "Gain # Mana per Enemy Hit with Attacks",
    aliases: ["mana on hit", "mana per enemy hit"],
  },
  {
    id: "explicit.stat_2582079000",
    beltImplicitId: "implicit.stat_1416292992",
    text: "Has # Charm Slot",
    aliases: [
      "has # charm slot",
      "has # charm slots",
      "# charm slot",
      "# charm slots",
      "charm slot",
      "charm slots",
      "+# charm slot",
      "+# charm slots",
    ],
  },
  {
    id: "explicit.stat_554899692",
    text: "# Charm Slot (Global)",
    aliases: ["charm slot global", "+# charm slot global", "global charm slot"],
  },
  {
    id: "explicit.stat_2039822488",
    text: "#% to Maximum Quality",
    aliases: ["+#% to maximum quality", "maximum quality", "max quality"],
  },
  {
    id: "explicit.stat_731781020",
    text: "Flasks gain # charges per Second",
    aliases: ["flask charges per second", "flasks gain charges per second", "flask charges/sec"],
  },
  {
    id: "explicit.stat_1102738251",
    text: "Life Flasks gain # charges per Second",
    aliases: ["life flask charges per second"],
  },
  {
    id: "explicit.stat_2200293569",
    text: "Mana Flasks gain # charges per Second",
    aliases: ["mana flask charges per second"],
  },
  {
    id: "explicit.stat_1836676211",
    text: "#% increased Flask Charges gained",
    aliases: ["flask charges gained", "increased flask charges gained"],
  },
  {
    id: "explicit.stat_2653955271",
    text: "Damage Penetrates #% Fire Resistance",
    aliases: ["fire resistance penetration", "fire penetration", "penetrates fire resistance"],
  },
  {
    id: "explicit.stat_3417711605",
    text: "Damage Penetrates #% Cold Resistance",
    aliases: ["cold resistance penetration", "cold penetration", "penetrates cold resistance"],
  },
  {
    id: "explicit.stat_818778753",
    text: "Damage Penetrates #% Lightning Resistance",
    aliases: ["lightning resistance penetration", "lightning penetration", "penetrates lightning resistance"],
  },
  {
    id: "explicit.stat_2101383955",
    text: "Damage Penetrates #% Elemental Resistances",
    aliases: ["elemental resistance penetration", "elemental penetration", "penetrates elemental resistances"],
  },
  {
    id: "explicit.stat_644456512",
    text: "#% reduced Flask Charges used",
    aliases: ["reduced flask charges used", "flask charges used"],
  },
  {
    id: "explicit.stat_3791899485",
    text: "#% increased Ignite Magnitude",
    aliases: ["ignite magnitude", "magnitude of ignite"],
  },
  {
    id: "explicit.stat_2954116742|55193",
    text: "Allocates Subterfuge Mask",
    aliases: ["subterfuge mask", "allocates subterfuge mask"],
  },
  {
    id: "explicit.stat_239367161",
    text: "#% increased Stun Buildup",
    aliases: ["stun buildup"],
  },
  {
    id: "explicit.stat_791928121",
    text: "Causes #% increased Stun Buildup",
    aliases: ["causes increased stun buildup"],
  },
  {
    id: "explicit.stat_1876670776",
    text: "Sand Disks have #% increased Area of Effect",
    aliases: [
      "sand disks area of effect",
      "sand disk area of effect",
      "sand disks increased area of effect",
    ],
  },
  {
    id: "explicit.stat_473429811",
    text: "#% increased Freeze Buildup",
    aliases: ["freeze buildup"],
  },
  // --- Conquerors 1.0 Runes & Prefix/Suffix Slot Modifiers ---
  {
    id: "rune.stat_1963398329",
    text: "Can have # additional Crafted Modifier",
    aliases: ["astrid's creativity", "can have 1 additional crafted modifier", "additional crafted modifier"],
  },
  {
    id: "rune.stat_718638445",
    text: "# Suffix Modifier allowed",
    aliases: ["serle's triumph", "rune +1 suffix modifier allowed"],
  },
  {
    id: "fractured.stat_718638445",
    text: "# Suffix Modifier allowed",
    aliases: ["fractured suffix modifier allowed", "fractured +1 suffix modifier allowed"],
  },
  {
    id: "fractured.stat_3182714256",
    text: "# Prefix Modifier allowed",
    aliases: ["fractured prefix modifier allowed", "fractured +1 prefix modifier allowed"],
  },

  // --- Minion & Presence ---
  {
    id: "explicit.stat_1589917703",
    text: "Minions deal #% increased Damage",
    aliases: ["minion damage", "minions deal increased damage"],
  },
  {
    id: "explicit.stat_770672621",
    text: "Minions have #% increased maximum Life",
    aliases: ["minion life", "minions have increased maximum life"],
  },
  {
    id: "explicit.stat_3091578504",
    text: "Minions have #% increased Attack and Cast Speed",
    aliases: ["minion attack and cast speed", "minion speed"],
  },
  {
    id: "explicit.stat_1423639565",
    text: "Minions have #% to all Elemental Resistances",
    aliases: ["minion resistances", "minion elemental resistances"],
  },
  {
    id: "explicit.stat_1798257884",
    text: "Allies in your Presence deal #% increased Damage",
    aliases: ["allies in your presence deal increased damage"],
  },
  {
    id: "explicit.stat_1998951374",
    text: "Allies in your Presence have #% increased Attack Speed",
    aliases: ["allies in your presence have increased attack speed"],
  },
  {
    id: "explicit.stat_289128254",
    text: "Allies in your Presence have #% increased Cast Speed",
    aliases: ["allies in your presence have increased cast speed"],
  },
  {
    id: "explicit.stat_2968503605",
    text: "#% increased Flammability Magnitude",
    aliases: ["flammability magnitude", "increased flammability magnitude"],
  },
  {
    id: "explicit.stat_1389754388",
    text: "#% increased Charm Effect Duration",
    aliases: ["charm effect duration", "increased charm effect duration"],
  },
  {
    id: "explicit.stat_2112395885",
    text: "#% increased amount of Life Leeched",
    aliases: ["increased amount of life leeched", "life leeched amount"],
  },
  {
    id: "explicit.stat_2222186378",
    text: "#% increased Mana Recovery from Flasks",
    aliases: ["mana recovery from flasks", "increased mana recovery from flasks"],
  },
  {
    id: "explicit.stat_3067892458",
    text: "Triggered Spells deal #% increased Spell Damage",
    aliases: ["triggered spell damage", "triggered spells deal increased spell damage"],
  },
  {
    id: "explicit.stat_21071013",
    text: "Herald Skills deal #% increased Damage",
    aliases: ["herald damage", "herald skills deal increased damage"],
  },
  {
    id: "explicit.stat_2590797182",
    text: "#% increased Movement Speed Penalty from using Skills while moving",
    aliases: [
      "#% reduced movement speed penalty from using skills while moving",
      "reduced movement speed penalty from using skills while moving",
      "movement speed penalty from using skills while moving",
      "increased movement speed penalty",
      "reduced movement speed penalty",
    ],
  },
  {
    id: "explicit.stat_1967051901",
    text: "Loads an additional bolt",
    aliases: ["loads # additional bolts", "loads additional bolt", "loads additional bolts"],
  },
  {
    id: "explicit.stat_2250681686",
    text: "Grenade Skills have +# Cooldown Use",
    aliases: ["grenade skills have +# cooldown uses", "grenade skills have cooldown use"],
  },
  {
    id: "explicit.stat_915769802",
    text: "# to Stun Threshold",
    aliases: ["+# to Stun Threshold", "flat stun threshold"],
  },
  {
    id: "explicit.stat_3362812763",
    text: "#% of Armour also applies to Elemental Damage",
    aliases: ["+#% of Armour also applies to Elemental Damage", "armour applies to elemental damage"],
  },
  {
    id: "explicit.stat_1058934731",
    text: "Temporary Minion Skills have # to Limit of Minions summoned",
    aliases: ["Temporary Minion Skills have +# to Limit of Minions summoned", "temporary minion limit"],
  },

  // --- Waystone Hazards & Endgame Tablets (PoE2 1.0) ---
  {
    id: "explicit.stat_1629357380",
    text: "Players are periodically Cursed with Temporal Chains",
    aliases: ["temporal chains", "temp chains"],
  },
  {
    id: "explicit.stat_2029171424",
    text: "Players are periodically Cursed with Enfeeble",
    aliases: ["enfeeble"],
  },
  {
    id: "explicit.stat_1994551050",
    text: "Monsters have #% increased Ailment Threshold",
    aliases: ["monster ailment threshold", "ailment threshold"],
  },
  {
    id: "explicit.stat_2722831300",
    text: "Abysses in Map have #% increased chance to lead to an Abyssal Depths",
    aliases: ["abyssal depths", "increased abyssal depths"],
  },
  {
    id: "explicit.stat_1276056105",
    text: "#% increased Gold found in Map (Gold Piles)",
    aliases: [
      "#% increased Gold found in Map",
      "#% increased Gold found in this Area (Gold Piles)",
      "gold found in map",
      "increased gold found in map",
    ],
  },
  {
    id: "explicit.stat_3675300253",
    text: "Strikes deal Splash Damage",
    aliases: ["strikes deal splash", "splash damage"],
  },
  {
    id: "explicit.stat_2081918629",
    text: "#% increased effect of Socketed Augment Items",
    aliases: ["increased effect of socketed augment items", "effect of socketed augment items"],
  },
  {
    id: "explicit.stat_2044810874",
    text: "This item gains bonuses from Socketed Items as though it was a Shield",
  },
  {
    id: "explicit.stat_1458343515",
    text: "This item gains bonuses from Socketed Items as though it was a Helmet",
  },
  {
    id: "explicit.stat_1087787187",
    text: "This item gains bonuses from Socketed Items as though it was a Body Armour",
  },
  {
    id: "explicit.stat_1856590738",
    text: "This item gains bonuses from Socketed Items as though it was Gloves",
  },
  {
    id: "explicit.stat_2733960806",
    text: "This item gains bonuses from Socketed Items as though it was Boots",
  },
  {
    id: "explicit.stat_2709367754",
    text: "Gain # Rage on Melee Hit",
    aliases: ["rage on melee hit", "gain rage on melee hit"],
  },
  {
    id: "explicit.stat_1594812856",
    text: "#% increased Damage with Warcries",
    aliases: ["increased damage with warcries", "damage with warcries", "warcry damage"],
  },
  {
    id: "explicit.stat_3003542304",
    text: "Projectiles have #% chance for an additional Projectile when Forking",
    aliases: ["chance for an additional projectile when forking", "additional projectile when forking"],
  },
  {
    id: "explicit.stat_2267564181",
    text: "Require # additional enemies to be Surrounded",
    aliases: ["require additional enemies to be surrounded"],
    negatedAliases: ["require # fewer enemies to be surrounded", "fewer enemies to be surrounded"],
  },

  // --- Tablet & Map Stats (verified against /api/trade2/data/stats) ---
  {
    id: "explicit.stat_3793155082",
    text: "Map has #% increased number of Rare Monsters",
    aliases: ["increased number of rare monsters", "number of rare monsters"],
  },
  {
    id: "explicit.stat_3836551197",
    text: "#% increased Stack size of Simulacrum Splinters found in Map",
    aliases: [
      "#% increased Stack size of Simulacrum Splinters found in Area",
      "increased stack size of simulacrum splinters",
      "simulacrum splinter stack size",
    ],
  },
  {
    id: "pseudo.pseudo_number_of_uses_remaining",
    text: "# uses remaining (Tablets)",
    aliases: ["uses remaining", "remaining uses", "number of uses remaining", "tablet uses remaining"],
  },
];

const TRADE2_STAT_ID_RE =
  /^(?:explicit|implicit|pseudo|fractured|crafted|enchant|rune|desecrated|sanctum|skill)\.[a-z0-9_|]+$/i;

const STOP_TOKENS = new Set(["to", "of", "the", "a", "an", "and", "in", "your", "you", "inflict", "all", "with"]);

function foldStatText(raw: string): string {
  return raw
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(/\((?:local|global)\)/gi, "")
    .replace(/\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?/g, "#")
    .replace(/#+/g, "#")
    .replace(/\+\s*(?=#)/g, "")
    .replace(/[.,;:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function normalizeStatToken(t: string): string {
  if (t === "modifiers") return "modifier";
  if (t === "slots") return "slot";
  if (t === "affixes") return "affix";
  if (t === "prefixes") return "prefix";
  if (t === "suffixes") return "suffix";
  if (t === "resistances") return "resistance";
  return t;
}

function tokenizeStat(folded: string): string[] {
  return folded
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .map(normalizeStatToken)
    .filter((t) => t.length > 0 && !STOP_TOKENS.has(t));
}

const EXACT_STAT_MAP = new Map<string, Trade2StatDictionaryEntry>();
const ALIAS_STAT_MAP = new Map<string, Trade2StatDictionaryEntry>();
const NEGATED_ALIAS_STAT_MAP = new Map<string, Trade2StatDictionaryEntry>();
const STAT_TOKENS: Array<{ entry: Trade2StatDictionaryEntry; folded: string; tokens: Set<string> }> = [];

for (const entry of POE2_TRADE2_STAT_ENTRIES) {
  const foldedText = foldStatText(entry.text);
  if (!EXACT_STAT_MAP.has(foldedText)) {
    EXACT_STAT_MAP.set(foldedText, entry);
  }
  STAT_TOKENS.push({ entry, folded: foldedText, tokens: new Set(tokenizeStat(foldedText)) });
  for (const alias of entry.aliases ?? []) {
    const foldedAlias = foldStatText(alias);
    if (!ALIAS_STAT_MAP.has(foldedAlias)) {
      ALIAS_STAT_MAP.set(foldedAlias, entry);
    }
  }
  for (const alias of entry.negatedAliases ?? []) {
    const foldedAlias = foldStatText(alias);
    if (!NEGATED_ALIAS_STAT_MAP.has(foldedAlias)) {
      NEGATED_ALIAS_STAT_MAP.set(foldedAlias, entry);
    }
  }
}
// Option-style stats ("+# to Level of all Ice Shot Skills") are exact-match only: they stay out of the
// fuzzy token search so unrelated mods cannot be matched to them. Static entries above take precedence.
for (const [id, text] of POE2_TRADE2_OPTION_STATS) {
  const folded = foldStatText(text);
  if (!EXACT_STAT_MAP.has(folded)) EXACT_STAT_MAP.set(folded, { id, text });
}
// Verified option-style ids (`explicit.stat_448592698|61`) come straight from Trade2's own stats dump;
// remember the exact pairs (and their base ids) so raw option IDs resolve without a live stats fetch.
const OPTION_STAT_TEXT_BY_ID = new Map<string, string>();
const OPTION_STAT_TEXT_BY_BASE = new Map<string, string>();
const OPTION_STAT_BASE_IDS = new Set<string>();
for (const [id, text] of POE2_TRADE2_OPTION_STATS) {
  if (!OPTION_STAT_TEXT_BY_ID.has(id)) OPTION_STAT_TEXT_BY_ID.set(id, text);
  const base = id.split("|")[0]!;
  OPTION_STAT_BASE_IDS.add(base);
  if (!OPTION_STAT_TEXT_BY_BASE.has(base)) OPTION_STAT_TEXT_BY_BASE.set(base, text);
}

export type Trade2StatDomainOverride = "fractured" | "desecrated" | "implicit" | "enchant";

export interface StatResolveContext {
  category?: string;
  base_type?: string;
  local?: boolean;
  domain?: Trade2StatDomainOverride;
}

/**
 * PoE2 1.0.0 maximum "+# to Level of all ... Skills" rolls per Trade2 category,
 * keyed by Trade2 stat hash suffix (e.g. `stat_1202301673`).
 */
export const POE2_SKILL_LEVEL_CAPS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  "armour.quiver": { stat_1202301673: 1 },
  "armour.focus": { stat_124131830: 1, stat_2162097452: 2 },
  "armour.helmet": { stat_2162097452: 2 },
  "armour.gloves": { stat_9187492: 2 },
  "accessory.amulet": {
    stat_1202301673: 3,
    stat_124131830: 3,
    stat_9187492: 3,
    stat_2162097452: 3,
    stat_4283407333: 1,
  },
  "weapon.wand": {
    stat_124131830: 3,
    stat_591105508: 4,
    stat_2254480358: 4,
    stat_1545858329: 4,
    stat_4226189338: 4,
    stat_1600707273: 4,
  },
  "weapon.staff": {
    stat_124131830: 4,
    stat_591105508: 5,
    stat_2254480358: 5,
    stat_1545858329: 5,
    stat_4226189338: 5,
    stat_1600707273: 5,
  },
  "weapon.sceptre": { stat_2162097452: 4 },
  "weapon.bow": { stat_1202301673: 4 },
  "weapon.crossbow": { stat_1202301673: 5 },
  "weapon.spear": { stat_9187492: 4, stat_1202301673: 4 },
  "weapon.trap": { stat_239953100: 4 },
  "weapon.onesword": { stat_9187492: 4 },
  "weapon.oneaxe": { stat_9187492: 4 },
  "weapon.onemace": { stat_9187492: 4 },
  "weapon.dagger": { stat_9187492: 4 },
  "weapon.claw": { stat_9187492: 4 },
  "weapon.flail": { stat_9187492: 4 },
  "weapon.twosword": { stat_9187492: 5 },
  "weapon.twoaxe": { stat_9187492: 5 },
  "weapon.twomace": { stat_9187492: 5 },
  "weapon.warstaff": { stat_9187492: 5 },
  "weapon.talisman": { stat_9187492: 5 },
};

/**
 * Returns the PoE2 1.0.0 skill-level roll cap for a Trade2 category and stat ID (across explicit/fractured/desecrated domains).
 */
export function getTrade2SkillLevelCap(category?: string, statId?: string): number | undefined {
  if (!category || !statId) return undefined;
  const catCaps = POE2_SKILL_LEVEL_CAPS[category.toLowerCase()];
  if (!catCaps) return undefined;
  const dotIdx = statId.indexOf(".");
  const suffix = (dotIdx >= 0 ? statId.slice(dotIdx + 1) : statId).split("|")[0]!;
  return catCaps[suffix];
}

const DYNAMIC_ALLOCATES_MAP = new Map<string, { notableName: string; hash: string }>([
  ["subterfuge mask", { notableName: "Subterfuge Mask", hash: "55193" }],
]);

interface DynamicTrade2StatEntry {
  id: string;
  text: string;
  domain: string;
}

const DYNAMIC_STATS_MAP = new Map<string, DynamicTrade2StatEntry[]>();
const DYNAMIC_STATS_BY_ID = new Map<string, DynamicTrade2StatEntry>();

const DYNAMIC_DOMAIN_PRIORITY: readonly string[] = [
  "explicit",
  "desecrated",
  "implicit",
  "enchant",
  "pseudo",
  "fractured",
  "sanctum",
  "rune",
  "skill",
];

/**
 * Registers dynamic Trade2 stat entries (populated from live `/api/trade2/data/stats` or tests).
 */
export function registerTrade2DynamicStats(entries: Array<{ id: string; text: string }>): void {
  for (const e of entries) {
    const id = typeof e.id === "string" ? e.id.trim() : "";
    const text = typeof e.text === "string" ? e.text.trim() : "";
    if (!id || !text) continue;
    const dotIdx = id.indexOf(".");
    const domain = dotIdx > 0 ? id.slice(0, dotIdx).toLowerCase() : "explicit";
    const entry: DynamicTrade2StatEntry = { id, text, domain };
    DYNAMIC_STATS_BY_ID.set(id, entry);
    const folded = foldStatText(text);
    if (!folded) continue;
    const bucket = DYNAMIC_STATS_MAP.get(folded);
    if (bucket) {
      if (!bucket.some((x) => x.id === id)) bucket.push(entry);
    } else {
      DYNAMIC_STATS_MAP.set(folded, [entry]);
    }
  }
}

/**
 * Returns true if dynamic `/api/trade2/data/stats` entries have been registered.
 */
export function hasTrade2DynamicStats(): boolean {
  return DYNAMIC_STATS_MAP.size > 0;
}

/**
 * Clears the dynamic `/api/trade2/data/stats` registry.
 */
export function clearTrade2DynamicStatsRegistry(): void {
  DYNAMIC_STATS_MAP.clear();
  DYNAMIC_STATS_BY_ID.clear();
}

function pickDynamicStatEntries(
  candidates: readonly DynamicTrade2StatEntry[],
  domain?: Trade2StatDomainOverride,
  ctx?: StatResolveContext,
): DynamicTrade2StatEntry[] {
  let group: DynamicTrade2StatEntry[];
  if (domain) {
    const exactDomain = candidates.filter((c) => c.domain === domain);
    if (exactDomain.length > 0) group = exactDomain;
    else if (isSanctumRelicScope(ctx) && candidates.some((c) => c.domain === "sanctum")) {
      group = candidates.filter((c) => c.domain === "sanctum");
    } else {
      const pref = DYNAMIC_DOMAIN_PRIORITY.find((p) => candidates.some((c) => c.domain === p));
      group = pref ? candidates.filter((c) => c.domain === pref) : candidates.filter((c) => c.domain === candidates[0]!.domain);
    }
  } else if (isSanctumRelicScope(ctx) && candidates.some((c) => c.domain === "sanctum")) {
    group = candidates.filter((c) => c.domain === "sanctum");
  } else {
    const pref = DYNAMIC_DOMAIN_PRIORITY.find((p) => candidates.some((c) => c.domain === p));
    group = pref ? candidates.filter((c) => c.domain === pref) : candidates.filter((c) => c.domain === candidates[0]!.domain);
  }
  const primary = group[0]!;
  // Keep twin IDs that share the exact same (domain, text) so queries match either ID via count >= 1.
  return group.filter((c) => c.domain === primary.domain && c.text === primary.text);
}

/**
 * Registers `Allocates <Notable>` hash mappings (populated from `/api/trade2/data/stats` or tests).
 */
export function registerTrade2AllocateStats(entries: Array<{ notable: string; hash: string }>): void {
  for (const e of entries) {
    const clean = e.notable.replace(/^allocates\s+/i, "").trim();
    const hash = String(e.hash).trim();
    if (!clean || !hash) continue;
    DYNAMIC_ALLOCATES_MAP.set(clean.toLowerCase(), { notableName: clean, hash });
  }
}

/**
 * Resets the dynamic `Allocates <Notable>` registry back to built-in seed entries.
 */
export function clearTrade2AllocateStatsRegistry(): void {
  DYNAMIC_ALLOCATES_MAP.clear();
  DYNAMIC_ALLOCATES_MAP.set("subterfuge mask", { notableName: "Subterfuge Mask", hash: "55193" });
}

function inferLocalScope(ctx?: StatResolveContext): Set<NonNullable<Trade2StatDictionaryEntry["localScope"]>> {
  const scopes = new Set<NonNullable<Trade2StatDictionaryEntry["localScope"]>>();
  const cat = (ctx?.category ?? "").toLowerCase();
  const base = (ctx?.base_type ?? "").toLowerCase();
  const baseEntry = ctx?.base_type ? lookupBase(ctx.base_type) : undefined;
  const resolvedBaseType = (baseEntry?.type ?? "").toLowerCase();
  const resolvedBaseCat = resolvedBaseType ? (resolveTrade2Category(resolvedBaseType) ?? "").toLowerCase() : "";
  const combined = `${cat} ${resolvedBaseCat} ${resolvedBaseType} ${base}`;

  if (
    cat.startsWith("weapon") ||
    resolvedBaseCat.startsWith("weapon") ||
    Boolean(baseEntry?.weapon) ||
    /\b(?:bow|crossbow|trarthan\s+cannons?|wand|staff|staves|quarterstaff|quarterstaves|sceptre|dagger|claw|spear|flail|mace|sword|axe|trap|traps|hammer|maul|club|blade|rapier|halberd|glaive)\b/.test(
      combined,
    )
  ) {
    scopes.add("weapon");
  }
  if (cat.includes("sceptre") || resolvedBaseType === "sceptre" || /\bsceptre\b/.test(base)) {
    scopes.add("sceptre");
  }
  const isQuiver = cat === "armour.quiver" || resolvedBaseType === "quiver";
  if (
    cat.includes("shield") ||
    cat.includes("buckler") ||
    cat.includes("targe") ||
    resolvedBaseType === "shield" ||
    resolvedBaseType === "buckler" ||
    /\b(?:shield|buckler|targe)\b/.test(base)
  ) {
    scopes.add("shield");
    scopes.add("armour");
  } else if (
    !isQuiver &&
    (cat.startsWith("armour") ||
      resolvedBaseCat.startsWith("armour") ||
      Boolean(baseEntry?.armour) ||
      /\b(?:body armour|helmet|boots|gloves|focus|foci|chest|vestments|robe|greaves|gauntlets|helm|circlet|hood|tiara|bracers|jacket|coat|mantle|garb|slippers|sandals|mitts|wraps|crown|mask|cap)\b/.test(
        combined,
      ))
  ) {
    scopes.add("armour");
  }
  return scopes;
}

function resolveCritScope(
  entry: Trade2StatDictionaryEntry,
  pickedId: string,
  rawText: string,
  ctx?: StatResolveContext,
): "local" | "global" | undefined {
  if (entry.localId) {
    return pickedId === entry.localId ? "local" : "global";
  }
  if (entry.id === "explicit.stat_587431675") {
    if (ctx?.local === true || /\(local\)|\blocal\b|\bweapon\b/i.test(rawText)) return "local";
    if (ctx?.local === false || /\(global\)|\bglobal\b/i.test(rawText)) return "global";
    if (inferLocalScope(ctx).has("weapon")) return "local";
    if (ctx?.category || ctx?.base_type) return "global";
  }
  return undefined;
}

function isBeltScope(ctx?: StatResolveContext): boolean {
  const cat = (ctx?.category ?? "").toLowerCase();
  const base = (ctx?.base_type ?? "").toLowerCase();
  const baseEntry = ctx?.base_type ? lookupBase(ctx.base_type) : undefined;
  return cat.includes("belt") || (baseEntry?.type ?? "").toLowerCase() === "belt" || /\bbelt\b|\bsash\b/.test(base);
}

function isSanctumRelicScope(ctx?: StatResolveContext): boolean {
  const cat = (ctx?.category ?? "").toLowerCase();
  const base = (ctx?.base_type ?? "").toLowerCase();
  const baseEntry = ctx?.base_type ? lookupBase(ctx.base_type) : undefined;
  const resolvedType = (baseEntry?.type ?? "").toLowerCase();
  return cat.startsWith("sanctum") || resolvedType.includes("relic") || /\brelic\b/.test(base);
}

function stripStatDomainTag(raw: string): { cleaned: string; domain?: Trade2StatDomainOverride } {
  let domain: Trade2StatDomainOverride | undefined;
  let cleaned = raw
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1");
  const tagRe = /\((fractured|desecrated|implicit|enchant)\)/gi;
  for (const m of cleaned.matchAll(tagRe)) {
    domain = m[1]!.toLowerCase() as Trade2StatDomainOverride;
  }
  cleaned = cleaned
    .replace(tagRe, "")
    .replace(/\((?:unscalable|augmented)\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return { cleaned, domain };
}

function applyStatDomainOverride(id: string, domain?: Trade2StatDomainOverride): string {
  if (!domain) return id;
  if (/^(?:explicit|implicit|fractured|desecrated|crafted|rune|enchant)\./i.test(id)) {
    return id.replace(/^[a-z]+\./i, `${domain}.`);
  }
  return id;
}

function pickEntryId(entry: Trade2StatDictionaryEntry, rawText: string, ctx?: StatResolveContext): string {
  if (entry.sanctumId && isSanctumRelicScope(ctx)) {
    return entry.sanctumId;
  }
  if (entry.beltImplicitId && isBeltScope(ctx)) {
    return entry.beltImplicitId;
  }
  if (entry.jewelId) {
    const cat = (ctx?.category ?? "").trim().toLowerCase();
    const base = (ctx?.base_type ?? "").trim().toLowerCase();
    if (cat.startsWith("jewel") || KNOWN_JEWEL_BASES.has(base) || /\(jewel\)/i.test(rawText)) {
      return entry.jewelId;
    }
  }
  if (!entry.localId) return entry.id;
  if (ctx?.local === true || /\(local\)/i.test(rawText)) return entry.localId;
  if (ctx?.local === false || /\(global\)/i.test(rawText)) return entry.id;
  if (entry.id === "explicit.stat_587431675") {
    if (/\blocal\b|\bweapon\b/i.test(rawText)) return entry.localId;
    if (/\bglobal\b/i.test(rawText)) return entry.id;
  }
  if (entry.localScope) {
    const scopes = inferLocalScope(ctx);
    if (scopes.has(entry.localScope)) return entry.localId;
  }
  return entry.id;
}

export interface StatDisambiguationContext {
  category?: string;
  itemClass?: string;
  baseType?: string;
  uniqueName?: string;
  domain?: Trade2StatDomainOverride | string;
}

interface NormalizedDisambiguationContext {
  category: string;
  itemClass: string;
  baseType: string;
  uniqueName: string;
  domain: string;
  isWaystone: boolean;
  isTablet: boolean;
  isWaystoneOrTablet: boolean;
  isOverseerTablet: boolean;
  isOtherTablet: boolean;
  isFlask: boolean;
  isCharm: boolean;
  isJewel: boolean;
  isBelt: boolean;
  isSanctumRelic: boolean;
  localScopes: Set<NonNullable<Trade2StatDictionaryEntry["localScope"]>>;
}

export interface ContextStatDisambiguationRule {
  id: string;
  /** Verified PoE2 stat ID (exact match or regex). */
  match: string | RegExp;
  when: (ctx: NormalizedDisambiguationContext) => boolean;
  rewrite: string | ((statId: string) => string);
  reason: string;
}

const KNOWN_JEWEL_BASES = new Set([
  "ruby",
  "emerald",
  "sapphire",
  "diamond",
  "time-lost ruby",
  "time-lost emerald",
  "time-lost sapphire",
  "time-lost diamond",
]);

function normalizeDisambiguationContext(ctx?: StatDisambiguationContext): NormalizedDisambiguationContext {
  const category = (ctx?.category ?? "").trim().toLowerCase();
  const itemClass = (ctx?.itemClass ?? "").trim().toLowerCase();
  const baseType = (ctx?.baseType ?? "").trim().toLowerCase();
  const uniqueName = (ctx?.uniqueName ?? "").trim().toLowerCase();
  const domain = (ctx?.domain ?? "").trim().toLowerCase();
  const isWaystone =
    category === "map.waystone" || /\bwaystone\b/.test(itemClass) || /\bwaystone\b/.test(baseType);
  const isTablet =
    category === "map.tablet" || /\btablet\b/.test(itemClass) || /\btablet\b/.test(baseType);
  const isWaystoneOrTablet = isWaystone || isTablet;
  const isOverseerTablet = isTablet && (/\boverseer\b/.test(baseType) || /\boverseer\b/.test(uniqueName));
  const isOtherTablet = isTablet && !isOverseerTablet;
  const isBelt = isBeltScope({ category, base_type: baseType });
  const isFlask =
    category.includes("flask") || /\bflask\b/.test(itemClass) || /\bflask\b/.test(baseType);
  const isCharm =
    !isBelt &&
    (category.includes("charm") || /\bcharm\b/.test(itemClass) || /\bcharm\b/.test(baseType));
  const isJewel =
    category.startsWith("jewel") ||
    /\bjewel\b/.test(itemClass) ||
    KNOWN_JEWEL_BASES.has(baseType);
  const isSanctumRelic = isSanctumRelicScope({ category, base_type: baseType });
  const localScopes =
    isWaystoneOrTablet || isFlask || isCharm || isJewel
      ? new Set<NonNullable<Trade2StatDictionaryEntry["localScope"]>>()
      : inferLocalScope({ category: category || (itemClass ? resolveTrade2Category(itemClass) : undefined), base_type: baseType });
  return {
    category,
    itemClass,
    baseType,
    uniqueName,
    domain,
    isWaystone,
    isTablet,
    isWaystoneOrTablet,
    isOverseerTablet,
    isOtherTablet,
    isFlask,
    isCharm,
    isJewel,
    isBelt,
    isSanctumRelic,
    localScopes,
  };
}

function hasExplicitContext(ctx: NormalizedDisambiguationContext): boolean {
  return Boolean(ctx.category || ctx.itemClass || ctx.baseType || ctx.uniqueName);
}

function rewriteStatIdPreservingDomain(statId: string, targetBaseStat: string): string {
  const dotIdx = statId.indexOf(".");
  if (dotIdx <= 0) return targetBaseStat;
  const prefix = statId.slice(0, dotIdx);
  return `${prefix}.${targetBaseStat}`;
}

/**
 * Declarative context-sensitive Trade2 stat ID disambiguation table.
 * Every stat ID referenced here is verified in `POE2_TRADE2_STAT_ENTRIES` above.
 * Context helpers also classify Overseer Tablet vs other Tablets and Flasks vs Charms
 * so non-equipment items never inherit weapon/armour-local stat IDs.
 */
export const CONTEXT_STAT_DISAMBIGUATION_RULES: readonly ContextStatDisambiguationRule[] = [
  // --- Jewels vs non-Jewels ---
  {
    id: "mana-on-kill-jewel",
    match: "explicit.stat_1030153674",
    when: (ctx) => ctx.isJewel,
    rewrite: "explicit.stat_1604736568",
    reason: "Recover #% of maximum Mana on Kill uses a separate (Jewel) stat ID on Jewels",
  },
  {
    id: "mana-on-kill-non-jewel",
    match: "explicit.stat_1604736568",
    when: (ctx) => hasExplicitContext(ctx) && !ctx.isJewel,
    rewrite: "explicit.stat_1030153674",
    reason: "Recover #% of maximum Mana on Kill uses the non-Jewel stat ID outside Jewels",
  },
  {
    id: "allocates-jewel-explicit",
    match: /^enchant\.stat_2954116742\|\d+$/i,
    when: (ctx) => ctx.isJewel,
    rewrite: (statId) => statId.replace(/^enchant\./i, "explicit."),
    reason: "Allocates <Notable> uses explicit domain on Jewels",
  },
  {
    id: "allocates-equipment-enchant",
    match: /^explicit\.stat_2954116742\|\d+$/i,
    when: (ctx) => hasExplicitContext(ctx) && !ctx.isJewel && !ctx.isWaystoneOrTablet && !ctx.isFlask && !ctx.isCharm,
    rewrite: (statId) => statId.replace(/^explicit\./i, "enchant."),
    reason: "Allocates <Notable> uses enchant domain on non-Jewel equipment",
  },
  // --- Sanctum Relics vs equipment / Waystones / Tablets / Jewels ---
  {
    id: "movement-speed-sanctum-relic",
    match: "explicit.stat_2250533757",
    when: (ctx) => ctx.isSanctumRelic,
    rewrite: "sanctum.stat_1416455556",
    reason: "Movement Speed uses sanctum domain on Sanctum Relics",
  },
  {
    id: "movement-speed-non-sanctum",
    match: "sanctum.stat_1416455556",
    when: (ctx) => hasExplicitContext(ctx) && !ctx.isSanctumRelic,
    rewrite: "explicit.stat_2250533757",
    reason: "Movement Speed uses explicit domain outside Sanctum Relics",
  },
  // --- Belts vs non-Belts (Flasks, Charms, Jewels, Waystones/Tablets, equipment) ---
  {
    id: "charm-slot-belt-implicit",
    match: "explicit.stat_2582079000",
    when: (ctx) => ctx.isBelt,
    rewrite: "implicit.stat_1416292992",
    reason: "Has # Charm Slot uses implicit domain on Belts",
  },
  {
    id: "charm-slot-non-belt-explicit",
    match: "implicit.stat_1416292992",
    when: (ctx) => hasExplicitContext(ctx) && !ctx.isBelt,
    rewrite: "explicit.stat_2582079000",
    reason: "Has # Charm Slot uses explicit domain outside Belts",
  },
  // --- Local vs global pairs (Waystones/Tablets/Overseer vs other Tablets, Flasks vs Charms, Jewels vs equipment) ---
  ...(
    [
      { local: "stat_1509134228", global: "stat_1310194496", scope: "weapon", label: "% Physical Damage" },
      { local: "stat_210067635", global: "stat_681332047", scope: "weapon", label: "% Attack Speed" },
      { local: "stat_2375316951", global: "stat_587431675", scope: "weapon", label: "% Critical Hit Chance" },
      { local: "stat_691932474", global: "stat_803737631", scope: "weapon", label: "Accuracy Rating" },
      { local: "stat_4052037485", global: "stat_3489782002", scope: "armour", label: "flat Energy Shield" },
      { local: "stat_4015621042", global: "stat_2482852589", scope: "armour", label: "% Energy Shield" },
      { local: "stat_3484657501", global: "stat_809229260", scope: "armour", label: "flat Armour" },
      { local: "stat_1062208444", global: "stat_2866361420", scope: "armour", label: "% Armour" },
      { local: "stat_53045048", global: "stat_2144192055", scope: "armour", label: "flat Evasion Rating" },
      { local: "stat_124859000", global: "stat_2106365538", scope: "armour", label: "% Evasion Rating" },
      { local: "stat_2481353198", global: "stat_4147897060", scope: "shield", label: "% Block chance" },
      { local: "stat_3984865854", global: "stat_1416406066", scope: "sceptre", label: "% Spirit" },
    ] as const
  ).flatMap(({ local, global, scope, label }): ContextStatDisambiguationRule[] => [
    {
      id: `${local}-to-global`,
      match: new RegExp(`^(?:explicit|implicit|fractured|desecrated|crafted|rune|enchant)\\.${local}$`, "i"),
      when: (ctx) =>
        ctx.isWaystoneOrTablet ||
        ctx.isOverseerTablet ||
        ctx.isOtherTablet ||
        ctx.isFlask ||
        ctx.isCharm ||
        ctx.isJewel ||
        (hasExplicitContext(ctx) && !ctx.localScopes.has(scope)),
      rewrite: (statId) => rewriteStatIdPreservingDomain(statId, global),
      reason: `${label} uses global stat ID outside ${scope} bases (including Waystones, Tablets, Flasks, Charms, Jewels)`,
    },
    {
      id: `${global}-to-local-${scope}`,
      match: new RegExp(`^(?:explicit|implicit|fractured|desecrated|crafted|rune|enchant)\\.${global}$`, "i"),
      when: (ctx) => ctx.localScopes.has(scope),
      rewrite: (statId) => rewriteStatIdPreservingDomain(statId, local),
      reason: `${label} uses local stat ID on ${scope} bases`,
    },
  ]),
];

/**
 * Applies declarative context-sensitive Trade2 stat ID disambiguation rules to a resolved stat ID.
 * Returns the original `statId` unchanged when no rule matches or when `ctx` is empty.
 */
export function applyContextStatDisambiguation(statId: string, ctx?: StatDisambiguationContext): string {
  if (!statId || !ctx) return statId;
  const norm = normalizeDisambiguationContext(ctx);
  if (!hasExplicitContext(norm)) return statId;
  for (const rule of CONTEXT_STAT_DISAMBIGUATION_RULES) {
    const matched =
      typeof rule.match === "string"
        ? rule.match.toLowerCase() === statId.toLowerCase()
        : rule.match.test(statId);
    if (matched && rule.when(norm)) {
      return typeof rule.rewrite === "string" ? rule.rewrite : rule.rewrite(statId);
    }
  }
  return statId;
}

export interface StatResolutionResult {
  id: string;
  /** All equivalent twin IDs when Trade2 lists exact duplicate `(domain, text)` entries. */
  ids?: string[];
  text: string;
  matchType: "id" | "exact" | "alias" | "fuzzy";
  scope?: "local" | "global";
  /** True when matched via negative-polarity rewrite (reduced->increased, less->more, slower->faster). */
  negateBounds?: boolean;
  /** True when matched via an opposite-sign alias so callers swap/negate min, max, and weight bounds. */
  negated?: boolean;
}

const NEGATIVE_POLARITY_REWRITE_RE = /\b(reduced|less|slower)\b/gi;
const OFFICIAL_NEGATIVE_POLARITY_RE = /\b(?:reduced|less)\b/i;

function rewriteNegativePolarity(text: string): string | null {
  let changed = false;
  const rewritten = text.replace(NEGATIVE_POLARITY_REWRITE_RE, (m) => {
    changed = true;
    const lower = m.toLowerCase();
    if (lower === "reduced") return m[0] === "R" ? "Increased" : "increased";
    if (lower === "less") return m[0] === "L" ? "More" : "more";
    return m[0] === "S" ? "Faster" : "faster";
  });
  return changed && rewritten !== text ? rewritten : null;
}

/**
 * Resolves either a raw PoE2 Trade2 stat ID (`explicit.stat_...`, `pseudo.pseudo_...`) or a human/game mod text
 * (e.g. `"Adds # to # Physical Damage to Attacks"`, `"+#% to Chaos Resistance"`) into a verified Trade2 stat ID.
 * Returns `null` when no verified stat matches with high confidence.
 */
export function resolveTrade2StatId(raw: string, ctx?: StatResolveContext): StatResolutionResult | null {
  return resolveTrade2StatIdInner(raw, ctx, true);
}

function resolveTrade2StatIdInner(
  raw: string,
  ctx: StatResolveContext | undefined,
  allowPolarityFallback: boolean,
): StatResolutionResult | null {
  const { cleaned: trimmed, domain: tagDomain } = stripStatDomainTag(raw.trim());
  if (!trimmed) return null;
  const domain = ctx?.domain ?? tagDomain;

  if (TRADE2_STAT_ID_RE.test(trimmed)) {
    const rewrittenId = applyStatDomainOverride(trimmed, domain);
    // A domain override (`fractured.`, `desecrated.`, ...) rewrites the prefix of a known explicit stat;
    // look that canonical explicit form up too so known stats keep working under any domain tag.
    const domainCanonical = (id: string) =>
      id.replace(/^(?:implicit|fractured|desecrated|crafted|rune|enchant)\./i, "explicit.");
    const known = POE2_TRADE2_STAT_ENTRIES.find(
      (e) =>
        e.id === rewrittenId ||
        e.localId === rewrittenId ||
        e.beltImplicitId === rewrittenId ||
        e.sanctumId === rewrittenId ||
        e.id === trimmed ||
        e.localId === trimmed ||
        e.beltImplicitId === trimmed ||
        e.sanctumId === trimmed ||
        e.id === domainCanonical(rewrittenId) ||
        e.localId === domainCanonical(rewrittenId) ||
        e.id === domainCanonical(trimmed) ||
        e.localId === domainCanonical(trimmed),
    );
    const baseOf = (id: string) => id.split("|")[0]!;
    // Generated option-style stats (`<domain>.stat_<base>|<option>`) from Trade2's own stats dump count
    // as verified: exact option pairs and their base ids.
    const optionText =
      OPTION_STAT_TEXT_BY_ID.get(trimmed) ??
      OPTION_STAT_TEXT_BY_ID.get(rewrittenId) ??
      (OPTION_STAT_BASE_IDS.has(baseOf(trimmed)) ? OPTION_STAT_TEXT_BY_BASE.get(baseOf(trimmed)) : undefined) ??
      (OPTION_STAT_BASE_IDS.has(baseOf(rewrittenId)) ? OPTION_STAT_TEXT_BY_BASE.get(baseOf(rewrittenId)) : undefined);
    const dynKnown = known || optionText !== undefined
      ? undefined
      : (DYNAMIC_STATS_BY_ID.get(rewrittenId) ??
        DYNAMIC_STATS_BY_ID.get(trimmed) ??
        DYNAMIC_STATS_BY_ID.get(domainCanonical(rewrittenId)) ??
        DYNAMIC_STATS_BY_ID.get(domainCanonical(trimmed)));
    // Fail closed: an unknown raw ID must be present in the live `/data/stats` registry (or the static
    // verified dictionary above) before it is used in a query. Otherwise GGG silently ignores the
    // unknown ID and the search is loosened. The one documented exception is the Allocates notable
    // stat hash (`stat_2954116742`), which carries an option hash instead of appearing as a plain stat.
    if (!known && !dynKnown && optionText === undefined && !/\.stat_2954116742(?:\||$)/i.test(trimmed)) return null;
    return { id: rewrittenId, text: known?.text ?? dynKnown?.text ?? optionText ?? trimmed, matchType: "id" };
  }

  const allocatesMatch = trimmed.match(/^allocates\s+(.+)$/i);
  if (allocatesMatch) {
    const notableQuery = allocatesMatch[1]!.trim().toLowerCase();
    const hit = DYNAMIC_ALLOCATES_MAP.get(notableQuery);
    if (hit) {
      const isJewel = (ctx?.category ?? "").toLowerCase().startsWith("jewel");
      const effectiveDomain = domain ?? (isJewel ? "explicit" : "enchant");
      return {
        id: `${effectiveDomain}.stat_2954116742|${hit.hash}`,
        text: `Allocates ${hit.notableName}`,
        matchType: "exact",
      };
    }
    return null;
  }

  const folded = foldStatText(trimmed);
  if (!folded) return null;

  const exact = EXACT_STAT_MAP.get(folded);
  if (exact) {
    if (!domain && !exact.sanctumId && isSanctumRelicScope(ctx)) {
      const sanctumDyn = DYNAMIC_STATS_MAP.get(folded)?.find((c) => c.domain === "sanctum");
      if (sanctumDyn) {
        return { id: sanctumDyn.id, text: sanctumDyn.text, matchType: "exact" };
      }
    }
    const baseId = pickEntryId(exact, trimmed, ctx);
    const id = applyStatDomainOverride(baseId, domain);
    const scope = resolveCritScope(exact, baseId, trimmed, ctx);
    const dynBucket = DYNAMIC_STATS_MAP.get(folded);
    if (dynBucket && dynBucket.length > 1) {
      const dotIdx = id.indexOf(".");
      const exactDomain = (dotIdx > 0 ? id.slice(0, dotIdx).toLowerCase() : "explicit") as Trade2StatDomainOverride;
      const twinEntries = pickDynamicStatEntries(dynBucket, exactDomain, ctx);
      const twinIds = [
        ...new Set(twinEntries.map((t) => (domain && t.domain !== domain ? applyStatDomainOverride(t.id, domain) : t.id))),
      ];
      if (twinIds.length > 1 && twinIds.includes(id)) {
        return { id: twinIds[0]!, ids: twinIds, text: exact.text, matchType: "exact", ...(scope ? { scope } : {}) };
      }
    }
    return { id, text: exact.text, matchType: "exact", ...(scope ? { scope } : {}) };
  }

  const alias = ALIAS_STAT_MAP.get(folded);
  if (alias) {
    const baseId = pickEntryId(alias, trimmed, ctx);
    const id = applyStatDomainOverride(baseId, domain);
    const scope = resolveCritScope(alias, baseId, trimmed, ctx);
    return { id, text: alias.text, matchType: "alias", ...(scope ? { scope } : {}) };
  }

  const negatedAlias = NEGATED_ALIAS_STAT_MAP.get(folded);
  if (negatedAlias) {
    const baseId = pickEntryId(negatedAlias, trimmed, ctx);
    const id = applyStatDomainOverride(baseId, domain);
    const scope = resolveCritScope(negatedAlias, baseId, trimmed, ctx);
    return { id, text: negatedAlias.text, matchType: "alias", ...(scope ? { scope } : {}), negated: true };
  }

  const dynamicHits = DYNAMIC_STATS_MAP.get(folded);
  if (dynamicHits && dynamicHits.length > 0) {
    const pickedEntries = pickDynamicStatEntries(dynamicHits, domain, ctx);
    const primary = pickedEntries[0]!;
    const ids = [
      ...new Set(pickedEntries.map((p) => (domain && p.domain !== domain ? applyStatDomainOverride(p.id, domain) : p.id))),
    ];
    return {
      id: ids[0]!,
      ...(ids.length > 1 ? { ids } : {}),
      text: primary.text,
      matchType: "exact",
    };
  }

  // Controlled high-precision token similarity fallback (never guesses across unrelated mods)
  const qTokens = tokenizeStat(folded);
  if (qTokens.length === 0) return null;
  const qSet = new Set(qTokens);
  const qHasPct = folded.includes("%");
  const qHasNum = folded.includes("#");
  const qHasCapWord = qSet.has("resistance") || qSet.has("block");

  let best: { entry: Trade2StatDictionaryEntry; score: number } | null = null;
  let secondBestScore = 0;

  for (const cand of STAT_TOKENS) {
    if (cand.tokens.size === 0) continue;
    // Never cross-match across critical qualifiers like "spell", "more", "less", or direction words.
    if (cand.tokens.has("spell") !== qSet.has("spell")) continue;
    if (cand.tokens.has("more") !== qSet.has("more")) continue;
    if (cand.tokens.has("less") !== qSet.has("less")) continue;
    if (cand.tokens.has("reduced") !== qSet.has("reduced")) continue;
    if (qSet.has("increased") && !cand.tokens.has("increased")) continue;
    // Enforce % presence parity when query includes a value or %.
    const candHasPct = cand.folded.includes("%");
    if ((qHasPct || qHasNum) && candHasPct !== qHasPct) continue;
    // Keep "maximum" meaningful on resistance/block cap stats.
    const candHasCapWord = cand.tokens.has("resistance") || cand.tokens.has("block");
    if ((qHasCapWord || candHasCapWord) && cand.tokens.has("maximum") !== qSet.has("maximum")) continue;
    let inter = 0;
    for (const t of qSet) {
      if (cand.tokens.has(t)) inter++;
    }
    if (inter === 0) continue;

    // Require high coverage of query tokens and strong Jaccard similarity
    const recall = inter / qSet.size;
    const precision = inter / cand.tokens.size;
    if (recall < 0.8) continue;
    const jaccard = inter / (qSet.size + cand.tokens.size - inter);
    const score = 0.55 * jaccard + 0.3 * recall + 0.15 * precision;

    if (!best || score > best.score) {
      if (best) secondBestScore = Math.max(secondBestScore, best.score);
      best = { entry: cand.entry, score };
    } else {
      secondBestScore = Math.max(secondBestScore, score);
    }
  }

  if (best && best.score >= 0.78 && best.score - secondBestScore >= 0.05) {
    const baseId = pickEntryId(best.entry, trimmed, ctx);
    const id = applyStatDomainOverride(baseId, domain);
    const scope = resolveCritScope(best.entry, baseId, trimmed, ctx);
    return { id, text: best.entry.text, matchType: "fuzzy", ...(scope ? { scope } : {}) };
  }

  if (allowPolarityFallback) {
    const rewritten = rewriteNegativePolarity(trimmed);
    if (rewritten) {
      const flipped = resolveTrade2StatIdInner(rewritten, { ...ctx, domain }, false);
      if (flipped && flipped.matchType !== "id" && !OFFICIAL_NEGATIVE_POLARITY_RE.test(flipped.text)) {
        return { ...flipped, negateBounds: true };
      }
    }
  }

  return null;
}

export interface Trade2StatCandidate {
  text: string;
  id: string;
  score: number;
}

/**
 * Top fuzzy candidates for an unresolved stat filter query: text, Trade2 stat ID and a similarity
 * score (0-1). Used in unresolved-filter errors so callers can see the closest verified wordings.
 * Raw stat IDs never produce candidates (they are matched by ID, not wording).
 */
export function getTrade2StatCandidates(raw: string, limit = 3): Trade2StatCandidate[] {
  const trimmed = raw.trim();
  const { cleaned } = stripStatDomainTag(trimmed);
  if (!cleaned || TRADE2_STAT_ID_RE.test(cleaned)) return [];
  const folded = foldStatText(cleaned);
  const qTokens = tokenizeStat(folded);
  if (qTokens.length === 0) return [];
  const qSet = new Set(qTokens);
  const seen = new Set<string>();
  const scored: Trade2StatCandidate[] = [];

  const consider = (id: string, text: string, tokens: Set<string>) => {
    if (!id || !text || tokens.size === 0 || seen.has(id)) return;
    let inter = 0;
    for (const t of qSet) {
      if (tokens.has(t)) inter++;
    }
    if (inter === 0) return;
    let penalty = 0;
    if (tokens.has("spell") !== qSet.has("spell")) penalty += 0.12;
    if (tokens.has("more") !== qSet.has("more")) penalty += 0.12;
    const recall = inter / qSet.size;
    const precision = inter / tokens.size;
    const jaccard = inter / (qSet.size + tokens.size - inter);
    const score = Math.max(0, 0.55 * jaccard + 0.3 * recall + 0.15 * precision - penalty);
    if (score <= 0) return;
    seen.add(id);
    scored.push({ text, id, score: Math.round(score * 100) / 100 });
  };

  for (const cand of STAT_TOKENS) {
    consider(cand.entry.id, cand.entry.text, cand.tokens);
  }
  for (const [id, entry] of DYNAMIC_STATS_BY_ID) {
    consider(id, entry.text, new Set(tokenizeStat(foldStatText(entry.text))));
  }

  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return scored.slice(0, Math.max(0, limit));
}

const STAT_PLAIN_ROLLED_RANGE_RE = /(?<=\d)\([+-]?\d+(?:\.\d+)?(?:\s*[-–]\s*[+-]?\d+(?:\.\d+)?)?\)/g;
const STAT_PLAIN_BARE_RANGE_RE = /\(([+-]?\d+(?:\.\d+)?)\s*[-–]\s*[+-]?\d+(?:\.\d+)?\)/g;
const STAT_NUMBER_SPAN_RE = /(?<![\w.])[+-]?\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?/g;
const STAT_SPAN_START_NUM_RE = /^[+-]?\d+(?:\.\d+)?/;
const STAT_SLOT_RE = /#|(?<![\w.])[+-]?\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?/g;

/**
 * Extracts the numeric roll value from a mod line by aligning numbers in `raw` against `#` holes
 * vs literal numbers in the resolved Trade2 stat `template` (e.g. `"Every 3 seconds, Recover 20% of maximum Life"`
 * against `"Every 3 seconds, Recover #% of maximum Life"` returns `20`, not `3`), and averaging `# to #`
 * damage ranges (e.g. `"Adds 10 to 20 Fire Damage"` returns `15`).
 */
export function extractStatValueFromTemplate(raw: string, template?: string): number | undefined {
  const plain = raw
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(STAT_PLAIN_ROLLED_RANGE_RE, "")
    .replace(STAT_PLAIN_BARE_RANGE_RE, "$1");
  const values: number[] = [];
  for (const m of plain.matchAll(STAT_NUMBER_SPAN_RE)) {
    const startNum = m[0].match(STAT_SPAN_START_NUM_RE);
    if (startNum) {
      const n = Number(startNum[0]);
      if (Number.isFinite(n)) values.push(n);
    }
  }
  let picked: number[];
  let average: boolean;
  if (template === undefined) {
    picked = values;
    average = foldStatText(plain).includes("# to #");
  } else {
    const slots = [...template.matchAll(STAT_SLOT_RE)].map((m) => m[0]);
    const holes: number[] = [];
    const literals: string[] = [];
    for (let i = 0; i < slots.length; i++) {
      if (slots[i] === "#") holes.push(i);
      else literals.push(slots[i]!);
    }
    if (holes.length === 0) return undefined;
    if (values.length === slots.length) {
      picked = holes.map((i) => values[i]!);
    } else if (literals.length === 0) {
      picked = values;
    } else {
      picked = [...values];
      for (const literal of literals) {
        const litNum = Number(literal.match(STAT_SPAN_START_NUM_RE)?.[0] ?? NaN);
        if (Number.isFinite(litNum)) {
          const idx = picked.indexOf(litNum);
          if (idx !== -1) picked.splice(idx, 1);
        }
      }
    }
    average = foldStatText(template).includes("# to #");
  }
  if (picked.length === 0) return undefined;
  const rawValue = picked.length >= 2 && average ? (picked[0]! + picked[1]!) / 2 : picked[0]!;
  if (!Number.isFinite(rawValue)) return undefined;
  const rounded = Math.round(rawValue * 100) / 100;
  return Number.isInteger(rounded) ? Math.trunc(rounded) : rounded;
}

/** A number typed into an option stat's `#` slot ("+2 to Level of all Ice Shot Skills") is its min roll. Raw IDs never carry one. */
function optionStatMinFromText(resolved: StatResolutionResult, raw: string): number | undefined {
  if (resolved.matchType === "id" || !resolved.id.includes("|") || !resolved.text.includes("#")) return undefined;
  return extractStatValueFromTemplate(raw, resolved.text);
}

function parseFiniteNum(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.trim());
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

interface StatFilterConversion {
  filter: Record<string, unknown> | null;
  twinFilters?: Array<Record<string, unknown>>;
  resolved?: ResolvedTrade2Stat;
  unresolved?: string;
}

function negateZeroSafe(n: number): number {
  return n === 0 ? 0 : -n;
}

function flipBoundsForNegativePolarity(min: number | undefined, max: number | undefined): { min?: number; max?: number } {
  return {
    min: max !== undefined ? negateZeroSafe(max) : undefined,
    max: min !== undefined ? negateZeroSafe(min) : undefined,
  };
}

function toStatFilter(
  entry: Trade2StatFilterInput | string | unknown,
  ctx?: StatResolveContext,
): StatFilterConversion {
  if (typeof entry === "string") {
    const raw = entry.trim();
    if (!raw) return { filter: null };
    const resolved = resolveTrade2StatId(raw, ctx);
    if (!resolved) return { filter: null, unresolved: raw };
    const rawMin = optionStatMinFromText(resolved, raw);
    const bounds =
      resolved.negateBounds || resolved.negated
        ? flipBoundsForNegativePolarity(rawMin, undefined)
        : { min: rawMin, max: undefined };
    const value: Record<string, number> = {};
    if (bounds.min !== undefined) value.min = bounds.min;
    if (bounds.max !== undefined) value.max = bounds.max;
    const hasValue = Object.keys(value).length > 0;
    const hasTwins = Boolean(resolved.ids && resolved.ids.length > 1);
    const resolvedMeta: ResolvedTrade2Stat = {
      input: raw,
      id: resolved.id,
      ...(hasTwins ? { ids: resolved.ids } : {}),
      text: resolved.text,
      matchType: resolved.matchType,
      ...(resolved.scope ? { scope: resolved.scope } : {}),
      ...(bounds.min !== undefined ? { min: bounds.min } : {}),
      ...(bounds.max !== undefined ? { max: bounds.max } : {}),
      ...(resolved.negateBounds ? { negateBounds: true } : {}),
    };
    if (hasTwins) {
      return {
        filter: null,
        twinFilters: resolved.ids!.map((id) => (hasValue ? { id, value: { ...value } } : { id })),
        resolved: resolvedMeta,
      };
    }
    return {
      filter: hasValue ? { id: resolved.id, value } : { id: resolved.id },
      resolved: resolvedMeta,
    };
  }
  if (!entry || typeof entry !== "object") {
    return { filter: null, unresolved: String(entry) };
  }
  const e = entry as Record<string, unknown>;
  const rawIdentifier =
    (typeof e.id === "string" && e.id.trim()) ||
    (typeof e.text === "string" && e.text.trim()) ||
    (typeof e.stat === "string" && e.stat.trim()) ||
    (typeof e.mod === "string" && e.mod.trim()) ||
    (typeof e.name === "string" && e.name.trim()) ||
    "";

  if (!rawIdentifier) {
    return { filter: null, unresolved: JSON.stringify(entry) };
  }

  const localOverride = typeof e.local === "boolean" ? e.local : undefined;
  const domainOverride: Trade2StatDomainOverride | undefined =
    e.fractured === true
      ? "fractured"
      : e.desecrated === true
        ? "desecrated"
        : e.implicit === true
          ? "implicit"
          : e.enchant === true
            ? "enchant"
            : undefined;
  const effectiveCtx: StatResolveContext | undefined =
    localOverride !== undefined || domainOverride !== undefined
      ? {
          ...ctx,
          ...(localOverride !== undefined ? { local: localOverride } : {}),
          ...(domainOverride !== undefined ? { domain: domainOverride } : {}),
        }
      : ctx;
  const resolved = resolveTrade2StatId(rawIdentifier, effectiveCtx);
  if (!resolved) {
    return { filter: null, unresolved: rawIdentifier };
  }

  const nestedVal = e.value && typeof e.value === "object" ? (e.value as Record<string, unknown>) : undefined;
  const rawMin = parseFiniteNum(e.min ?? nestedVal?.min) ?? optionStatMinFromText(resolved, rawIdentifier);
  const rawMax = parseFiniteNum(e.max ?? nestedVal?.max);
  const rawWeight = parseFiniteNum(e.weight ?? nestedVal?.weight);
  const bounds =
    resolved.negateBounds || resolved.negated
      ? flipBoundsForNegativePolarity(rawMin, rawMax)
      : { min: rawMin, max: rawMax };
  const min = bounds.min;
  const max = bounds.max;
  const weight = resolved.negated && rawWeight !== undefined ? negateZeroSafe(rawWeight) : rawWeight;

  const value: Record<string, number> = {};
  if (min !== undefined) value.min = min;
  if (max !== undefined) value.max = max;
  if (weight !== undefined) value.weight = weight;

  const hasTwins = Boolean(resolved.ids && resolved.ids.length > 1);
  const resolvedMeta: ResolvedTrade2Stat = {
    input: rawIdentifier,
    id: resolved.id,
    ...(hasTwins ? { ids: resolved.ids } : {}),
    text: resolved.text,
    matchType: resolved.matchType,
    ...(resolved.scope ? { scope: resolved.scope } : {}),
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
    ...(weight !== undefined ? { weight } : {}),
    ...(resolved.negateBounds ? { negateBounds: true } : {}),
  };
  if (hasTwins) {
    return {
      filter: null,
      twinFilters: resolved.ids!.map((id) => (Object.keys(value).length ? { id, value: { ...value } } : { id })),
      resolved: resolvedMeta,
    };
  }
  return {
    filter: Object.keys(value).length ? { id: resolved.id, value } : { id: resolved.id },
    resolved: resolvedMeta,
  };
}

interface NormalizedStatListResult {
  filters: Array<Record<string, unknown>>;
  twinGroups: Array<Array<Record<string, unknown>>>;
  resolved: ResolvedTrade2Stat[];
  unresolved: string[];
}

function normalizeStatList(
  raw: Trade2SearchParams["stats"] | Trade2SearchParams["weighted_stats"],
  ctx?: StatResolveContext,
  isWeighted = false,
  splitTwins = false,
): NormalizedStatListResult {
  const filters: Array<Record<string, unknown>> = [];
  const twinGroups: Array<Array<Record<string, unknown>>> = [];
  const resolved: ResolvedTrade2Stat[] = [];
  const unresolved: string[] = [];

  if (!raw) return { filters, twinGroups, resolved, unresolved };

  const push = (conv: StatFilterConversion) => {
    if (conv.filter) filters.push(conv.filter);
    if (conv.twinFilters && conv.twinFilters.length > 0) {
      if (splitTwins) twinGroups.push(conv.twinFilters);
      else filters.push(...conv.twinFilters);
    }
    if (conv.resolved) resolved.push(conv.resolved);
    if (conv.unresolved) unresolved.push(conv.unresolved);
  };

  if (typeof raw === "string") {
    for (const part of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
      push(toStatFilter(part, ctx));
    }
    return { filters, twinGroups, resolved, unresolved };
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      push(toStatFilter(item, ctx));
    }
    return { filters, twinGroups, resolved, unresolved };
  }
  if (typeof raw === "object") {
    for (const [key, v] of Object.entries(raw)) {
      if (!key.trim()) continue;
      const numVal = parseFiniteNum(v);
      if (numVal !== undefined) {
        push(toStatFilter({ id: key, ...(isWeighted ? { weight: numVal } : { min: numVal }) }, ctx));
      } else if (v && typeof v === "object") {
        push(toStatFilter({ id: key, ...(v as Record<string, unknown>) }, ctx));
      } else {
        push(toStatFilter(key, ctx));
      }
    }
    return { filters, twinGroups, resolved, unresolved };
  }
  return { filters, twinGroups, resolved, unresolved };
}

export function parseMaxPrice(input?: string | { amount: number; currency: string }): { max: number; option: string } | null {
  if (!input) return null;
  if (typeof input === "object") {
    const opt = normalizeCurrency(input.currency);
    return Number.isFinite(input.amount) && input.amount > 0 ? { max: input.amount, option: opt } : null;
  }
  const m = input.trim().match(/^(\d+(?:\.\d+)?)\s*([a-z][a-z\s'-]*)$/i);
  if (!m) return null;
  const amount = Number(m[1]);
  const currency = normalizeCurrency(m[2]!);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return { max: amount, option: currency };
}

function describeProvisional100Trade2Stat(raw: string): string | null {
  if (/\bmore\s+(?:spell|fire|cold|lightning|chaos|elemental)\s+damage\b/i.test(raw)) {
    return "PoE2 1.0.0 changed Wand, Staff, and Focus prefixes from #% increased to #% more Spell/Elemental Damage; its live Trade2 stat ID is pending GGG's 1.0.0 trade stat dictionary release.";
  }
  if (/\bmaximum\s+quality\b/i.test(raw)) {
    return "PoE2 1.0.0 added +#% to Maximum Quality (Essence of the Breach / 50% hard cap); its live Trade2 stat ID is pending GGG's 1.0.0 trade stat dictionary release.";
  }
  if (/\bflask\s+charges?\s+per\s+second\b/i.test(raw)) {
    return "PoE2 1.0.0 added Belt prefix and updated Fine Belt implicit Flask Charges per second modifiers; its live Trade2 stat ID is pending GGG's 1.0.0 trade stat dictionary release.";
  }
  return null;
}

const TRADE2_SORT_ALIASES: Record<string, { option: Trade2SortOption; sortObj: Record<string, "asc" | "desc"> }> = {
  price_asc: { option: "price_asc", sortObj: { price: "asc" } },
  "price:asc": { option: "price_asc", sortObj: { price: "asc" } },
  price: { option: "price_asc", sortObj: { price: "asc" } },
  price_desc: { option: "price_desc", sortObj: { price: "desc" } },
  "price:desc": { option: "price_desc", sortObj: { price: "desc" } },
  dps_desc: { option: "dps_desc", sortObj: { dps: "desc" } },
  "dps:desc": { option: "dps_desc", sortObj: { dps: "desc" } },
  dps: { option: "dps_desc", sortObj: { dps: "desc" } },
  pdps_desc: { option: "pdps_desc", sortObj: { pdps: "desc" } },
  "pdps:desc": { option: "pdps_desc", sortObj: { pdps: "desc" } },
  pdps: { option: "pdps_desc", sortObj: { pdps: "desc" } },
  edps_desc: { option: "edps_desc", sortObj: { edps: "desc" } },
  "edps:desc": { option: "edps_desc", sortObj: { edps: "desc" } },
  edps: { option: "edps_desc", sortObj: { edps: "desc" } },
  es_desc: { option: "es_desc", sortObj: { es: "desc" } },
  "es:desc": { option: "es_desc", sortObj: { es: "desc" } },
  es: { option: "es_desc", sortObj: { es: "desc" } },
  evasion_desc: { option: "evasion_desc", sortObj: { ev: "desc" } },
  "evasion:desc": { option: "evasion_desc", sortObj: { ev: "desc" } },
  ev_desc: { option: "evasion_desc", sortObj: { ev: "desc" } },
  "ev:desc": { option: "evasion_desc", sortObj: { ev: "desc" } },
  evasion: { option: "evasion_desc", sortObj: { ev: "desc" } },
  ev: { option: "evasion_desc", sortObj: { ev: "desc" } },
  armour_desc: { option: "armour_desc", sortObj: { ar: "desc" } },
  "armour:desc": { option: "armour_desc", sortObj: { ar: "desc" } },
  armor_desc: { option: "armour_desc", sortObj: { ar: "desc" } },
  ar_desc: { option: "armour_desc", sortObj: { ar: "desc" } },
  "ar:desc": { option: "armour_desc", sortObj: { ar: "desc" } },
  armour: { option: "armour_desc", sortObj: { ar: "desc" } },
  armor: { option: "armour_desc", sortObj: { ar: "desc" } },
  ar: { option: "armour_desc", sortObj: { ar: "desc" } },
  indexed_desc: { option: "indexed_desc", sortObj: { indexed: "desc" } },
  "indexed:desc": { option: "indexed_desc", sortObj: { indexed: "desc" } },
  indexed: { option: "indexed_desc", sortObj: { indexed: "desc" } },
  newest: { option: "indexed_desc", sortObj: { indexed: "desc" } },
  recent: { option: "indexed_desc", sortObj: { indexed: "desc" } },
  spirit_desc: { option: "spirit_desc", sortObj: { spirit: "desc" } },
  "spirit:desc": { option: "spirit_desc", sortObj: { spirit: "desc" } },
  spirit: { option: "spirit_desc", sortObj: { spirit: "desc" } },
  block_desc: { option: "block_desc", sortObj: { block: "desc" } },
  "block:desc": { option: "block_desc", sortObj: { block: "desc" } },
  block: { option: "block_desc", sortObj: { block: "desc" } },
  crit_desc: { option: "crit_desc", sortObj: { crit: "desc" } },
  "crit:desc": { option: "crit_desc", sortObj: { crit: "desc" } },
  crit: { option: "crit_desc", sortObj: { crit: "desc" } },
  aps_desc: { option: "aps_desc", sortObj: { aps: "desc" } },
  "aps:desc": { option: "aps_desc", sortObj: { aps: "desc" } },
  aps: { option: "aps_desc", sortObj: { aps: "desc" } },
};

const WEIGHT_SORT_KEYS = new Set([
  "weight_desc",
  "weighted_sum_desc",
  "weight:desc",
  "weighted_sum:desc",
  "weight",
  "weighted",
  "weighted_sum",
]);

export function resolveTrade2Sort(
  raw?: string,
  weightGroupIndex?: number,
): {
  option: Trade2SortOption;
  sortObj: Record<string, "asc" | "desc">;
  warning?: string;
} {
  if (!raw || !raw.trim()) {
    return { option: "price_asc", sortObj: { price: "asc" } };
  }
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (WEIGHT_SORT_KEYS.has(key)) {
    if (weightGroupIndex === -1) {
      return {
        option: "price_asc",
        sortObj: { price: "asc" },
        warning: `Sort "${raw}" requires weighted_stats; defaulted to "price_asc".`,
      };
    }
    const idx = weightGroupIndex ?? 0;
    return { option: "weight_desc", sortObj: { [`statgroup.${idx}`]: "desc" } };
  }
  const statGroupMatch = key.match(/^statgroup\.(\d+)(?::(asc|desc))?$/);
  if (statGroupMatch) {
    const idx = Number(statGroupMatch[1]);
    const dir = (statGroupMatch[2] as "asc" | "desc" | undefined) ?? "desc";
    return { option: "weight_desc", sortObj: { [`statgroup.${idx}`]: dir } };
  }
  const explicitStatSortMatch = key.match(/^(stat\.explicit\.stat_\d+)(?::(asc|desc))?$/);
  if (explicitStatSortMatch) {
    const statKey = explicitStatSortMatch[1]!;
    const dir = (explicitStatSortMatch[2] as "asc" | "desc" | undefined) ?? "desc";
    return { option: statKey as Trade2SortOption, sortObj: { [statKey]: dir } };
  }
  const matched = TRADE2_SORT_ALIASES[key];
  if (matched) {
    return { option: matched.option, sortObj: { ...matched.sortObj } };
  }
  return {
    option: "price_asc",
    sortObj: { price: "asc" },
    warning: `Unrecognized sort "${raw}"; defaulted to "price_asc". Supported: price_asc, price_desc, dps_desc, pdps_desc, edps_desc, es_desc, evasion_desc, armour_desc, weight_desc, indexed_desc, spirit_desc, block_desc, crit_desc, aps_desc, stat.explicit.stat_<id>[:asc|desc].`,
  };
}

/**
 * PoE2 1.0.0 base type renames / aliases for Trade2 `query.type` canonicalization.
 * Equipment renames match `data/bases-1.0.json`; tablet renames cover the 1.0 Precursor Tablet drops.
 */
const TRADE2_BASE_TYPE_ALIASES: Readonly<Record<string, string>> = {
  // PoE2 1.0.0 Tablet renames ("* Precursor Tablet" -> "* Tablet")
  "abyss precursor tablet": "Abyss Tablet",
  "breach precursor tablet": "Breach Tablet",
  "delirium precursor tablet": "Delirium Tablet",
  "expedition precursor tablet": "Expedition Tablet",
  "ritual precursor tablet": "Ritual Tablet",
  "overseer precursor tablet": "Overseer Tablet",
  "irradiated precursor tablet": "Irradiated Tablet",
  "temple precursor tablet": "Temple Tablet",
  // PoE2 1.0.0 equipment base renames (canonical names verified in data/bases-1.0.json)
  "armoured vest": "Adorned Coat",
  "devout garb": "Umbral Garb",
  "mail coat": "Belted Coat",
  "plated raiment": "Scholar's Raiment",
  "slayer armour": "Overclad Armour",
  "torment jacket": "Reckoner Jacket",
  "steeltoe boots": "Studded Boots",
  "elegant focus": "Attuned Focus",
  "magus focus": "Oracular Focus",
  "grand mitts": "Destroyer Mitts",
  "armoured cap": "Plumed Cap",
  "pious sceptre": "Chronal Sceptre",
  "sword spear": "Bladed Spear",
  "spriggan staff": "Druidic Staff",
  "wyrm quarterstaff": "Aeonic Quarterstaff",
  "runeforged armoured vest": "Runeforged Adorned Coat",
  "runeforged devout garb": "Runeforged Umbral Garb",
  "runeforged mail coat": "Runeforged Belted Coat",
  "runeforged plated raiment": "Runeforged Scholar's Raiment",
  "runeforged slayer armour": "Runeforged Overclad Armour",
  "runeforged torment jacket": "Runeforged Reckoner Jacket",
  "runemastered armoured vest": "Runemastered Adorned Coat",
  "runemastered enlightened robe": "Runemastered Arcane Raiment",
  "runemastered plated raiment": "Runemastered Scholar's Raiment",
  "runeforged steeltoe boots": "Runeforged Studded Boots",
  "runemastered steeltoe boots": "Runemastered Studded Boots",
  "runeforged grand mitts": "Runeforged Destroyer Mitts",
  "runeforged armoured cap": "Runeforged Plumed Cap",
  "runemastered armoured cap": "Runemastered Plumed Cap",
};

const BASES_LOWER_CACHE = new WeakMap<object, Map<string, string>>();

function getCanonicalBaseLowerMap(): Map<string, string> {
  const { bases } = loadBasesPack10();
  let map = BASES_LOWER_CACHE.get(bases);
  if (!map) {
    map = new Map<string, string>();
    for (const key of Object.keys(bases)) {
      map.set(key.toLowerCase(), key);
    }
    BASES_LOWER_CACHE.set(bases, map);
  }
  return map;
}

export function canonicalizeTrade2BaseType(raw?: string): { baseType?: string; warning?: string } {
  const trimmed = raw?.trim();
  if (!trimmed) return {};
  const { bases } = loadBasesPack10();
  if (Object.prototype.hasOwnProperty.call(bases, trimmed)) {
    return { baseType: trimmed };
  }
  const lowerKey = trimmed.toLowerCase().replace(/\s+/g, " ");
  const canonicalFromData = getCanonicalBaseLowerMap().get(lowerKey);
  if (canonicalFromData) {
    return { baseType: canonicalFromData };
  }
  const aliasTarget = TRADE2_BASE_TYPE_ALIASES[lowerKey];
  if (aliasTarget) {
    return {
      baseType: aliasTarget,
      warning: `Base type "${trimmed}" was renamed to "${aliasTarget}" in PoE2 1.0.0; normalized query.type to "${aliasTarget}".`,
    };
  }
  return { baseType: trimmed };
}

function statFilterOverlapSignature(f: Record<string, unknown>): string {
  const val = f.value && typeof f.value === "object" && !Array.isArray(f.value)
    ? (f.value as Record<string, unknown>)
    : undefined;
  return JSON.stringify([
    val?.min ?? null,
    val?.max ?? null,
    val?.weight ?? null,
    val?.option ?? null,
    Boolean(f.disabled),
  ]);
}

/**
 * Inside `type: "count"` stat groups, drops `fractured.stat_X` entries when an
 * `explicit.stat_X` entry exists with identical `min`/`max`/`weight`/`option`/`disabled`.
 * Preserves entries with distinct thresholds or options.
 */
export function deduplicateCountFracturedOverlaps(
  filters: ReadonlyArray<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  const explicitSigs = new Map<string, Set<string>>();
  for (const f of filters) {
    const id = typeof f.id === "string" ? f.id : "";
    const m = id.match(/^explicit\.(.+)$/i);
    if (!m) continue;
    const suffix = m[1]!.toLowerCase();
    let set = explicitSigs.get(suffix);
    if (!set) {
      set = new Set();
      explicitSigs.set(suffix, set);
    }
    set.add(statFilterOverlapSignature(f));
  }
  if (explicitSigs.size === 0) return [...filters];
  return filters.filter((f) => {
    const id = typeof f.id === "string" ? f.id : "";
    const m = id.match(/^fractured\.(.+)$/i);
    if (!m) return true;
    const sigs = explicitSigs.get(m[1]!.toLowerCase());
    if (!sigs) return true;
    return !sigs.has(statFilterOverlapSignature(f));
  });
}

export interface Trade2QueryComplexityEstimate {
  score: number;
  groupCount: number;
  filterCount: number;
  weightedFilterCount: number;
  hasWeightGroup: boolean;
  exceedsSoftBudget: boolean;
}

const TRADE2_COMPLEXITY_SOFT_BUDGET = 12;

/** Estimates the server-side complexity of a Trade2 search payload before sending it to GGG. */
export function estimateTrade2QueryComplexity(payload: Record<string, unknown>): Trade2QueryComplexityEstimate {
  const q =
    payload.query && typeof payload.query === "object" && !Array.isArray(payload.query)
      ? (payload.query as Record<string, unknown>)
      : payload;
  const stats = Array.isArray(q.stats) ? q.stats : [];
  let groupCount = 0;
  let filterCount = 0;
  let weightedFilterCount = 0;
  let hasWeightGroup = false;
  let score = 0;

  for (const rawGroup of stats) {
    if (!rawGroup || typeof rawGroup !== "object" || Array.isArray(rawGroup)) continue;
    const group = rawGroup as Record<string, unknown>;
    const type = typeof group.type === "string" ? group.type : "and";
    const filters = Array.isArray(group.filters) ? group.filters : [];
    const activeFilters = filters.filter(
      (f) => f && typeof f === "object" && !Array.isArray(f) && !(f as Record<string, unknown>).disabled,
    );
    if (activeFilters.length === 0 && !group.value) continue;
    groupCount++;
    filterCount += activeFilters.length;
    if (type === "weight" || type === "weight2") {
      hasWeightGroup = true;
      weightedFilterCount += activeFilters.length;
      score += 2 + activeFilters.length * 2;
    } else if (type === "count") {
      score += 1 + activeFilters.length * 1.5;
    } else if (type === "not") {
      score += 1 + activeFilters.length;
    } else {
      score += activeFilters.length;
    }
  }

  return {
    score: Math.round(score * 100) / 100,
    groupCount,
    filterCount,
    weightedFilterCount,
    hasWeightGroup,
    exceedsSoftBudget: score > TRADE2_COMPLEXITY_SOFT_BUDGET,
  };
}

const INDIVIDUAL_ELE_RES_IDS = new Set([
  "explicit.stat_3372524247", // Fire Resistance
  "explicit.stat_4220027924", // Cold Resistance
  "explicit.stat_1671376347", // Lightning Resistance
  "pseudo.pseudo_total_fire_resistance",
  "pseudo.pseudo_total_cold_resistance",
  "pseudo.pseudo_total_lightning_resistance",
]);

const INDIVIDUAL_ATTR_IDS = new Set([
  "explicit.stat_4080418644", // Strength
  "explicit.stat_3261801346", // Dexterity
  "explicit.stat_328541901", // Intelligence
  "pseudo.pseudo_total_strength",
  "pseudo.pseudo_total_dexterity",
  "pseudo.pseudo_total_intelligence",
]);

function isUnboundedStatFilter(f: Record<string, unknown>): boolean {
  if (f.disabled) return false;
  const val = f.value && typeof f.value === "object" && !Array.isArray(f.value)
    ? (f.value as Record<string, unknown>)
    : undefined;
  if (!val) return true;
  return val.min === undefined && val.max === undefined && val.option === undefined;
}

function foldBucketFilters(
  filters: Array<Record<string, unknown>>,
  idSet: ReadonlySet<string>,
  targetPseudoId: string,
  isWeightGroup: boolean,
): Array<Record<string, unknown>> {
  const matchIndices: number[] = [];
  for (let i = 0; i < filters.length; i++) {
    const f = filters[i]!;
    const id = typeof f.id === "string" ? f.id.toLowerCase() : "";
    if (idSet.has(id) && isUnboundedStatFilter(f)) {
      matchIndices.push(i);
    }
  }
  if (matchIndices.length < 2) return filters;

  const matchSet = new Set(matchIndices);
  const existingPseudoIdx = filters.findIndex(
    (f, idx) => !matchSet.has(idx) && typeof f.id === "string" && f.id.toLowerCase() === targetPseudoId,
  );
  const weights = matchIndices.map((idx) => {
    const val = filters[idx]!.value as Record<string, unknown> | undefined;
    return typeof val?.weight === "number" && Number.isFinite(val.weight) ? val.weight : 1;
  });
  const avgWeight = Math.round((weights.reduce((a, b) => a + b, 0) / weights.length) * 100) / 100;
  const firstIdx = matchIndices[0]!;
  const out: Array<Record<string, unknown>> = [];
  for (let i = 0; i < filters.length; i++) {
    if (matchSet.has(i)) {
      if (i === firstIdx && existingPseudoIdx === -1) {
        out.push(isWeightGroup ? { id: targetPseudoId, value: { weight: avgWeight } } : { id: targetPseudoId });
      }
      continue;
    }
    out.push(filters[i]!);
  }
  return out;
}

/**
 * Non-destructively consolidates `weight`/`weight2`/`count` stat groups in a Trade2 payload:
 * - Deduplicates overlapping `fractured.stat_X` entries inside `count` groups.
 * - Folds 2+ unbounded individual elemental resistance filters into `pseudo.pseudo_total_elemental_resistance`.
 * - Folds 2+ unbounded individual attribute filters into `pseudo.pseudo_total_attributes`.
 */
export function consolidateTrade2StatBuckets(payload: Record<string, unknown>): Record<string, unknown> {
  const cloned = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
  const q =
    cloned.query && typeof cloned.query === "object" && !Array.isArray(cloned.query)
      ? (cloned.query as Record<string, unknown>)
      : cloned;
  if (!Array.isArray(q.stats)) return cloned;

  q.stats = q.stats.map((rawGroup) => {
    if (!rawGroup || typeof rawGroup !== "object" || Array.isArray(rawGroup)) return rawGroup;
    const group = rawGroup as Record<string, unknown>;
    const type = typeof group.type === "string" ? group.type : "and";
    if (!Array.isArray(group.filters)) return group;

    let filters = group.filters.filter(
      (f): f is Record<string, unknown> => Boolean(f && typeof f === "object" && !Array.isArray(f)),
    );
    const isWeightGroup = type === "weight" || type === "weight2";
    const isCountGroup = type === "count";
    if (isCountGroup) {
      filters = deduplicateCountFracturedOverlaps(filters);
    }
    if (isWeightGroup || isCountGroup) {
      const val = group.value && typeof group.value === "object" && !Array.isArray(group.value)
        ? (group.value as Record<string, unknown>)
        : undefined;
      const countMin = typeof val?.min === "number" && Number.isFinite(val.min) ? val.min : 1;
      if (isWeightGroup || countMin <= 1) {
        filters = foldBucketFilters(
          filters,
          INDIVIDUAL_ELE_RES_IDS,
          "pseudo.pseudo_total_elemental_resistance",
          isWeightGroup,
        );
        filters = foldBucketFilters(
          filters,
          INDIVIDUAL_ATTR_IDS,
          "pseudo.pseudo_total_attributes",
          isWeightGroup,
        );
      }
    }
    return { ...group, filters };
  });

  return cloned;
}

const TRADE2_FILTER_BUCKETS = [
  "type_filters",
  "equipment_filters",
  "misc_filters",
  "req_filters",
  "map_filters",
  "trade_filters",
] as const;

type Trade2FilterBucketName = (typeof TRADE2_FILTER_BUCKETS)[number];

const EQUIPMENT_FILTER_LABELS: Readonly<Record<string, string>> = {
  ar: "Armour",
  ev: "Evasion",
  es: "ES",
  ward: "Ward",
  dps: "DPS",
  pdps: "pDPS",
  edps: "eDPS",
  spirit: "Spirit",
  block: "Block",
  aps: "APS",
  crit: "Crit",
  rune_sockets: "rune sockets",
  total_augment_sockets: "augment sockets",
};

const REQ_FILTER_LABELS: Readonly<Record<string, string>> = {
  lvl: "req lvl",
  str: "req str",
  dex: "req dex",
  int: "req int",
};

function isPlainFilterRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function cloneFilterValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneFilterValue);
  if (isPlainFilterRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      out[k] = cloneFilterValue(v);
    }
    return out;
  }
  return value;
}

function extractBucketFilters(rawBucket: unknown): Record<string, unknown> | null {
  if (!isPlainFilterRecord(rawBucket)) return null;
  if (rawBucket.disabled === true) return null;
  const source = isPlainFilterRecord(rawBucket.filters) ? rawBucket.filters : rawBucket;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(source)) {
    if (key === "disabled" || key === "filters") continue;
    if (val === undefined) continue;
    out[key] = cloneFilterValue(val);
  }
  return Object.keys(out).length > 0 ? out : null;
}

function readExtraBucketFilters(
  params: Trade2SearchParams,
  bucket: Trade2FilterBucketName,
): Record<string, unknown> | null {
  const fromNested = isPlainFilterRecord(params.filters) ? extractBucketFilters(params.filters[bucket]) : null;
  const fromTopLevel = extractBucketFilters(params[bucket]);
  if (!fromNested && !fromTopLevel) return null;
  const merged: Record<string, unknown> = {};
  for (const src of [fromNested, fromTopLevel]) {
    if (!src) continue;
    for (const [k, v] of Object.entries(src)) {
      const existing = merged[k];
      if (isPlainFilterRecord(existing) && isPlainFilterRecord(v)) {
        merged[k] = { ...existing, ...v };
      } else {
        merged[k] = v;
      }
    }
  }
  return Object.keys(merged).length > 0 ? merged : null;
}

function mergeBucketWithFlat(
  rawBucket: Record<string, unknown> | null,
  flatFilters: Record<string, unknown>,
): Record<string, unknown> {
  if (!rawBucket) return flatFilters;
  const out: Record<string, unknown> = { ...rawBucket };
  for (const [k, v] of Object.entries(flatFilters)) {
    const existing = out[k];
    if (isPlainFilterRecord(existing) && isPlainFilterRecord(v)) {
      out[k] = { ...existing, ...v };
    } else {
      out[k] = v;
    }
  }
  return out;
}

function formatRangeFilterSummary(label: string, value: unknown): string | null {
  if (!isPlainFilterRecord(value)) return null;
  const hasMin = typeof value.min === "number" && Number.isFinite(value.min);
  const hasMax = typeof value.max === "number" && Number.isFinite(value.max);
  if (hasMin && hasMax) return `${label} ${value.min}-${value.max}`;
  if (hasMin) return `${label} ${value.min}+`;
  if (hasMax) return `${label} <= ${value.max}`;
  return null;
}

export function buildTrade2SearchUrl(params: Trade2SearchParams, defaultLeague?: string): Trade2LinkResult {
  const league = resolveTradeLeague(params.league, defaultLeague);
  const statGroups: Array<Record<string, unknown>> = [];
  const summary: string[] = [];
  const allResolved: ResolvedTrade2Stat[] = [];
  const allUnresolved: string[] = [];
  const warnings: string[] = [];

  const canonicalBase = canonicalizeTrade2BaseType(params.base_type);
  const effectiveBaseType = canonicalBase.baseType;
  if (canonicalBase.warning) {
    warnings.push(canonicalBase.warning);
  }

  const resolvedCategory = resolveTrade2Category(params.category);
  const effectiveUniqueName =
    params.unique_name ?? (params.timeless_seeds ? resolveTimelessLeader(params.timeless_seeds.jewel, params.timeless_seeds.leader).uniqueName : undefined);
  const effectiveCategory =
    resolvedCategory ?? (params.timeless_seeds ? "jewel" : undefined);
  const effectiveRarity =
    params.rarity ?? (params.timeless_seeds ? "unique" : undefined);
  const statCtx: StatResolveContext = {
    category: effectiveCategory ?? params.category,
    base_type: effectiveBaseType,
  };

  for (const field of [params.base_type, params.unique_name]) {
    if (!field) continue;
    const removedOmen = findRemovedRitualOmen(field);
    if (removedOmen) {
      warnings.push(`${removedOmen} is no longer obtainable in PoE2 1.0.0 (removed Ritual Omen).`);
    }
  }

  const clampStatGroupFilters = (norm: NormalizedStatListResult) => {
    if (!resolvedCategory) return;
    const clampArray = (arr: Array<Record<string, unknown>>) => {
      for (let i = 0; i < arr.length; i++) {
        const f = arr[i]!;
        const id = typeof f.id === "string" ? f.id : "";
        const val = f.value && typeof f.value === "object" ? (f.value as Record<string, unknown>) : undefined;
        if (!id || !val || typeof val.min !== "number") continue;
        const cap = getTrade2SkillLevelCap(resolvedCategory, id);
        if (cap !== undefined && val.min > cap) {
          const origMin = val.min;
          val.min = cap;
          const matchedResolved = norm.resolved.find(
            (r) => (r.id === id || r.ids?.includes(id)) && r.min === origMin,
          );
          if (matchedResolved) matchedResolved.min = cap;
          const statText = matchedResolved?.text ?? id;
          warnings.push(
            `Clamped ${statText} minimum from ${origMin} to ${cap} (${resolvedCategory} caps at +${cap} in PoE2 1.0.0).`,
          );
        }
      }
    };
    clampArray(norm.filters);
    for (const twinGroup of norm.twinGroups) clampArray(twinGroup);
  };

  // Always place the weight / weight2 group at query.stats[0] so statgroup.0 is invariant.
  const weightedStats = normalizeStatList(params.weighted_stats, statCtx, true);
  clampStatGroupFilters(weightedStats);
  allResolved.push(...weightedStats.resolved);
  allUnresolved.push(...weightedStats.unresolved);
  const hasWeightGroup = weightedStats.filters.length > 0;
  if (hasWeightGroup) {
    statGroups.push({
      type: params.weight_mode === "weight2" ? "weight2" : "weight",
      ...(params.min_weighted_sum != null ? { value: { min: params.min_weighted_sum } } : {}),
      filters: weightedStats.filters,
    });
    summary.push(`${weightedStats.filters.length} weighted stat(s)`);
  }

  const andStats = normalizeStatList(params.stats, statCtx, false, true);
  clampStatGroupFilters(andStats);
  allResolved.push(...andStats.resolved);
  allUnresolved.push(...andStats.unresolved);
  const extraAndFilters: Array<Record<string, unknown>> = [];
  if (params.open_prefixes != null && Number.isFinite(params.open_prefixes)) {
    extraAndFilters.push({
      id: "pseudo.pseudo_number_of_empty_prefix_mods",
      value: { min: params.open_prefixes },
    });
    summary.push(`${params.open_prefixes}+ open prefix`);
  }
  if (params.open_suffixes != null && Number.isFinite(params.open_suffixes)) {
    extraAndFilters.push({
      id: "pseudo.pseudo_number_of_empty_suffix_mods",
      value: { min: params.open_suffixes },
    });
    summary.push(`${params.open_suffixes}+ open suffix`);
  }
  if (params.open_affixes != null && Number.isFinite(params.open_affixes)) {
    extraAndFilters.push({
      id: "pseudo.pseudo_number_of_empty_affix_mods",
      value: { min: params.open_affixes },
    });
    summary.push(`${params.open_affixes}+ open affix`);
  }
  const hasMinModifiers = params.min_modifiers != null && Number.isFinite(params.min_modifiers);
  const hasMaxModifiers = params.max_modifiers != null && Number.isFinite(params.max_modifiers);
  if (hasMinModifiers || hasMaxModifiers) {
    extraAndFilters.push({
      id: "pseudo.pseudo_number_of_affix_mods",
      value: {
        ...(hasMinModifiers ? { min: params.min_modifiers } : {}),
        ...(hasMaxModifiers ? { max: params.max_modifiers } : {}),
      },
    });
    summary.push(
      hasMinModifiers && hasMaxModifiers
        ? `${params.min_modifiers}-${params.max_modifiers} mods`
        : hasMinModifiers
          ? `${params.min_modifiers}+ mods`
          : `<= ${params.max_modifiers} mods`,
    );
  }
  if (params.min_charm_slots != null && Number.isFinite(params.min_charm_slots)) {
    if (isBeltScope(statCtx)) {
      extraAndFilters.push({
        id: "implicit.stat_1416292992",
        value: { min: params.min_charm_slots },
      });
      summary.push(`${params.min_charm_slots}+ Charm Slots`);
    }
  }
  const combinedAndFilters = [...andStats.filters, ...extraAndFilters];
  if (combinedAndFilters.length) {
    statGroups.push({ type: "and", filters: combinedAndFilters });
  }
  for (const twinFilters of andStats.twinGroups) {
    statGroups.push({ type: "count", value: { min: 1 }, filters: deduplicateCountFracturedOverlaps(twinFilters) });
  }
  const andStatCount = andStats.filters.length + andStats.twinGroups.length;
  if (andStatCount > 0) summary.push(`${andStatCount} stat(s)`);

  const anyStats = normalizeStatList(params.any_stats, statCtx);
  clampStatGroupFilters(anyStats);
  allResolved.push(...anyStats.resolved);
  allUnresolved.push(...anyStats.unresolved);
  if (anyStats.filters.length) {
    statGroups.push({
      type: "count",
      value: { min: params.min_any_match ?? 1 },
      filters: deduplicateCountFracturedOverlaps(anyStats.filters),
    });
    summary.push(`any ${params.min_any_match ?? 1}/${anyStats.filters.length} stat(s)`);
  }
  if (params.min_charm_slots != null && Number.isFinite(params.min_charm_slots) && !isBeltScope(statCtx)) {
    statGroups.push({
      type: "count",
      value: { min: 1 },
      filters: [
        { id: "implicit.stat_1416292992", value: { min: params.min_charm_slots } },
        { id: "explicit.stat_2582079000", value: { min: params.min_charm_slots } },
        { id: "explicit.stat_554899692", value: { min: params.min_charm_slots } },
      ],
    });
    summary.push(`${params.min_charm_slots}+ Charm Slots`);
  }

  if (params.timeless_seeds) {
    const spec = resolveTimelessLeader(params.timeless_seeds.jewel, params.timeless_seeds.leader);
    const chunkSize = normalizeTimelessChunkSize(params.timeless_seeds.chunk_size);
    const sortedSeeds = normalizeTimelessSeeds(params.timeless_seeds.seeds);
    const activeSeeds = sortedSeeds.slice(0, chunkSize);
    if (sortedSeeds.length > chunkSize) {
      warnings.push(
        `timeless_seeds contained ${sortedSeeds.length} unique seed(s); emitted the first ${chunkSize} to stay within Trade2's per-query stat-filter cap. Use buildTimelessSeedTradeUrls() for all chunks.`,
      );
    }
    const seedFilters = activeSeeds.map((seed) => ({
      id: spec.statId,
      value: { min: seed, max: seed },
    }));
    statGroups.push({
      type: "count",
      value: { min: 1 },
      filters: seedFilters,
    });
    for (const seed of activeSeeds) {
      allResolved.push({
        input: `${spec.statId}=${seed}`,
        id: spec.statId,
        text: OPTION_STAT_TEXT_BY_ID.get(spec.statId) ?? spec.statId,
        matchType: "id",
        min: seed,
        max: seed,
      });
    }
    summary.push(
      `${spec.leader} seed (${activeSeeds.length}${sortedSeeds.length > activeSeeds.length ? `/${sortedSeeds.length}` : ""})`,
    );
  }

  const excludeStats = normalizeStatList(params.exclude_stats, statCtx);
  allResolved.push(...excludeStats.resolved);
  allUnresolved.push(...excludeStats.unresolved);
  const notFilters: Array<Record<string, unknown>> = [...excludeStats.filters];
  if (params.exclude_locked_sockets) {
    for (const lockedId of ["rune.stat_1963398329", "rune.stat_718638445"]) {
      if (!notFilters.some((f) => f.id === lockedId)) {
        notFilters.push({ id: lockedId });
      }
    }
    summary.push("exclude locked/special rune sockets");
  }
  if (notFilters.length) {
    statGroups.push({ type: "not", filters: notFilters });
    if (excludeStats.filters.length) summary.push(`exclude ${excludeStats.filters.length} stat(s)`);
  }
  if (params.exclude_base_types?.length) {
    summary.push(`exclude base types: ${params.exclude_base_types.join(", ")}`);
  }

  if (statGroups.length === 0) {
    statGroups.push({ type: "and", filters: [] });
  }

  const statCandidates: Record<string, Trade2StatCandidate[]> = {};
  for (const bad of allUnresolved) {
    const cands = getTrade2StatCandidates(bad, 3);
    if (cands.length > 0) statCandidates[bad] = cands;
    const provisionalNote = describeProvisional100Trade2Stat(bad);
    if (provisionalNote) {
      warnings.push(
        `Provisional PoE2 1.0.0 stat "${bad}" was omitted: ${provisionalNote} Pass a raw Trade2 stat ID (e.g. "explicit.stat_...") once GGG publishes the updated /api/trade2/data/stats dictionary.`,
      );
    } else {
      warnings.push(
        `Unresolved stat filter "${bad}" was omitted because it did not match a verified PoE2 Trade2 stat ID. Pass a raw trade2 stat ID (e.g. "explicit.stat_...") or verify the exact in-game mod wording.`,
      );
    }
  }

  for (const r of allResolved) {
    if (r.id === "explicit.stat_518292764" && inferLocalScope(statCtx).has("weapon")) {
      warnings.push(
        `PoE2 1.0.0 Martial Weapons roll local #% increased Critical Hit Chance (57-66% at T1, explicit.stat_2375316951) instead of legacy +#% to Critical Hit Chance (+4.41-5% at T1, explicit.stat_518292764).`,
      );
    }
  }

  const query: Record<string, unknown> = {
    status: { option: params.status ?? "securable" },
    stats: statGroups,
  };
  const filters: Record<string, unknown> = {};

  if (effectiveUniqueName) {
    query.name = effectiveUniqueName;
    summary.push(effectiveUniqueName);
  }
  if (effectiveBaseType) {
    query.type = effectiveBaseType;
    summary.push(effectiveBaseType);
  }

  const typeFilters: Record<string, unknown> = {};
  if (effectiveCategory) {
    typeFilters.category = { option: effectiveCategory };
    summary.push(effectiveCategory);
  }
  if (effectiveRarity) {
    typeFilters.rarity = { option: effectiveRarity };
    summary.push(effectiveRarity);
  }
  if (params.min_ilvl != null || params.max_ilvl != null) {
    typeFilters.ilvl = {
      ...(params.min_ilvl != null ? { min: params.min_ilvl } : {}),
      ...(params.max_ilvl != null ? { max: params.max_ilvl } : {}),
    };
    summary.push(
      params.min_ilvl != null && params.max_ilvl != null
        ? `ilvl ${params.min_ilvl}-${params.max_ilvl}`
        : params.min_ilvl != null
          ? `ilvl ${params.min_ilvl}+`
          : `ilvl <= ${params.max_ilvl}`,
    );
  }
  if (params.min_quality != null) {
    typeFilters.quality = { min: params.min_quality };
    summary.push(`${params.min_quality}%+ qual`);
  }
  const mergedTypeFilters = mergeBucketWithFlat(readExtraBucketFilters(params, "type_filters"), typeFilters);
  if (Object.keys(mergedTypeFilters).length) filters.type_filters = { filters: mergedTypeFilters };

  const equipmentFilters: Record<string, unknown> = {};
  if (params.min_dps != null) {
    equipmentFilters.dps = { min: params.min_dps };
    summary.push(`${params.min_dps}+ DPS`);
  }
  if (params.min_pdps != null) {
    equipmentFilters.pdps = { min: params.min_pdps };
    summary.push(`${params.min_pdps}+ pDPS`);
  }
  if (params.min_edps != null) {
    equipmentFilters.edps = { min: params.min_edps };
    summary.push(`${params.min_edps}+ eDPS`);
  }
  if (params.min_armour != null) {
    equipmentFilters.ar = { min: params.min_armour };
    summary.push(`${params.min_armour}+ Armour`);
  }
  if (params.min_evasion != null) {
    equipmentFilters.ev = { min: params.min_evasion };
    summary.push(`${params.min_evasion}+ Evasion`);
  }
  if (params.min_es != null) {
    equipmentFilters.es = { min: params.min_es };
    summary.push(`${params.min_es}+ ES`);
  }
  for (const [key, field, label] of [
    ["max_armour", "ar", "Armour"],
    ["max_evasion", "ev", "Evasion"],
    ["max_es", "es", "ES"],
  ] as const) {
    const max = params[key];
    if (max == null) continue;
    equipmentFilters[field] = { ...(equipmentFilters[field] as object | undefined), max };
    summary.push(`${label} <= ${max}`);
  }
  if (params.min_spirit != null) {
    equipmentFilters.spirit = { min: params.min_spirit };
    summary.push(`${params.min_spirit}+ Spirit`);
  }
  if (params.min_block != null) {
    equipmentFilters.block = { min: params.min_block };
    summary.push(`${params.min_block}%+ Block`);
  }
  if (params.min_ward != null) {
    equipmentFilters.ward = { min: params.min_ward };
    summary.push(`${params.min_ward}+ Ward`);
  }
  if (params.min_rune_sockets != null) {
    equipmentFilters.rune_sockets = { min: params.min_rune_sockets };
    summary.push(`${params.min_rune_sockets}+ rune sockets`);
  }
  if (params.min_total_augment_sockets != null) {
    equipmentFilters.total_augment_sockets = { min: params.min_total_augment_sockets };
    summary.push(`${params.min_total_augment_sockets}+ augment sockets`);
  }
  const rawEquipmentFilters = readExtraBucketFilters(params, "equipment_filters");
  if (rawEquipmentFilters) {
    for (const [key, val] of Object.entries(rawEquipmentFilters)) {
      if (key in equipmentFilters) continue;
      const line = formatRangeFilterSummary(EQUIPMENT_FILTER_LABELS[key] ?? key, val);
      if (line) summary.push(line);
    }
  }
  const mergedEquipmentFilters = mergeBucketWithFlat(rawEquipmentFilters, equipmentFilters);
  if (Object.keys(mergedEquipmentFilters).length) filters.equipment_filters = { filters: mergedEquipmentFilters };

  const miscFilters: Record<string, unknown> = {};
  const minGemSockets =
    params.min_gem_sockets != null && Number.isFinite(params.min_gem_sockets)
      ? params.min_gem_sockets
      : params.min_sockets != null && Number.isFinite(params.min_sockets)
        ? params.min_sockets
        : undefined;
  const maxGemSockets =
    params.max_gem_sockets != null && Number.isFinite(params.max_gem_sockets)
      ? params.max_gem_sockets
      : undefined;
  if (minGemSockets !== undefined || maxGemSockets !== undefined) {
    miscFilters.gem_sockets = {
      ...(minGemSockets !== undefined ? { min: minGemSockets } : {}),
      ...(maxGemSockets !== undefined ? { max: maxGemSockets } : {}),
    };
    summary.push(
      minGemSockets !== undefined && maxGemSockets !== undefined
        ? `${minGemSockets}-${maxGemSockets} gem sockets`
        : minGemSockets !== undefined
          ? `${minGemSockets}+ sockets`
          : `<= ${maxGemSockets} gem sockets`,
    );
  }
  const miscRangeSpecs = [
    { minKey: "min_unidentified_tier", maxKey: "max_unidentified_tier", field: "unidentified_tier", label: "Unidentified Tier" },
    { minKey: "min_gem_level", maxKey: "max_gem_level", field: "gem_level", label: "Gem Level" },
    { minKey: "min_area_level", maxKey: "max_area_level", field: "area_level", label: "Area Level" },
    { minKey: "min_stack_size", maxKey: "max_stack_size", field: "stack_size", label: "Stack Size" },
  ] as const;
  for (const { minKey, maxKey, field, label } of miscRangeSpecs) {
    const rawMin = params[minKey];
    const rawMax = params[maxKey];
    const hasMin = rawMin != null && Number.isFinite(rawMin);
    const hasMax = rawMax != null && Number.isFinite(rawMax);
    if (!hasMin && !hasMax) continue;
    miscFilters[field] = {
      ...(hasMin ? { min: rawMin } : {}),
      ...(hasMax ? { max: rawMax } : {}),
    };
    summary.push(
      hasMin && hasMax
        ? `${label} ${rawMin}-${rawMax}`
        : hasMin
          ? `${label} ${rawMin}+`
          : `${label} <= ${rawMax}`,
    );
  }
  if (params.min_sanctum_gold != null && Number.isFinite(params.min_sanctum_gold)) {
    miscFilters.sanctum_gold = { min: params.min_sanctum_gold };
    summary.push(`Sanctum Gold ${params.min_sanctum_gold}+`);
  }
  if (params.identified !== undefined) {
    miscFilters.identified = { option: params.identified ? "true" : "false" };
    summary.push(params.identified ? "Identified" : "Unidentified");
  }
  if (params.crafted !== undefined) {
    miscFilters.crafted = { option: params.crafted ? "true" : "false" };
    summary.push(params.crafted ? "Crafted" : "Uncrafted");
  }
  if (params.mutated !== undefined) {
    miscFilters.mutated = { option: params.mutated ? "true" : "false" };
    summary.push(params.mutated ? "Mutated" : "Non-mutated");
  }
  const corruptedOpt =
    params.corrupted !== undefined ? params.corrupted : params.uncorrupted !== undefined ? !params.uncorrupted : undefined;
  if (corruptedOpt !== undefined) {
    miscFilters.corrupted = { option: corruptedOpt ? "true" : "false" };
    summary.push(corruptedOpt ? "Corrupted" : "Uncorrupted");
  }
  if (params.twice_corrupted !== undefined) {
    miscFilters.twice_corrupted = { option: params.twice_corrupted ? "true" : "false" };
    summary.push(params.twice_corrupted ? "Twice Corrupted" : "Not Twice Corrupted");
  }
  if (params.fractured !== undefined) {
    miscFilters.fractured_item = { option: params.fractured ? "true" : "false" };
    summary.push(params.fractured ? "Fractured" : "Non-fractured");
  }
  const mirroredOpt =
    params.mirrored !== undefined ? params.mirrored : params.non_mirrored !== undefined ? !params.non_mirrored : undefined;
  if (mirroredOpt !== undefined) {
    miscFilters.mirrored = { option: mirroredOpt ? "true" : "false" };
    summary.push(mirroredOpt ? "Mirrored" : "Non-mirrored");
  }
  if (params.desecrated !== undefined) {
    miscFilters.desecrated = { option: params.desecrated ? "true" : "false" };
    summary.push(params.desecrated ? "Desecrated" : "Non-desecrated");
  }
  if (params.sanctified !== undefined) {
    miscFilters.sanctified = { option: params.sanctified ? "true" : "false" };
    summary.push(params.sanctified ? "Sanctified" : "Non-sanctified");
  }
  if (params.unrevealed !== undefined) {
    miscFilters.veiled = { option: params.unrevealed ? "true" : "false" };
    summary.push(params.unrevealed ? "Unrevealed" : "Revealed");
  }
  const mergedMiscFilters = mergeBucketWithFlat(readExtraBucketFilters(params, "misc_filters"), miscFilters);
  if (Object.keys(mergedMiscFilters).length) filters.misc_filters = { filters: mergedMiscFilters };

  const reqFilters: Record<string, unknown> = {};
  if (params.max_level_req != null && Number.isFinite(params.max_level_req)) {
    reqFilters.lvl = { max: params.max_level_req };
    summary.push(`req lvl <= ${params.max_level_req}`);
  }
  if (params.max_req_str != null && Number.isFinite(params.max_req_str)) {
    reqFilters.str = { max: params.max_req_str };
    summary.push(`req str <= ${params.max_req_str}`);
  }
  const rawReqFilters = readExtraBucketFilters(params, "req_filters");
  if (rawReqFilters) {
    for (const [key, val] of Object.entries(rawReqFilters)) {
      if (key in reqFilters) continue;
      const line = formatRangeFilterSummary(REQ_FILTER_LABELS[key] ?? `req ${key}`, val);
      if (line) summary.push(line);
    }
  }
  const mergedReqFilters = mergeBucketWithFlat(rawReqFilters, reqFilters);
  if (Object.keys(mergedReqFilters).length) filters.req_filters = { filters: mergedReqFilters };

  const mapFilters: Record<string, unknown> = {};
  const mapFilterSpecs = [
    { minKey: "min_waystone_tier", maxKey: "max_waystone_tier", field: "map_tier", label: "Waystone Tier", suffix: "" },
    { minKey: "min_monster_rarity", maxKey: "max_monster_rarity", field: "map_rare_monsters", label: "Monster Rarity", suffix: "%" },
    { minKey: "min_monster_effectiveness", maxKey: "max_monster_effectiveness", field: "map_magic_monsters", label: "Monster Effectiveness", suffix: "%" },
    { minKey: "min_pack_size", maxKey: "max_pack_size", field: "map_packsize", label: "Waystone Packsize", suffix: "%" },
    { minKey: "min_waystone_iir", maxKey: "max_waystone_iir", field: "map_iir", label: "Waystone IIR", suffix: "%" },
    { minKey: "min_revives", maxKey: "max_revives", field: "map_revives", label: "Waystone Revives", suffix: "" },
    { minKey: "min_waystone_drop", maxKey: "max_waystone_drop", field: "map_bonus", label: "Waystone Drop", suffix: "%" },
  ] as const;
  for (const { minKey, maxKey, field, label, suffix } of mapFilterSpecs) {
    const rawMin = params[minKey];
    const rawMax = params[maxKey];
    const hasMin = rawMin != null && Number.isFinite(rawMin);
    const hasMax = rawMax != null && Number.isFinite(rawMax);
    if (!hasMin && !hasMax) continue;
    mapFilters[field] = {
      ...(hasMin ? { min: rawMin } : {}),
      ...(hasMax ? { max: rawMax } : {}),
    };
    summary.push(
      hasMin && hasMax
        ? `${label} ${rawMin}-${rawMax}${suffix}`
        : hasMin
          ? `${label} ${rawMin}${suffix}+`
          : `${label} <= ${rawMax}${suffix}`,
    );
  }
  const mergedMapFilters = mergeBucketWithFlat(readExtraBucketFilters(params, "map_filters"), mapFilters);
  if (Object.keys(mergedMapFilters).length) filters.map_filters = { filters: mergedMapFilters };

  const rawTradeFilters = readExtraBucketFilters(params, "trade_filters");
  const tradeFilters: Record<string, unknown> = {};
  if (params.indexed === "any") {
    // Explicitly omit indexed window filter
  } else if (typeof params.indexed === "string" && params.indexed.trim()) {
    tradeFilters.indexed = { option: params.indexed.trim() };
    summary.push(`indexed: ${params.indexed.trim()}`);
  } else if (!rawTradeFilters || !("indexed" in rawTradeFilters)) {
    tradeFilters.indexed = { option: "2weeks" };
  }
  if (params.collapse !== undefined) {
    tradeFilters.collapse = { option: params.collapse ? "true" : "false" };
  }
  if (params.sale_type !== undefined) {
    tradeFilters.sale_type = { option: params.sale_type };
  }
  if (params.seller_account?.trim()) {
    tradeFilters.account = { input: params.seller_account.trim() };
    summary.push(`seller ${params.seller_account.trim()}`);
  }
  const price = parseMaxPrice(params.max_price);
  if (price) {
    tradeFilters.price = { max: price.max, option: price.option };
    summary.push(`<= ${price.max} ${price.option === "divine" ? "div" : price.option === "exalted" ? "ex" : price.option}`);
  } else if (
    (typeof params.max_price === "string" && params.max_price.trim().length > 0) ||
    (params.max_price && typeof params.max_price === "object")
  ) {
    warnings.push(
      `Could not parse max_price (${typeof params.max_price === "string" ? JSON.stringify(params.max_price) : JSON.stringify(params.max_price)}); include a currency unit such as "5 div" or "50 ex".`,
    );
  }
  const mergedTradeFilters = mergeBucketWithFlat(rawTradeFilters, tradeFilters);
  if (Object.keys(mergedTradeFilters).length) {
    filters.trade_filters = { filters: mergedTradeFilters };
  }

  if (isPlainFilterRecord(params.filters)) {
    for (const [bucketKey, rawBucket] of Object.entries(params.filters)) {
      if ((TRADE2_FILTER_BUCKETS as readonly string[]).includes(bucketKey)) continue;
      if (!bucketKey.endsWith("_filters")) continue;
      const extracted = extractBucketFilters(rawBucket);
      if (extracted) filters[bucketKey] = { filters: extracted };
    }
  }

  const sortResolved = resolveTrade2Sort(params.sort, hasWeightGroup ? 0 : -1);
  if (sortResolved.warning) {
    warnings.push(sortResolved.warning);
  }

  query.filters = filters;
  const payload = { query, sort: sortResolved.sortObj };
  const encoded = encodeURIComponent(JSON.stringify(payload));
  const qUrl = `https://www.pathofexile.com/trade2/search/poe2/${encodeURIComponent(league)}?q=${encoded}`;
  let url = qUrl;
  let liveUrl: string | undefined;

  if (params.live) {
    if (!hasWeightGroup) {
      const gzipped = gzipSync(Buffer.from(JSON.stringify(query), "utf8")).toString("base64url");
      liveUrl = `https://www.pathofexile.com/trade2/search/poe2/${encodeURIComponent(league)}/${gzipped}/live`;
      if (params.sort && sortResolved.option !== "price_asc") {
        warnings.push(
          `Offline /live path URLs encode query filters without custom sort ("${sortResolved.option}"); kept ?q=... on url to preserve sort and emitted live_url for live monitoring.`,
        );
      } else {
        url = liveUrl;
      }
    } else {
      warnings.push(
        `Weighted-sum queries with statgroup.0 sorting require ?q=... in offline URL mode (gzip /live path URLs omit sort); use poe2_trade_search to obtain a server queryId for /live.`,
      );
    }
  }

  const title = effectiveUniqueName || effectiveBaseType || effectiveCategory || "PoE2 Trade Search";
  const uniqueWarnings = [...new Set(warnings)];
  return {
    url,
    ...(liveUrl ? { live_url: liveUrl } : {}),
    league,
    title,
    filters: summary,
    query: payload,
    ...(allResolved.length > 0 ? { resolved_stats: allResolved } : {}),
    ...(allUnresolved.length > 0 ? { unresolved_stats: allUnresolved } : {}),
    ...(Object.keys(statCandidates).length > 0 ? { stat_candidates: statCandidates } : {}),
    ...(uniqueWarnings.length > 0 ? { warnings: uniqueWarnings } : {}),
  };
}

export type TimelessJewelKind = "heroic_tragedy" | "undying_hate";

export interface TimelessJewelLeaderSpec {
  jewel: TimelessJewelKind;
  uniqueName: string;
  leader: string;
  statId: string;
}

export const TIMELESS_JEWEL_LEADERS: Readonly<
  Record<TimelessJewelKind, Readonly<Record<string, TimelessJewelLeaderSpec>>>
> = {
  heroic_tragedy: {
    vorana: {
      jewel: "heroic_tragedy",
      uniqueName: "Heroic Tragedy",
      leader: "Vorana",
      statId: "explicit.stat_3418580811|21",
    },
    medved: {
      jewel: "heroic_tragedy",
      uniqueName: "Heroic Tragedy",
      leader: "Medved",
      statId: "explicit.stat_3418580811|22",
    },
    olroth: {
      jewel: "heroic_tragedy",
      uniqueName: "Heroic Tragedy",
      leader: "Olroth",
      statId: "explicit.stat_3418580811|23",
    },
  },
  undying_hate: {
    amanamu: {
      jewel: "undying_hate",
      uniqueName: "Undying Hate",
      leader: "Amanamu",
      statId: "explicit.stat_3418580811|24",
    },
    kulemak: {
      jewel: "undying_hate",
      uniqueName: "Undying Hate",
      leader: "Kulemak",
      statId: "explicit.stat_3418580811|25",
    },
    kurgal: {
      jewel: "undying_hate",
      uniqueName: "Undying Hate",
      leader: "Kurgal",
      statId: "explicit.stat_3418580811|26",
    },
    tecrod: {
      jewel: "undying_hate",
      uniqueName: "Undying Hate",
      leader: "Tecrod",
      statId: "explicit.stat_3418580811|27",
    },
    ulaman: {
      jewel: "undying_hate",
      uniqueName: "Undying Hate",
      leader: "Ulaman",
      statId: "explicit.stat_3418580811|28",
    },
  },
};

export const DEFAULT_TIMELESS_SEED_CHUNK_SIZE = 30;

export interface TimelessSeedBatchParams {
  jewel: TimelessJewelKind;
  leader: string;
  seeds: number[];
  league?: string;
  max_price_div?: number;
  chunk_size?: number;
}

export interface TimelessSeedUrlChunk {
  chunk: number;
  seed_range: [number, number];
  seed_count: number;
  seeds: number[];
  url: string;
}

export interface TimelessSeedTradeUrlsResult {
  urls: TimelessSeedUrlChunk[];
  leader_stat_id: string;
  total_seeds: number;
  chunk_size: number;
}

function resolveTimelessLeader(jewel: TimelessJewelKind, leader: string): TimelessJewelLeaderSpec {
  const leaders = TIMELESS_JEWEL_LEADERS[jewel];
  if (!leaders) {
    throw new Error(`Unknown timeless jewel "${String(jewel)}"; expected "heroic_tragedy" or "undying_hate".`);
  }
  const key = leader.trim().toLowerCase();
  const spec = leaders[key];
  if (!spec) {
    const valid = Object.values(leaders)
      .map((l) => l.leader)
      .join(", ");
    throw new Error(`Unknown leader "${leader}" for ${jewel}; valid leaders: ${valid}.`);
  }
  return spec;
}

function normalizeTimelessChunkSize(chunkSize?: number): number {
  if (chunkSize === undefined) return DEFAULT_TIMELESS_SEED_CHUNK_SIZE;
  if (!Number.isInteger(chunkSize) || chunkSize < 1) {
    throw new RangeError(`chunk_size must be a positive integer (got ${String(chunkSize)}).`);
  }
  return chunkSize;
}

function normalizeTimelessSeeds(seeds: number[]): number[] {
  if (!Array.isArray(seeds) || seeds.length === 0) {
    throw new Error("seeds must be a non-empty array of positive integer seed numbers.");
  }
  const unique = new Set<number>();
  for (const s of seeds) {
    if (typeof s !== "number" || !Number.isInteger(s) || s < 1) {
      throw new RangeError(`Invalid timeless jewel seed "${String(s)}"; expected a positive integer.`);
    }
    unique.add(s);
  }
  return [...unique].sort((a, b) => a - b);
}

/**
 * Splits an arbitrary list of Heroic Tragedy or Undying Hate seeds into valid Trade2-sized
 * `count` (`min: 1`) chunks, emitting exact `min === max === seed` filters on the verified
 * `explicit.stat_3418580811|<option>` leader stat ID.
 */
export function buildTimelessSeedTradeUrls(
  params: TimelessSeedBatchParams,
  defaultLeague?: string,
): TimelessSeedTradeUrlsResult {
  const spec = resolveTimelessLeader(params.jewel, params.leader);
  const chunkSize = normalizeTimelessChunkSize(params.chunk_size);
  const sortedSeeds = normalizeTimelessSeeds(params.seeds);

  const urls: TimelessSeedUrlChunk[] = [];
  for (let i = 0; i < sortedSeeds.length; i += chunkSize) {
    const chunkSeeds = sortedSeeds.slice(i, i + chunkSize);
    const built = buildTrade2SearchUrl(
      {
        league: params.league,
        unique_name: spec.uniqueName,
        category: "jewel",
        rarity: "unique",
        ...(params.max_price_div != null && Number.isFinite(params.max_price_div)
          ? { max_price: { amount: params.max_price_div, currency: "divine" } }
          : {}),
        any_stats: chunkSeeds.map((seed) => ({
          id: spec.statId,
          min: seed,
          max: seed,
        })),
        min_any_match: 1,
      },
      defaultLeague,
    );
    urls.push({
      chunk: urls.length + 1,
      seed_range: [chunkSeeds[0]!, chunkSeeds[chunkSeeds.length - 1]!],
      seed_count: chunkSeeds.length,
      seeds: chunkSeeds,
      url: built.url,
    });
  }

  return {
    urls,
    leader_stat_id: spec.statId,
    total_seeds: sortedSeeds.length,
    chunk_size: chunkSize,
  };
}

export function buildTrade2ExchangeUrl(
  params: {
    league?: string;
    want: string[];
    have: string[];
    min_stock?: number;
  },
  defaultLeague?: string,
): Trade2LinkResult {
  const league = resolveTradeLeague(params.league, defaultLeague);
  const want = params.want.map(normalizeCurrency);
  const have = params.have.map(normalizeCurrency);
  const warnings: string[] = [];
  for (const slug of [...want, ...have]) {
    const removedOmen = REMOVED_RITUAL_OMENS[slug];
    if (removedOmen) {
      warnings.push(`${removedOmen} is no longer obtainable in PoE2 1.0.0 (removed Ritual Omen).`);
    }
  }
  const payload = {
    exchange: {
      status: { option: "online" },
      want,
      have,
      ...(params.min_stock != null ? { minimum: params.min_stock } : {}),
    },
  };
  const url = `https://www.pathofexile.com/trade2/exchange/poe2/${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify(payload))}`;
  return {
    url,
    league,
    title: `Bulk Exchange: ${want.join(", ")}`,
    filters: [
      `Want: ${want.join(", ")}`,
      `Have: ${have.join(", ")}`,
      ...(params.min_stock != null ? [`Min stock: ${params.min_stock}`] : []),
    ],
    query: payload,
    ...(warnings.length > 0 ? { warnings: [...new Set(warnings)] } : {}),
  };
}
