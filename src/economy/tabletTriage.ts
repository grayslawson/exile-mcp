import { parsePoe2Item } from "../crafting/parser.js";
import { compilePoe2Regex } from "../regex/compiler.js";
import type { TabletType } from "../types.js";
import { inferTabletType, isTabletItem, priceTablet } from "./endgamePricing.js";

export type CoreTabletType = Exclude<TabletType, "unique">;
export type TabletTriageBucket = "JACKPOT" | "SLAM" | "DUMP";

export interface TabletChaseMod {
  readonly key: string;
  readonly label: string;
  readonly pattern: RegExp;
  /** Minimum numeric roll required for single-mod SLAM eligibility. */
  readonly minSlamRoll?: number;
  /** Whether hitting this single mod alone with open slots justifies slamming. */
  readonly slamEligible?: boolean;
  /** Search term fed to `compilePoe2Regex({ domain: "tablet", any_match })`. */
  readonly regexTerm: string;
}

export interface TabletSynergyCombo {
  readonly label: string;
  readonly keys: readonly string[];
  readonly anyOfKeys?: readonly string[];
  readonly multiplier: number;
}

export interface TabletRollProfile {
  readonly tabletType: CoreTabletType;
  readonly displayName: string;
  readonly chaseMods: readonly TabletChaseMod[];
  readonly synergyCombos: readonly TabletSynergyCombo[];
  readonly rollUntilRegex: string;
  readonly slamAdvice: string;
}

export interface TabletTriageOptions {
  league?: string;
}

export interface TabletTriageResult {
  bucket: TabletTriageBucket;
  bucketAction: "Price Individually" | "Slam Open Slot" | "Bulk Dump Tab";
  tabletType: TabletType | null;
  name: string;
  usesRemaining: number | null;
  openSlots: number;
  chaseHits: string[];
  synergyLabel: string | null;
  reason: string;
  nextClick: string;
  tradeSearchUrl: string | null;
  heuristicFloorNote: string;
}

const MAX_TABLET_EXPLICITS = 4;
const MIN_USES_FOR_JACKPOT = 5;
const MIN_USES_FOR_SLAM = 8;

const BUCKET_ACTION: Record<TabletTriageBucket, TabletTriageResult["bucketAction"]> = {
  JACKPOT: "Price Individually",
  SLAM: "Slam Open Slot",
  DUMP: "Bulk Dump Tab",
};

function buildRollUntilRegex(
  terms: readonly string[],
  extraRawTokens: readonly string[] = [],
): string {
  const compiled = compilePoe2Regex({
    domain: "tablet",
    any_match: [...terms],
    max_chars: 50,
  });
  if (extraRawTokens.length === 0) return compiled.regex;
  const base =
    compiled.regex.startsWith('"') && compiled.regex.endsWith('"')
      ? compiled.regex.slice(1, -1)
      : compiled.regex;
  const joined = [base, ...extraRawTokens].filter(Boolean).join("|");
  return `"${joined}"`;
}

const TABLET_ROLL_PROFILE_LIST: readonly TabletRollProfile[] = [
  {
    tabletType: "ritual",
    displayName: "Ritual Tablet",
    chaseMods: [
      {
        key: "ritual_omen_chance",
        label: "Omen Chance (35-70%)",
        pattern: /Ritual Favours in Map have (\d+)% increased chance to be Omens/i,
        slamEligible: true,
        regexTerm: "chance to be Omens",
      },
      {
        key: "ritual_additional_reroll",
        label: "Additional Reroll",
        pattern: /Ritual Altars in Map allow rerolling Favours (?:an additional time|(\d+) additional times?)/i,
        slamEligible: true,
        regexTerm: "llow",
      },
      {
        key: "ritual_free_reroll",
        label: "Free Reroll (3-6%)",
        pattern: /Favours Rerolled at Ritual Altars in Map have (\d+)% chance to cost no Tribute/i,
        slamEligible: true,
        regexTerm: "cost no Tribute",
      },
      {
        key: "ritual_reroll_cost",
        label: "Reduced Reroll Cost (20-30%)",
        pattern: /Rerolling Favours at Ritual Altars in Map costs (\d+)% reduced Tribute/i,
        slamEligible: false,
        regexTerm: "costs (30-20)% reduced Tribute",
      },
    ],
    synergyCombos: [
      {
        label: "Omen + Additional Reroll + Free Reroll",
        keys: ["ritual_omen_chance", "ritual_additional_reroll", "ritual_free_reroll"],
        multiplier: 2.2,
      },
      {
        label: "Omen + Free/Additional Reroll",
        keys: ["ritual_omen_chance"],
        anyOfKeys: ["ritual_additional_reroll", "ritual_free_reroll"],
        multiplier: 1.85,
      },
      {
        label: "Additional Reroll + Free Reroll",
        keys: ["ritual_additional_reroll", "ritual_free_reroll"],
        multiplier: 1.6,
      },
    ],
    rollUntilRegex: buildRollUntilRegex(["chance to be Omens", "cost no Tribute"], ["llow"]),
    slamAdvice:
      "Slam with an Exalted Orb on 8+ uses if it hits Omen Chance, Additional Reroll, or Free Reroll with open slots (regal magic tablets first).",
  },
  {
    tabletType: "abyss",
    displayName: "Abyss Tablet",
    chaseMods: [
      {
        key: "abyss_four_additional",
        label: "Four Additional Abysses (20-40%)",
        pattern: /Map has (\d+)% chance to contain four additional Abysses/i,
        slamEligible: true,
        regexTerm: "four additional Abysses",
      },
      {
        key: "abyss_depths_chance",
        label: "Abyssal Depths Chance (10-20%)",
        pattern: /Abysses in Map have (\d+)% increased chance to lead to an Abyssal Depths/i,
        minSlamRoll: 18,
        slamEligible: true,
        regexTerm: "Abyssal Depths",
      },
      {
        key: "abyss_additional",
        label: "Additional Abyss",
        pattern: /Map contains (?:an|(\d+)) additional Abyss(?:es)?\b/i,
        slamEligible: true,
        regexTerm: "additional Abyss",
      },
      {
        key: "abyss_desecrated_currency",
        label: "Desecrated Currency (20-30%)",
        pattern: /(\d+)% increased chance for Desecrated Currency from Abysses in Map/i,
        slamEligible: false,
        regexTerm: "Desecrated Currency",
      },
      {
        key: "abyss_twice_rewards",
        label: "Twice as Likely Rewards",
        pattern: /Abyss Pits in Map are twice as likely to have Rewards/i,
        slamEligible: false,
        regexTerm: "twice as likely",
      },
    ],
    synergyCombos: [
      {
        label: "Depths + Extra Abyss + Payoff",
        keys: ["abyss_depths_chance"],
        anyOfKeys: ["abyss_four_additional", "abyss_additional"],
        multiplier: 1.85,
      },
      {
        label: "Depths/Extra Abyss + Rewards",
        keys: [],
        anyOfKeys: ["abyss_desecrated_currency", "abyss_twice_rewards"],
        multiplier: 1.55,
      },
    ],
    rollUntilRegex: buildRollUntilRegex([
      "four additional Abysses",
      "Abyssal Depths",
      "additional Abyss",
      "Desecrated Currency",
    ]),
    slamAdvice:
      "Slam with an Exalted Orb on 8+ uses when it hits Abyssal Depths 18%+, Four Additional Abysses, or +1 Abyss with open slots.",
  },
  {
    tabletType: "breach",
    displayName: "Breach Tablet",
    chaseMods: [
      {
        key: "breach_pack_size",
        label: "Breach Pack Size (5-15%)",
        pattern: /Breaches in Map have (\d+)% increased Pack Size/i,
        minSlamRoll: 10,
        slamEligible: true,
        regexTerm: "Breaches in Map have",
      },
      {
        key: "breach_boss_chance",
        label: "Vruun Boss Chance (20-50%)",
        pattern: /Unstable Breaches in Map have (\d+)% increased chance to contain Vruun/i,
        slamEligible: true,
        regexTerm: "Vruun",
      },
      {
        key: "breach_additional_rare",
        label: "Additional Rare on Stabilise",
        pattern: /Unstable Breaches in Map spawn (?:an|(\d+)) additional Rare Monsters? when Stabilised/i,
        slamEligible: true,
        regexTerm: "when Stabilised",
      },
      {
        key: "breach_rare_effectiveness",
        label: "Rare Breach Effectiveness (5-20%)",
        pattern: /(\d+)% increased Effectiveness of Rare Breach Monsters in Map/i,
        slamEligible: false,
        regexTerm: "Rare Breach Monsters",
      },
    ],
    synergyCombos: [
      {
        label: "Pack Size + Boss/Rare",
        keys: ["breach_pack_size"],
        anyOfKeys: ["breach_boss_chance", "breach_additional_rare", "breach_rare_effectiveness"],
        multiplier: 1.6,
      },
    ],
    rollUntilRegex: buildRollUntilRegex([
      "Breaches in Map have",
      "Vruun",
      "when Stabilised",
      "Rare Breach Monsters",
    ]),
    slamAdvice:
      "Slam with an Exalted Orb on 8+ uses when it rolls Breach Pack Size 10%+, Vruun boss chance, or extra Rare on stabilise.",
  },
  {
    tabletType: "overseer",
    displayName: "Overseer Tablet",
    chaseMods: [
      {
        key: "overseer_boss_quantity",
        label: "Boss Item Quantity (13-20%)",
        pattern: /(\d+)% increased Quantity of Items dropped by Map Bosses/i,
        slamEligible: true,
        regexTerm: "Quantity of Items dropped by Map Bosses",
      },
      {
        key: "overseer_boss_rarity",
        label: "Boss Item Rarity (35-60%)",
        pattern: /(\d+)% increased Rarity of Items dropped by Map Bosses/i,
        slamEligible: true,
        regexTerm: "Rarity of Items dropped by Map Bosses",
      },
      {
        key: "univ_azmeri_spirit",
        label: "Additional Azmeri Spirit",
        pattern: /Map contains (?:an|(\d+)) additional Azmeri Spirits?/i,
        slamEligible: false,
        regexTerm: "Azmeri Spirit",
      },
    ],
    synergyCombos: [
      {
        label: "Boss Quant/Rarity + Azmeri Spirit",
        keys: ["overseer_boss_quantity", "overseer_boss_rarity", "univ_azmeri_spirit"],
        multiplier: 1.9,
      },
      {
        label: "Boss Quant + Boss Rarity",
        keys: ["overseer_boss_quantity", "overseer_boss_rarity"],
        multiplier: 1.75,
      },
    ],
    rollUntilRegex: buildRollUntilRegex(
      [
        "Quantity of Items dropped by Map Bosses",
        "Rarity of Items dropped by Map Bosses",
      ],
      ["l azm"],
    ),
    slamAdvice:
      "Slam with an Exalted Orb on 8+ uses if it has Boss Quantity or Boss Rarity with open slots (chasing double boss loot).",
  },
  {
    tabletType: "expedition",
    displayName: "Expedition Tablet",
    chaseMods: [
      {
        key: "expedition_duplicate_runic",
        label: "Duplicate Runic (30-40%)",
        pattern: /Expeditions have \+?(\d+)% (?:Surpassing )?chance to Duplicate Runic Monsters/i,
        slamEligible: true,
        regexTerm: "Duplicate Runic Monsters",
      },
      {
        key: "expedition_verisium_remnant",
        label: "Additional Verisium Remnant (30-40%)",
        pattern: /Expeditions have \+?(\d+)% (?:Surpassing )?chance to contain an additional Verisium Remnant/i,
        slamEligible: true,
        regexTerm: "additional Verisium Remnant",
      },
      {
        key: "expedition_runic_mod",
        label: "Extra Runic Modifier (25-35%)",
        pattern: /Verisium Remnants have \+?(\d+)% chance to add an additional Runic Modifier/i,
        slamEligible: false,
        regexTerm: "additional Runic Modifier",
      },
      {
        key: "expedition_logbook_qty",
        label: "Logbook Quantity (15-25%)",
        pattern: /(\d+)% increased Quantity of Expedition Logbooks dropped by Runic Monsters/i,
        slamEligible: false,
        regexTerm: "Expedition Logbooks",
      },
    ],
    synergyCombos: [
      {
        label: "Duplicate Runic + Verisium/Logbook",
        keys: ["expedition_duplicate_runic"],
        anyOfKeys: ["expedition_verisium_remnant", "expedition_logbook_qty"],
        multiplier: 1.75,
      },
      {
        label: "Verisium Remnant + Runic Modifier",
        keys: ["expedition_verisium_remnant", "expedition_runic_mod"],
        multiplier: 1.5,
      },
    ],
    rollUntilRegex: buildRollUntilRegex([
      "Duplicate Runic Monsters",
      "additional Verisium Remnant",
      "additional Runic Modifier",
      "Expedition Logbooks",
    ]),
    slamAdvice:
      "Slam with an Exalted Orb on 8+ uses if it hits Duplicate Runic or Additional Verisium Remnant with open slots.",
  },
  {
    tabletType: "delirium",
    displayName: "Delirium Tablet",
    chaseMods: [
      {
        key: "delirium_mirror_shards",
        label: "Mirror Shards (12-26%)",
        pattern: /Delirium Fog in Map spawns (\d+)% increased Mirror Shards/i,
        slamEligible: true,
        regexTerm: "Mirror Shards",
      },
      {
        key: "delirium_fracturing_mirrors",
        label: "Fracturing Mirrors (15-30%)",
        pattern: /Delirium Fog in Map spawns (\d+)% increased Fracturing Mirrors/i,
        slamEligible: true,
        regexTerm: "Fracturing Mirrors",
      },
      {
        key: "delirium_rare_pause",
        label: "Rare Kill Pauses Timer (3-5s)",
        pattern: /Slaying Rare Monsters in Map pauses the Delirium Mirror Timer for (\d+) seconds?/i,
        slamEligible: true,
        regexTerm: "pauses the Delirium",
      },
      {
        key: "delirium_pack_size",
        label: "Delirium Pack Size (15-30%)",
        pattern: /Delirium Monsters in Map have (\d+)% increased Pack Size/i,
        slamEligible: false,
        regexTerm: "Delirium Monsters in Map have",
      },
    ],
    synergyCombos: [
      {
        label: "Mirror Shards + Fracturing/Pause/Pack Size",
        keys: ["delirium_mirror_shards"],
        anyOfKeys: ["delirium_fracturing_mirrors", "delirium_rare_pause", "delirium_pack_size"],
        multiplier: 1.65,
      },
    ],
    rollUntilRegex: buildRollUntilRegex([
      "Mirror Shards",
      "Fracturing Mirrors",
      "pauses the Delirium",
      "Delirium Monsters in Map have",
    ]),
    slamAdvice:
      "Slam with an Exalted Orb on 8+ uses when it hits Mirror Shards, Fracturing Mirrors, or Rare Timer Pause with open slots.",
  },
  {
    tabletType: "irradiated",
    displayName: "Irradiated Tablet",
    chaseMods: [
      {
        key: "univ_rogue_exile",
        label: "Additional Rogue Exile",
        pattern: /Map is inhabited by (\d+) additional Rogue Exiles?/i,
        slamEligible: true,
        regexTerm: "additional Rogue Exile",
      },
      {
        key: "univ_additional_modifier",
        label: "Additional Map Modifier",
        pattern: /Map has (?:an|(\d+)) additional random Modifier/i,
        slamEligible: true,
        regexTerm: "additional random Modifier",
      },
      {
        key: "univ_unique_rare_mod",
        label: "Unique Extra Rare Mod",
        pattern: /Unique Monsters have (\d+) additional Rare Modifiers?/i,
        slamEligible: false,
        regexTerm: "additional Rare Modifier",
      },
      {
        key: "univ_rarity",
        label: "Item Rarity (8-12%)",
        pattern: /(\d+)% increased Rarity of Items found in Map/i,
        slamEligible: false,
        regexTerm: "Rarity of Items found in Map",
      },
    ],
    synergyCombos: [
      {
        label: "Rogue Exile + Extra Modifier",
        keys: ["univ_rogue_exile", "univ_additional_modifier"],
        multiplier: 1.55,
      },
    ],
    rollUntilRegex: buildRollUntilRegex([
      "additional Rogue Exile",
      "additional random Modifier",
      "additional Rare Modifier",
    ]),
    slamAdvice:
      "Slam with an Exalted Orb on 8+ uses when it hits +1 Rogue Exile or +1 Random Modifier with open slots.",
  },
  {
    tabletType: "temple",
    displayName: "Temple Tablet",
    chaseMods: [
      {
        key: "temple_additional_crystal",
        label: "Additional Vaal Crystal (5-10%)",
        pattern: /(\d+)% chance to gain an additional Crystal from Vaal Beacons in Map/i,
        slamEligible: true,
        regexTerm: "additional Crystal from Vaal Beacons",
      },
      {
        key: "temple_unique_monster",
        label: "Vaal Beacon Unique (10-25%)",
        pattern: /(\d+)% chance to add a Vaal Beacon Unique Monster to the Map/i,
        slamEligible: true,
        regexTerm: "Vaal Beacon Unique Monster",
      },
      {
        key: "temple_pack_size",
        label: "Vaal Beacon Pack Size (10-30%)",
        pattern: /(\d+)% increased Pack Size for Monsters around Vaal Beacons in Map/i,
        slamEligible: false,
        regexTerm: "Pack Size for Monsters around Vaal Beacons",
      },
    ],
    synergyCombos: [
      {
        label: "Vaal Crystal + Pack Size/Unique",
        keys: ["temple_additional_crystal"],
        anyOfKeys: ["temple_pack_size", "temple_unique_monster"],
        multiplier: 1.65,
      },
    ],
    rollUntilRegex: buildRollUntilRegex([
      "additional Crystal from Vaal Beacons",
      "Vaal Beacon Unique Monster",
      "Pack Size for Monsters around Vaal Beacons",
    ]),
    slamAdvice:
      "Slam with an Exalted Orb on 8+ uses when it hits Additional Vaal Crystal or Vaal Beacon Unique with open slots.",
  },
];

export const TABLET_ROLL_PROFILES: Readonly<Record<CoreTabletType, TabletRollProfile>> = Object.freeze(
  TABLET_ROLL_PROFILE_LIST.reduce(
    (acc, profile) => {
      acc[profile.tabletType] = profile;
      return acc;
    },
    {} as Record<CoreTabletType, TabletRollProfile>,
  ),
);

export function getTabletRollProfile(tabletType: TabletType | string | null | undefined): TabletRollProfile | null {
  if (!tabletType) return null;
  const key = tabletType.trim().toLowerCase() as CoreTabletType;
  return TABLET_ROLL_PROFILES[key] ?? null;
}

export function listTabletRollProfiles(): readonly TabletRollProfile[] {
  return TABLET_ROLL_PROFILE_LIST;
}

function cleanModLine(line: string): string {
  return line.replace(/(?<=\d)\([+-]?\d+(?:\.\d+)?(?:-[+-]?\d+(?:\.\d+)?)?\)/g, "").trim();
}

function matchProfileMods(
  lines: readonly string[],
  profile: TabletRollProfile,
): { matchedKeys: Set<string>; chaseHits: string[]; slamEligibleHits: string[] } {
  const matchedKeys = new Set<string>();
  const chaseHits: string[] = [];
  const slamEligibleHits: string[] = [];

  for (const rawLine of lines) {
    const cleaned = cleanModLine(rawLine);
    for (const mod of profile.chaseMods) {
      const m = cleaned.match(mod.pattern);
      if (!m) continue;
      if (!matchedKeys.has(mod.key)) {
        matchedKeys.add(mod.key);
        chaseHits.push(mod.label);
      }
      if (mod.slamEligible) {
        if (mod.minSlamRoll != null && m[1] != null) {
          const rolled = Number(m[1]);
          if (Number.isFinite(rolled) && rolled >= mod.minSlamRoll) {
            slamEligibleHits.push(mod.label);
          }
        } else {
          slamEligibleHits.push(mod.label);
        }
      }
      break;
    }
  }

  return { matchedKeys, chaseHits, slamEligibleHits };
}

function matchSynergyLabel(
  matchedKeys: ReadonlySet<string>,
  profile: TabletRollProfile,
): string | null {
  for (const combo of profile.synergyCombos) {
    const hasAll = combo.keys.every((k) => matchedKeys.has(k));
    const hasAny = combo.anyOfKeys ? combo.anyOfKeys.some((k) => matchedKeys.has(k)) : true;
    // Skip empty-required combos unless we also have a primary chase key on Abyss
    if (combo.keys.length === 0) {
      const hasAbyssPrimary =
        matchedKeys.has("abyss_depths_chance") ||
        matchedKeys.has("abyss_four_additional") ||
        matchedKeys.has("abyss_additional");
      if (hasAbyssPrimary && hasAny) return combo.label;
      continue;
    }
    if (hasAll && hasAny) return combo.label;
  }
  return null;
}

function formatEstimateRange(minDiv: number, maxDiv: number, minEx: number, maxEx: number): string {
  if (minDiv >= 1) {
    return `~${minDiv}–${maxDiv} div`;
  }
  if (maxEx <= 0) {
    return "0 ex";
  }
  return `~${minEx}–${maxEx} ex (${minDiv}–${maxDiv} div)`;
}

export function triagePrecursorTablet(
  rawText: string,
  opts?: TabletTriageOptions,
): TabletTriageResult {
  const item = parsePoe2Item(rawText);
  const tabletType = inferTabletType(item);
  const displayName = item.name || item.baseType || "Unknown item";

  if (!isTabletItem(item) || !tabletType) {
    return {
      bucket: "DUMP",
      bucketAction: BUCKET_ACTION.DUMP,
      tabletType: null,
      name: displayName,
      usesRemaining: null,
      openSlots: 0,
      chaseHits: [],
      synergyLabel: null,
      reason: "Not recognized as a PoE 2 Precursor Tablet.",
      nextClick: "Drop in a dump or sorting tab — paste a Precursor Tablet tooltip to triage.",
      tradeSearchUrl: null,
      heuristicFloorNote: "Zero-comp tablet triage skipped because no tablet base type was detected.",
    };
  }

  const estimate = priceTablet({ item, league: opts?.league });
  const usesRemaining = item.tabletMeta?.usesRemaining ?? null;
  const uniqueLines = [
    ...new Set([...item.explicits, ...item.desecrated, ...(item.fracturedMods ?? [])]),
  ];
  const openSlots =
    item.corrupted || item.rarity === "unique"
      ? 0
      : Math.max(0, MAX_TABLET_EXPLICITS - uniqueLines.length);
  const rangeText = formatEstimateRange(
    estimate.estimatedMinDiv,
    estimate.estimatedMaxDiv,
    estimate.estimatedMinEx,
    estimate.estimatedMaxEx,
  );
  const heuristicFloorNote = `Heuristic zero-comp floor: ${rangeText} (${estimate.tierBand.replace(/_/g, " ")}). Cross-check live Trade2 comps before listing high-value tablets.`;

  // 1. Heavily spent tablets always go to the bulk dump tab.
  if (usesRemaining !== null && usesRemaining < MIN_USES_FOR_JACKPOT) {
    return {
      bucket: "DUMP",
      bucketAction: BUCKET_ACTION.DUMP,
      tabletType,
      name: displayName,
      usesRemaining,
      openSlots,
      chaseHits: [],
      synergyLabel: null,
      reason:
        usesRemaining === 0
          ? "Exhausted tablet (0 uses remaining)."
          : `Heavily spent (${usesRemaining} uses remaining, below 5-use floor).`,
      nextClick: "Move to Bulk Dump Tab (or run it yourself — not worth slamming or pricing individually).",
      tradeSearchUrl: estimate.tradeSearchUrl,
      heuristicFloorNote,
    };
  }

  // 2. Unique tablets are triaged purely by estimated value tier.
  if (tabletType === "unique") {
    const isHighValue =
      estimate.estimatedMinDiv >= 1 ||
      estimate.tierBand === "gg_premium" ||
      estimate.tierBand === "great";
    const bucket: TabletTriageBucket = isHighValue ? "JACKPOT" : "DUMP";
    return {
      bucket,
      bucketAction: BUCKET_ACTION[bucket],
      tabletType,
      name: displayName,
      usesRemaining,
      openSlots: 0,
      chaseHits: [],
      synergyLabel: null,
      reason: isHighValue
        ? `High-value Unique Tablet (${rangeText}).`
        : `Low-tier Unique Tablet (${rangeText}).`,
      nextClick: isHighValue
        ? "Open Trade2 comps and price individually."
        : "Move to Bulk Dump Tab or self-use.",
      tradeSearchUrl: estimate.tradeSearchUrl,
      heuristicFloorNote,
    };
  }

  const profile = TABLET_ROLL_PROFILES[tabletType];
  const { matchedKeys, chaseHits, slamEligibleHits } = matchProfileMods(uniqueLines, profile);
  const synergyLabel = matchSynergyLabel(matchedKeys, profile);

  const highEndgameValue =
    estimate.estimatedMinDiv >= 1 ||
    estimate.tierBand === "gg_premium" ||
    estimate.tierBand === "great";
  const highSynergy = estimate.metaDemandMultiplier >= 1.5;

  // 3. JACKPOT: 2+ chase mods, high synergy (>= 1.5x), or high endgame value with healthy uses.
  if (chaseHits.length >= 2 || highSynergy || highEndgameValue) {
    const whyParts: string[] = [];
    if (chaseHits.length >= 2) whyParts.push(`${chaseHits.length} chase mods`);
    if (synergyLabel) whyParts.push(`synergy: ${synergyLabel}`);
    if (highSynergy) whyParts.push(`${estimate.metaDemandMultiplier}x mult`);
    if (highEndgameValue) whyParts.push(rangeText);
    const reason = `${profile.displayName} jackpot (${whyParts.join(" · ")}).`;
    return {
      bucket: "JACKPOT",
      bucketAction: BUCKET_ACTION.JACKPOT,
      tabletType,
      name: displayName,
      usesRemaining,
      openSlots,
      chaseHits,
      synergyLabel,
      reason,
      nextClick:
        "Open Trade2 comps, filter by tablet type + top 2 chase mods, and price individually.",
      tradeSearchUrl: estimate.tradeSearchUrl,
      heuristicFloorNote,
    };
  }

  // 4. SLAM: 1+ top chase mod, uncorrupted, open slots (< 4 mods), healthy uses (>= 8).
  const healthyUsesForSlam = usesRemaining === null || usesRemaining >= MIN_USES_FOR_SLAM;
  if (!item.corrupted && openSlots > 0 && healthyUsesForSlam && slamEligibleHits.length >= 1) {
    const upgradePrefix =
      item.rarity === "magic"
        ? "Regal it to rare first, then slam"
        : "Slam";
    return {
      bucket: "SLAM",
      bucketAction: BUCKET_ACTION.SLAM,
      tabletType,
      name: displayName,
      usesRemaining,
      openSlots,
      chaseHits,
      synergyLabel,
      reason: `Single top chase mod (${slamEligibleHits[0]}) with ${openSlots} open slot${openSlots === 1 ? "" : "s"}${usesRemaining !== null ? ` and ${usesRemaining} uses` : ""}.`,
      nextClick: `${upgradePrefix} open slot${openSlots === 1 ? "" : "s"} with an Exalted Orb, then re-triage for a multi-div hit.`,
      tradeSearchUrl: estimate.tradeSearchUrl,
      heuristicFloorNote,
    };
  }

  // 5. DUMP: filler mods, low rolls, corrupted single-mod, or < 8 uses without jackpot synergy.
  const dumpReasons: string[] = [];
  if (chaseHits.length === 0) {
    dumpReasons.push("filler mods only");
  } else if (slamEligibleHits.length === 0) {
    dumpReasons.push(`chase roll below slam threshold (${chaseHits[0]})`);
  } else if (item.corrupted) {
    dumpReasons.push("corrupted (no open slam slots)");
  } else if (openSlots === 0) {
    dumpReasons.push("all 4 mod slots full");
  } else if (!healthyUsesForSlam && usesRemaining !== null) {
    dumpReasons.push(`only ${usesRemaining} uses remaining (need 8+ to slam)`);
  }

  return {
    bucket: "DUMP",
    bucketAction: BUCKET_ACTION.DUMP,
    tabletType,
    name: displayName,
    usesRemaining,
    openSlots,
    chaseHits,
    synergyLabel,
    reason: `${profile.displayName}: ${dumpReasons.join(", ") || "low expected value"}.`,
    nextClick: "Toss in your Bulk Dump Tab and keep rolling fresh tablets.",
    tradeSearchUrl: estimate.tradeSearchUrl,
    heuristicFloorNote,
  };
}
