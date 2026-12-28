import { loadBasesPack10 } from "../data/gamedata.js";
import type { ParsedPobBuild } from "../pob/parser.js";
import {
  auditLootFilter,
  evaluateItemAgainstFilter,
  parseLootFilter,
  RENAMED_BASETYPES_1_0,
  REMOVED_BASETYPES_1_0,
  type AuditLootFilterResult,
  type FilterStrictness as AuditStrictness,
} from "./audit.js";

export type FilterStrictness =
  | "regular"
  | "semi_strict"
  | "strict"
  | "very_strict"
  | "uber_strict";

export type FilterTheme =
  | "obsidian_gold"
  | "arcane_violet"
  | "crimson_iron"
  | "clean_minimal"
  | "colorblind_safe";

export type StyleTier =
  | "chase"
  | "high"
  | "mid"
  | "omen"
  | "base"
  | "build_base"
  | "exceptional"
  | "unique"
  | "gem"
  | "waystone"
  | "pinnacle"
  | "minimal";

export interface TierStyleSpec {
  fontSize: number;
  textColor: string;
  borderColor: string;
  backgroundColor: string;
  alertSound?: string;
  minimapIcon?: string;
  playEffect?: string;
}

export type FilterThemePalette = Record<StyleTier, TierStyleSpec>;

export const FILTER_THEMES: Readonly<Record<FilterTheme, FilterThemePalette>> = {
  obsidian_gold: {
    chase: {
      fontSize: 45,
      textColor: "18 18 24 255",
      borderColor: "255 215 0 255",
      backgroundColor: "255 245 214 255",
      alertSound: "PlayAlertSound 6 300",
      minimapIcon: "0 Yellow Star",
      playEffect: "Yellow",
    },
    high: {
      fontSize: 42,
      textColor: "255 215 100 255",
      borderColor: "255 190 60 255",
      backgroundColor: "22 20 28 245",
      alertSound: "PlayAlertSound 2 250",
      minimapIcon: "0 Orange Diamond",
      playEffect: "Orange",
    },
    mid: {
      fontSize: 38,
      textColor: "245 222 160 255",
      borderColor: "180 140 60 230",
      backgroundColor: "18 18 24 235",
      minimapIcon: "2 Yellow Circle",
    },
    omen: {
      fontSize: 43,
      textColor: "255 230 140 255",
      borderColor: "255 180 40 255",
      backgroundColor: "42 26 14 245",
      alertSound: "PlayAlertSound 4 275",
      minimapIcon: "0 Orange Star",
      playEffect: "Orange",
    },
    base: {
      fontSize: 40,
      textColor: "255 232 180 255",
      borderColor: "235 185 75 255",
      backgroundColor: "26 24 30 240",
      minimapIcon: "1 Yellow Diamond",
      playEffect: "Yellow Temp",
    },
    build_base: {
      fontSize: 42,
      textColor: "255 245 200 255",
      borderColor: "255 210 70 255",
      backgroundColor: "38 30 16 245",
      alertSound: "PlayAlertSound 2 220",
      minimapIcon: "0 Yellow Hexagon",
      playEffect: "Yellow",
    },
    exceptional: {
      fontSize: 42,
      textColor: "255 238 175 255",
      borderColor: "255 165 40 255",
      backgroundColor: "34 24 18 245",
      alertSound: "PlayAlertSound 3 220",
      minimapIcon: "1 Orange Hexagon",
      playEffect: "Orange",
    },
    unique: {
      fontSize: 42,
      textColor: "255 165 80 255",
      borderColor: "215 120 45 255",
      backgroundColor: "30 20 14 245",
      alertSound: "PlayAlertSound 3 250",
      minimapIcon: "0 Brown Star",
      playEffect: "Brown",
    },
    gem: {
      fontSize: 43,
      textColor: "130 240 230 255",
      borderColor: "60 210 200 255",
      backgroundColor: "16 28 32 245",
      alertSound: "PlayAlertSound 5 260",
      minimapIcon: "0 Cyan Star",
      playEffect: "Cyan",
    },
    waystone: {
      fontSize: 41,
      textColor: "255 245 220 255",
      borderColor: "225 190 95 255",
      backgroundColor: "28 26 32 240",
      alertSound: "PlayAlertSound 4 220",
      minimapIcon: "1 White Square",
      playEffect: "White Temp",
    },
    pinnacle: {
      fontSize: 45,
      textColor: "255 240 210 255",
      borderColor: "255 205 60 255",
      backgroundColor: "72 18 24 250",
      alertSound: "PlayAlertSound 6 300",
      minimapIcon: "0 Red Star",
      playEffect: "Red",
    },
    minimal: {
      fontSize: 34,
      textColor: "220 200 155 235",
      borderColor: "120 98 52 190",
      backgroundColor: "16 16 20 205",
    },
  },
  arcane_violet: {
    chase: {
      fontSize: 45,
      textColor: "24 12 44 255",
      borderColor: "196 110 255 255",
      backgroundColor: "242 232 255 255",
      alertSound: "PlayAlertSound 6 300",
      minimapIcon: "0 Purple Star",
      playEffect: "Purple",
    },
    high: {
      fontSize: 42,
      textColor: "220 175 255 255",
      borderColor: "175 95 255 255",
      backgroundColor: "20 14 38 245",
      alertSound: "PlayAlertSound 2 250",
      minimapIcon: "0 Purple Diamond",
      playEffect: "Purple",
    },
    mid: {
      fontSize: 38,
      textColor: "190 220 255 255",
      borderColor: "120 90 210 230",
      backgroundColor: "18 14 34 235",
      minimapIcon: "2 Purple Circle",
    },
    omen: {
      fontSize: 43,
      textColor: "255 190 245 255",
      borderColor: "230 95 255 255",
      backgroundColor: "38 14 48 245",
      alertSound: "PlayAlertSound 4 275",
      minimapIcon: "0 Pink Star",
      playEffect: "Pink",
    },
    base: {
      fontSize: 40,
      textColor: "195 235 255 255",
      borderColor: "130 165 255 255",
      backgroundColor: "18 18 40 240",
      minimapIcon: "1 Cyan Diamond",
      playEffect: "Cyan Temp",
    },
    build_base: {
      fontSize: 42,
      textColor: "235 245 255 255",
      borderColor: "110 235 255 255",
      backgroundColor: "22 20 52 245",
      alertSound: "PlayAlertSound 2 220",
      minimapIcon: "0 Cyan Hexagon",
      playEffect: "Cyan",
    },
    exceptional: {
      fontSize: 42,
      textColor: "235 205 255 255",
      borderColor: "185 115 255 255",
      backgroundColor: "32 16 48 245",
      alertSound: "PlayAlertSound 3 220",
      minimapIcon: "1 Purple Hexagon",
      playEffect: "Purple",
    },
    unique: {
      fontSize: 42,
      textColor: "255 180 120 255",
      borderColor: "215 115 65 255",
      backgroundColor: "30 16 28 245",
      alertSound: "PlayAlertSound 3 250",
      minimapIcon: "0 Brown Star",
      playEffect: "Brown",
    },
    gem: {
      fontSize: 43,
      textColor: "120 245 255 255",
      borderColor: "75 215 255 255",
      backgroundColor: "14 26 42 245",
      alertSound: "PlayAlertSound 5 260",
      minimapIcon: "0 Cyan Star",
      playEffect: "Cyan",
    },
    waystone: {
      fontSize: 41,
      textColor: "235 225 255 255",
      borderColor: "165 135 245 255",
      backgroundColor: "22 18 42 240",
      alertSound: "PlayAlertSound 4 220",
      minimapIcon: "1 White Square",
      playEffect: "White Temp",
    },
    pinnacle: {
      fontSize: 45,
      textColor: "255 235 255 255",
      borderColor: "255 110 230 255",
      backgroundColor: "64 14 68 250",
      alertSound: "PlayAlertSound 6 300",
      minimapIcon: "0 Pink Star",
      playEffect: "Pink",
    },
    minimal: {
      fontSize: 34,
      textColor: "185 170 220 235",
      borderColor: "105 80 165 190",
      backgroundColor: "16 14 28 205",
    },
  },
  crimson_iron: {
    chase: {
      fontSize: 45,
      textColor: "200 18 24 255",
      borderColor: "240 45 55 255",
      backgroundColor: "255 255 255 255",
      alertSound: "PlayAlertSound 6 300",
      minimapIcon: "0 Red Star",
      playEffect: "Red",
    },
    high: {
      fontSize: 42,
      textColor: "255 95 95 255",
      borderColor: "225 50 55 255",
      backgroundColor: "24 16 18 245",
      alertSound: "PlayAlertSound 2 250",
      minimapIcon: "0 Red Diamond",
      playEffect: "Red",
    },
    mid: {
      fontSize: 38,
      textColor: "225 230 238 255",
      borderColor: "155 162 175 230",
      backgroundColor: "22 18 20 235",
      minimapIcon: "2 White Circle",
    },
    omen: {
      fontSize: 43,
      textColor: "255 215 215 255",
      borderColor: "245 70 70 255",
      backgroundColor: "52 14 18 245",
      alertSound: "PlayAlertSound 4 275",
      minimapIcon: "0 Red Star",
      playEffect: "Red",
    },
    base: {
      fontSize: 40,
      textColor: "230 235 242 255",
      borderColor: "195 75 75 255",
      backgroundColor: "24 20 22 240",
      minimapIcon: "1 Red Diamond",
      playEffect: "Red Temp",
    },
    build_base: {
      fontSize: 42,
      textColor: "255 240 240 255",
      borderColor: "255 90 80 255",
      backgroundColor: "44 16 18 245",
      alertSound: "PlayAlertSound 2 220",
      minimapIcon: "0 Red Hexagon",
      playEffect: "Red",
    },
    exceptional: {
      fontSize: 42,
      textColor: "255 220 190 255",
      borderColor: "235 120 55 255",
      backgroundColor: "36 18 16 245",
      alertSound: "PlayAlertSound 3 220",
      minimapIcon: "1 Orange Hexagon",
      playEffect: "Orange",
    },
    unique: {
      fontSize: 42,
      textColor: "255 165 95 255",
      borderColor: "205 110 45 255",
      backgroundColor: "28 18 16 245",
      alertSound: "PlayAlertSound 3 250",
      minimapIcon: "0 Brown Star",
      playEffect: "Brown",
    },
    gem: {
      fontSize: 43,
      textColor: "145 235 235 255",
      borderColor: "70 205 205 255",
      backgroundColor: "18 24 28 245",
      alertSound: "PlayAlertSound 5 260",
      minimapIcon: "0 Cyan Star",
      playEffect: "Cyan",
    },
    waystone: {
      fontSize: 41,
      textColor: "240 242 245 255",
      borderColor: "200 205 215 255",
      backgroundColor: "26 24 28 240",
      alertSound: "PlayAlertSound 4 220",
      minimapIcon: "1 White Square",
      playEffect: "White Temp",
    },
    pinnacle: {
      fontSize: 45,
      textColor: "255 245 245 255",
      borderColor: "255 50 50 255",
      backgroundColor: "90 12 16 250",
      alertSound: "PlayAlertSound 6 300",
      minimapIcon: "0 Red Star",
      playEffect: "Red",
    },
    minimal: {
      fontSize: 34,
      textColor: "195 200 210 235",
      borderColor: "110 115 125 190",
      backgroundColor: "18 18 20 205",
    },
  },
  clean_minimal: {
    chase: {
      fontSize: 45,
      textColor: "20 24 28 255",
      borderColor: "45 212 191 255",
      backgroundColor: "244 248 250 255",
      alertSound: "PlayAlertSound 6 300",
      minimapIcon: "0 Cyan Star",
      playEffect: "Cyan",
    },
    high: {
      fontSize: 42,
      textColor: "242 244 248 255",
      borderColor: "96 205 200 255",
      backgroundColor: "24 26 30 240",
      alertSound: "PlayAlertSound 2 240",
      minimapIcon: "0 Cyan Diamond",
      playEffect: "Cyan",
    },
    mid: {
      fontSize: 37,
      textColor: "220 226 234 255",
      borderColor: "120 135 150 220",
      backgroundColor: "22 24 28 225",
      minimapIcon: "2 White Circle",
    },
    omen: {
      fontSize: 42,
      textColor: "242 244 248 255",
      borderColor: "180 155 245 255",
      backgroundColor: "28 26 36 240",
      alertSound: "PlayAlertSound 4 250",
      minimapIcon: "0 Purple Star",
      playEffect: "Purple",
    },
    base: {
      fontSize: 39,
      textColor: "232 238 244 255",
      borderColor: "145 180 210 245",
      backgroundColor: "24 26 30 230",
      minimapIcon: "1 White Diamond",
    },
    build_base: {
      fontSize: 41,
      textColor: "250 252 255 255",
      borderColor: "96 225 210 255",
      backgroundColor: "22 36 38 240",
      alertSound: "PlayAlertSound 2 220",
      minimapIcon: "0 Cyan Hexagon",
      playEffect: "Cyan Temp",
    },
    exceptional: {
      fontSize: 41,
      textColor: "240 248 250 255",
      borderColor: "235 190 100 255",
      backgroundColor: "30 28 24 235",
      alertSound: "PlayAlertSound 3 220",
      minimapIcon: "1 Yellow Hexagon",
      playEffect: "Yellow Temp",
    },
    unique: {
      fontSize: 41,
      textColor: "240 165 100 255",
      borderColor: "195 125 65 255",
      backgroundColor: "28 24 22 235",
      alertSound: "PlayAlertSound 3 240",
      minimapIcon: "0 Brown Diamond",
      playEffect: "Brown",
    },
    gem: {
      fontSize: 42,
      textColor: "130 235 225 255",
      borderColor: "70 195 190 255",
      backgroundColor: "20 28 30 240",
      alertSound: "PlayAlertSound 5 240",
      minimapIcon: "0 Cyan Star",
      playEffect: "Cyan",
    },
    waystone: {
      fontSize: 40,
      textColor: "242 244 248 255",
      borderColor: "215 220 228 245",
      backgroundColor: "26 28 32 235",
      alertSound: "PlayAlertSound 4 200",
      minimapIcon: "1 White Square",
    },
    pinnacle: {
      fontSize: 44,
      textColor: "255 255 255 255",
      borderColor: "255 120 120 255",
      backgroundColor: "52 24 28 245",
      alertSound: "PlayAlertSound 6 300",
      minimapIcon: "0 Red Star",
      playEffect: "Red",
    },
    minimal: {
      fontSize: 33,
      textColor: "195 202 210 225",
      borderColor: "90 98 110 175",
      backgroundColor: "20 22 26 195",
    },
  },
  colorblind_safe: {
    // Okabe-Ito high-contrast palette (avoids red/green ambiguity; uses orange, sky blue, yellow, deep navy)
    chase: {
      fontSize: 45,
      textColor: "14 22 38 255",
      borderColor: "230 159 0 255",
      backgroundColor: "240 228 66 255",
      alertSound: "PlayAlertSound 6 300",
      minimapIcon: "0 Yellow Star",
      playEffect: "Yellow",
    },
    high: {
      fontSize: 42,
      textColor: "255 248 220 255",
      borderColor: "230 159 0 255",
      backgroundColor: "14 22 38 245",
      alertSound: "PlayAlertSound 2 250",
      minimapIcon: "0 Orange Diamond",
      playEffect: "Orange",
    },
    mid: {
      fontSize: 38,
      textColor: "180 225 255 255",
      borderColor: "86 180 233 235",
      backgroundColor: "14 22 38 235",
      minimapIcon: "2 Blue Circle",
    },
    omen: {
      fontSize: 43,
      textColor: "255 245 230 255",
      borderColor: "213 94 0 255",
      backgroundColor: "26 20 42 245",
      alertSound: "PlayAlertSound 4 275",
      minimapIcon: "0 Orange Star",
      playEffect: "Orange",
    },
    base: {
      fontSize: 40,
      textColor: "225 245 255 255",
      borderColor: "86 180 233 255",
      backgroundColor: "16 26 44 240",
      minimapIcon: "1 Blue Diamond",
      playEffect: "Blue Temp",
    },
    build_base: {
      fontSize: 42,
      textColor: "255 252 225 255",
      borderColor: "240 228 66 255",
      backgroundColor: "18 32 54 245",
      alertSound: "PlayAlertSound 2 220",
      minimapIcon: "0 Yellow Hexagon",
      playEffect: "Yellow",
    },
    exceptional: {
      fontSize: 42,
      textColor: "255 242 215 255",
      borderColor: "230 159 0 255",
      backgroundColor: "24 28 46 245",
      alertSound: "PlayAlertSound 3 220",
      minimapIcon: "1 Orange Hexagon",
      playEffect: "Orange",
    },
    unique: {
      fontSize: 42,
      textColor: "255 205 140 255",
      borderColor: "213 94 0 255",
      backgroundColor: "22 20 34 245",
      alertSound: "PlayAlertSound 3 250",
      minimapIcon: "0 Orange Triangle",
      playEffect: "Orange",
    },
    gem: {
      fontSize: 43,
      textColor: "180 245 255 255",
      borderColor: "0 158 180 255",
      backgroundColor: "12 28 42 245",
      alertSound: "PlayAlertSound 5 260",
      minimapIcon: "0 Cyan Star",
      playEffect: "Cyan",
    },
    waystone: {
      fontSize: 41,
      textColor: "245 250 255 255",
      borderColor: "240 244 250 255",
      backgroundColor: "18 26 42 240",
      alertSound: "PlayAlertSound 4 220",
      minimapIcon: "1 White Square",
      playEffect: "White Temp",
    },
    pinnacle: {
      fontSize: 45,
      textColor: "255 255 255 255",
      borderColor: "86 180 233 255",
      backgroundColor: "0 75 135 250",
      alertSound: "PlayAlertSound 6 300",
      minimapIcon: "0 Blue Star",
      playEffect: "Blue",
    },
    minimal: {
      fontSize: 34,
      textColor: "195 215 235 235",
      borderColor: "86 140 180 190",
      backgroundColor: "14 20 34 205",
    },
  },
};

export interface GenerateLootFilterOptions {
  strictness?: FilterStrictness;
  theme?: FilterTheme;
  build?: ParsedPobBuild;
  extraPriorityBases?: string[];
  livePricesEx?: Record<string, number>;
  showExceptional?: boolean;
  minWaystoneTier?: number;
  includeInflationGuard?: boolean;
  gfnSafe?: boolean;
  compact?: boolean;
  gfnSoundMode?: "optional" | "builtin";
  /** Emit Ruthless-only `Minimal` blocks instead of compact `Show` blocks. */
  ruthless?: boolean;
}

export interface GenerateLootFilterStats {
  blocks: number;
  priorityBases: string[];
  strictness: FilterStrictness;
  theme: FilterTheme;
  lines: number;
}


export const GFN_UPLOAD_URL = "https://www.pathofexile.com/account/view-profile";
export const GFN_INSTRUCTIONS =
  "Log into pathofexile.com -> My Account -> Item Filters -> Create New Item Filter -> Platform: PoE 2 -> paste the filter text -> Save -> in game open Options -> Game -> Item Filter and select it.";

export interface GfnSanitizeOptions {
  soundMode?: "optional" | "builtin";
  compact?: boolean;
}

export interface GfnSanitizeResult {
  filterText: string;
  rewrites: number;
  warnings: string[];
}

export interface GfnInfo {
  ready: boolean;
  uploadUrl: string;
  instructions: string;
  soundRewrites: number;
  warnings: string[];
}

const GFN_SOUND_KEYWORDS: Array<[RegExp, number]> = [
  [/mirror|divine|chase|ultimate|pinnacle/i, 6],
  [/exalt|chaos|high|unique/i, 2],
  [/omen|waystone|map/i, 4],
  [/gem|currency/i, 5],
  [/mid|alert/i, 3],
  [/low|minor/i, 1],
];

function gfnBuiltinSoundId(file: string): number {
  for (const [re, id] of GFN_SOUND_KEYWORDS) if (re.test(file)) return id;
  const m = /([1-6])(?=\D*$)/.exec(file);
  return m ? Number(m[1]) : 2;
}

export function sanitizeFilterForGfn(
  filterText: string,
  opts: GfnSanitizeOptions = {},
): GfnSanitizeResult {
  const soundMode = opts.soundMode ?? "optional";
  const compact = opts.compact ?? false;
  const warnings: string[] = [];
  let rewrites = 0;
  const lineRe = /^(\s*)CustomAlertSound(\s+Positional)?\s+("[^"]*"|\S+)(?:\s+(\d+))?\s*(#.*)?$/;
  const out: string[] = [];
  for (const raw of filterText.replace(/\r\n/g, "\n").split("\n")) {
    if (!/^\s*CustomAlertSound(?!Optional)\b/.test(raw)) {
      out.push(raw);
      continue;
    }
    const m = lineRe.exec(raw);
    if (!m) {
      warnings.push(`Could not convert CustomAlertSound line, commented out: ${raw.trim()}`);
      out.push(`${/^\s*/.exec(raw)![0]}# [gfn unconverted] ${raw.trim()}`);
      continue;
    }
    const [, indent, pos, file, vol] = m;
    rewrites++;
    if (soundMode === "optional") {
      out.push(`${indent}CustomAlertSoundOptional${pos ?? ""} ${file}${vol ? ` ${vol}` : ""}`);
    } else {
      const id = gfnBuiltinSoundId(file);
      const cmd = pos ? "PlayAlertSoundPositional" : "PlayAlertSound";
      out.push(`${indent}${cmd} ${id} ${vol ?? "200"}${compact ? "" : " # [gfn builtin sound]"}`);
    }
  }
  let lines = out;
  if (compact) {
    const header = lines.find((l) => l.trim().startsWith("#"));
    const kept: string[] = [];
    let blank = false;
    for (const l of lines) {
      const tr = l.trim();
      if (tr.startsWith("#")) continue;
      if (tr === "") {
        blank = true;
        continue;
      }
      if (blank && kept.length > 0) kept.push("");
      blank = false;
      kept.push(l.replace(/\s+$/, ""));
    }
    lines = header ? [header.trim(), "", ...kept] : kept;
  }
  const text = `${lines.join("\n").replace(/\n+$/, "")}\n`;
  const count = text.split("\n").length;
  if (count > 10000) warnings.push(`Filter has ${count} lines; very large filters may be rejected by pathofexile.com.`);
  if (/^\s*CustomAlertSound\s/m.test(text)) {
    warnings.push("Filter still contains non-optional CustomAlertSound lines (GeForce NOW cannot load custom sounds).");
  }
  return { filterText: text, rewrites, warnings };
}

export function buildGfnInfo(
  sanitized: GfnSanitizeResult,
  deprecatedCount: number,
): GfnInfo {
  const warnings = [...sanitized.warnings];
  if (deprecatedCount > 0) warnings.push(`${deprecatedCount} deprecated BaseType(s) remain.`);
  const ready = !/^\s*CustomAlertSound\s/m.test(sanitized.filterText) && deprecatedCount === 0;
  return {
    ready,
    uploadUrl: GFN_UPLOAD_URL,
    instructions: GFN_INSTRUCTIONS,
    soundRewrites: sanitized.rewrites,
    warnings,
  };
}
export interface GenerateLootFilterResult {
  filterText: string;
  stats: GenerateLootFilterStats;
  auditResult: AuditLootFilterResult;
  warnings: string[];
  gfn?: GfnInfo;
}

export interface BuildPriorityBase {
  baseType: string;
  itemClass: string | null;
  slot: string;
  rarity: string;
}

const RENAMED_LOWER = new Map<string, string>(
  Object.entries(RENAMED_BASETYPES_1_0).map(([from, to]) => [from.toLowerCase(), to]),
);

const REMOVED_LOWER = new Set<string>(REMOVED_BASETYPES_1_0.map((b) => b.toLowerCase()));

const CHASE_CURRENCY_BASES = [
  "Mirror of Kalandra",
  "Hinekora's Lock",
  "Divine Orb",
  "Fracturing Orb",
  "Perfect Jeweller's Orb",
  "Perfect Exalted Orb",
  "Perfect Chaos Orb",
  "Perfect Regal Orb",
  "Orb of Annulment",
  "Sanguar Resin",
  "Sanguar Thread",
  "Sanguar Oil",
] as const;

const HIGH_CURRENCY_BASES = [
  "Greater Jeweller's Orb",
  "Greater Exalted Orb",
  "Greater Chaos Orb",
  "Greater Regal Orb",
  "Exalted Orb",
  "Chaos Orb",
  "Orb of Chance",
  "Gemcutter's Prism",
  "Glassblower's Bauble",
  "Arcanist's Etcher",
] as const;

const MID_CURRENCY_BASES = [
  "Vaal Orb",
  "Regal Orb",
  "Orb of Alchemy",
  "Artificer's Orb",
  "Lesser Jeweller's Orb",
  "Armourer's Scrap",
  "Blacksmith's Whetstone",
] as const;

const LOW_CURRENCY_BASES = [
  "Orb of Transmutation",
  "Orb of Augmentation",
] as const;

const SHARD_AND_SCROLL_CLUTTER = [
  "Scroll of Wisdom",
  "Transmutation Shard",
  "Augmentation Shard",
  "Regal Shard",
] as const;

const CHASE_OMEN_BASES = [
  "Omen of Light",
  "Omen of Whittling",
  "Omen of Sinistral Annulment",
  "Omen of Dextral Annulment",
  "Omen of Sinistral Erasure",
  "Omen of Dextral Erasure",
  "Omen of Abyssal Echoes",
  "Omen of Catalysing Exaltation",
  "Omen of Putrefaction",
] as const;

const LIVE_RITUAL_OMEN_BASES = [
  "Omen of Sinistral Exaltation",
  "Omen of Dextral Exaltation",
  "Omen of Sinistral Crystallisation",
  "Omen of Dextral Crystallisation",
  "Omen of Sinistral Necromancy",
  "Omen of Dextral Necromancy",
  "Omen of Greater Exaltation",
  "Omen of the Sovereign",
  "Omen of the Ancients",
  "Omen of the Blackblooded",
  "Omen of the Blessed",
  "Omen of the Liege",
  "Omen of Gambling",
  "Omen of Sanctification",
  "Omen of Bartering",
  "Omen of Refreshment",
  "Omen of Resurgence",
  "Omen of Amelioration",
  "Omen of Chance",
] as const;

const CHASE_SOCKETABLE_BASES = [
  "Countess Seske's Rune of Archery",
  "Farrul's Rune of the Chase",
  "Idol of Sirrius",
  "Serle's Triumph",
  "Astrid's Creativity",
  "Aldur's Legacy",
  "Soul Core of Azcapa",
  "Soul Core of Tacati",
  "Soul Core of Citaqualotl",
] as const;

const HIGH_SOUL_CORE_BASES = [
  "Atmohua's Soul Core of Retreat",
  "Cholotl's Soul Core of War",
  "Citaqualotl's Soul Core of Foulness",
  "Estazunti's Soul Core of Convalescence",
  "Guatelitzi's Soul Core of Endurance",
  "Hayoxi's Soul Core of Heatproofing",
  "Opiloti's Soul Core of Assault",
  "Quipolatl's Soul Core of Flow",
  "Soul Core of Atmohua",
  "Soul Core of Cholotl",
  "Soul Core of Jiquani",
  "Soul Core of Opiloti",
  "Soul Core of Puhuarte",
  "Soul Core of Quipolatl",
  "Soul Core of Ticaba",
  "Soul Core of Topotante",
  "Soul Core of Tzamoto",
  "Soul Core of Xopec",
  "Soul Core of Zalatl",
  "Soul Core of Zantipi",
  "Tacati's Soul Core of Affliction",
  "Topotante's Soul Core of Dampening",
  "Tzamoto's Soul Core of Ferocity",
  "Uromoti's Soul Core of Attenuation",
  "Xipocado's Soul Core of Dominion",
  "Xopec's Soul Core of Power",
  "Zalatl's Soul Core of Insulation",
] as const;

const CHASE_ESSENCE_BASES = [
  "Essence of Delirium",
  "Essence of Horror",
  "Essence of Hysteria",
  "Essence of Insanity",
  "Essence of the Abyss",
  "Essence of the Breach",
  "Perfect Essence of Abrasion",
  "Perfect Essence of Alacrity",
  "Perfect Essence of Battle",
  "Perfect Essence of Command",
  "Perfect Essence of Electricity",
  "Perfect Essence of Enhancement",
  "Perfect Essence of Flames",
  "Perfect Essence of Grounding",
  "Perfect Essence of Haste",
  "Perfect Essence of Ice",
  "Perfect Essence of Insulation",
  "Perfect Essence of Opulence",
  "Perfect Essence of Ruin",
  "Perfect Essence of Seeking",
  "Perfect Essence of Sorcery",
  "Perfect Essence of Thawing",
  "Perfect Essence of the Body",
  "Perfect Essence of the Infinite",
  "Perfect Essence of the Mind",
] as const;

const GREATER_ESSENCE_BASES = [
  "Greater Essence of Abrasion",
  "Greater Essence of Alacrity",
  "Greater Essence of Battle",
  "Greater Essence of Command",
  "Greater Essence of Electricity",
  "Greater Essence of Enhancement",
  "Greater Essence of Flames",
  "Greater Essence of Grounding",
  "Greater Essence of Haste",
  "Greater Essence of Ice",
  "Greater Essence of Insulation",
  "Greater Essence of Opulence",
  "Greater Essence of Ruin",
  "Greater Essence of Seeking",
  "Greater Essence of Sorcery",
  "Greater Essence of Thawing",
  "Greater Essence of the Body",
  "Greater Essence of the Infinite",
  "Greater Essence of the Mind",
] as const;

const REFINED_CATALYST_BASES = [
  "Refined Adaptive Catalyst",
  "Refined Carapace Catalyst",
  "Refined Chayula's Catalyst",
  "Refined Esh's Catalyst",
  "Refined Flesh Catalyst",
  "Refined Necrotic Catalyst",
  "Refined Neural Catalyst",
  "Refined Reaver Catalyst",
  "Refined Sibilant Catalyst",
  "Refined Skittering Catalyst",
  "Refined Tul's Catalyst",
  "Refined Uul-Netol's Catalyst",
  "Refined Xoph's Catalyst",
] as const;

const STANDARD_CATALYST_BASES = [
  "Adaptive Catalyst",
  "Carapace Catalyst",
  "Chayula's Catalyst",
  "Esh's Catalyst",
  "Flesh Catalyst",
  "Necrotic Catalyst",
  "Neural Catalyst",
  "Reaver Catalyst",
  "Sibilant Catalyst",
  "Skittering Catalyst",
  "Tul's Catalyst",
  "Uul-Netol's Catalyst",
  "Xoph's Catalyst",
] as const;

const CHASE_LIQUID_EMOTION_BASES = [
  "Ancient Concentrated Liquid Fear",
  "Ancient Concentrated Liquid Isolation",
  "Ancient Concentrated Liquid Suffering",
  "Ancient Diluted Liquid Greed",
  "Ancient Diluted Liquid Guilt",
  "Ancient Diluted Liquid Ire",
  "Ancient Liquid Despair",
  "Ancient Liquid Disgust",
  "Ancient Liquid Envy",
  "Ancient Liquid Paranoia",
  "Ancient Potent Liquid Contempt",
  "Ancient Potent Liquid Ferocity",
  "Ancient Potent Liquid Melancholy",
  "Concentrated Liquid Fear",
  "Concentrated Liquid Isolation",
  "Concentrated Liquid Suffering",
  "Potent Liquid Contempt",
  "Potent Liquid Ferocity",
  "Potent Liquid Melancholy",
] as const;

const STANDARD_LIQUID_EMOTION_BASES = [
  "Liquid Despair",
  "Liquid Disgust",
  "Liquid Envy",
  "Liquid Paranoia",
] as const;

const DILUTED_LIQUID_EMOTION_BASES = [
  "Diluted Liquid Greed",
  "Diluted Liquid Guilt",
  "Diluted Liquid Ire",
] as const;

const ANCIENT_BONE_BASES = [
  "Ancient Collarbone",
  "Ancient Jawbone",
  "Ancient Rib",
] as const;

const PRESERVED_BONE_BASES = [
  "Preserved Collarbone",
  "Preserved Jawbone",
  "Preserved Rib",
] as const;

const LOW_BONE_BASES = [
  "Altered Collarbone",
  "Gnawed Collarbone",
  "Gnawed Jawbone",
  "Gnawed Rib",
] as const;

const CORE_FLUX_BASES = [
  "Blazing Flux",
  "Chilling Flux",
  "Crackling Flux",
  "Perfect Flux",
  "Void Flux",
] as const;

const HIGH_THAUM_FLUX_BASES = [
  "Thaumaturgic Flux (Level 18)",
  "Thaumaturgic Flux (Level 19)",
  "Thaumaturgic Flux (Level 20)",
] as const;

const LOW_THAUM_FLUX_BASES = [
  "Thaumaturgic Flux (Level 13)",
  "Thaumaturgic Flux (Level 15)",
  "Thaumaturgic Flux (Level 16)",
  "Thaumaturgic Flux (Level 17)",
] as const;

const ENDGAME_KEY_BASES = [
  "Expedition Logbook",
  "Djinn Barya",
  "Inscribed Ultimatum",
] as const;

const PINNACLE_SPLINTER_BASES = [
  "Simulacrum Splinter",
  "Breach Splinter",
] as const;

const TOP_ENDGAME_CRAFTING_BASES = [
  "Twilight Tiara",
  "Ancestral Tiara",
  "Warmonger Bow",
  "Gemini Bow",
  "Slipstrike Vest",
  "Vile Robe",
  "Amethyst Ring",
  "Breach Ring",
  "Prismatic Ring",
  "Stellar Amulet",
  "Heavy Belt",
] as const;

const DEFAULT_MIN_WAYSTONE_TIER: Record<FilterStrictness, number> = {
  regular: 1,
  semi_strict: 10,
  strict: 13,
  very_strict: 14,
  uber_strict: 15,
};

/**
 * Map the 5-tier generator strictness to the 3-tier audit strictness.
 */
export function toAuditStrictness(strictness: FilterStrictness): AuditStrictness {
  switch (strictness) {
    case "regular":
    case "semi_strict":
      return "mapping";
    case "strict":
    case "very_strict":
      return "juiced";
    case "uber_strict":
      return "uber_juiced";
  }
}

const BASE_TYPE_TO_FILTER_CLASS: Readonly<Record<string, string>> = {
  "tower shield": "Tower Shields",
  "crest shield": "Crest Shields",
  "targe": "Targes",
  "buckler": "Bucklers",
  "one hand sword": "One Hand Swords",
  "two hand sword": "Two Hand Swords",
  "one hand axe": "One Hand Axes",
  "two hand axe": "Two Hand Axes",
  "one hand mace": "One Hand Maces",
  "two hand mace": "Two Hand Maces",
  "dagger": "Daggers",
  "claw": "Claws",
  "spear": "Spears",
  "flail": "Flails",
  "bow": "Bows",
  "crossbow": "Crossbows",
  "quiver": "Quivers",
  "wand": "Wands",
  "quarterstaff": "Quarterstaves",
  "staff": "Staves",
  "sceptre": "Sceptres",
  "focus": "Foci",
  "talisman": "Talismans",
  "helmet": "Helmets",
  "body armour": "Body Armours",
  "gloves": "Gloves",
  "boots": "Boots",
  "belt": "Belts",
  "amulet": "Amulets",
  "ring": "Rings",
  "jewel": "Jewels",
  "flask": "Flasks",
  "charm": "Charms",
};

let cachedBaseFilterClasses: Map<string, string> | null = null;

function getBaseFilterClassMap(): Map<string, string> {
  if (cachedBaseFilterClasses) return cachedBaseFilterClasses;
  const map = new Map<string, string>();
  try {
    const pack = loadBasesPack10();
    for (const [name, entry] of Object.entries(pack.bases)) {
      const filterClass = BASE_TYPE_TO_FILTER_CLASS[entry.type.toLowerCase()];
      if (filterClass) {
        map.set(name.toLowerCase(), filterClass);
      }
    }
  } catch {
    // Fallback to regex matching below if bases-1.0.json is unavailable.
  }
  cachedBaseFilterClasses = map;
  return map;
}

/**
 * Infer PoE 2 filter ItemClass from a PoB2 slot name and base type.
 */
export function inferGearItemClass(slot: string, base: string): string | null {
  const s = slot.toLowerCase();
  const b = base.trim().toLowerCase();
  if (s.includes("helmet") || s.includes("helm")) return "Helmets";
  if (s.includes("body") || s.includes("armour")) return "Body Armours";
  if (s.includes("glove")) return "Gloves";
  if (s.includes("boot")) return "Boots";
  if (s.includes("belt")) return "Belts";
  if (s.includes("amulet")) return "Amulets";
  if (s.includes("ring")) return "Rings";
  if (s.includes("weapon") || s.includes("offhand") || s.includes("shield")) {
    const exact = getBaseFilterClassMap().get(b);
    if (exact) return exact;
    if (b.includes("crossbow")) return "Crossbows";
    if (b.includes("bow")) return "Bows";
    if (b.includes("quiver")) return "Quivers";
    if (b.includes("wand")) return "Wands";
    if (b.includes("quarterstaff")) return "Quarterstaves";
    if (b.includes("staff")) return "Staves";
    if (b.includes("sceptre")) return "Sceptres";
    if (b.includes("focus")) return "Foci";
    if (b.includes("tower shield")) return "Tower Shields";
    if (b.includes("crest shield")) return "Crest Shields";
    if (b.includes("targe")) return "Targes";
    if (b.includes("buckler")) return "Bucklers";
    if (b.includes("shield")) return "Shields";
    if (/\btwo[\s-]?hand sword\b|\bgreatsword\b|\bclaymore\b|\blongsword\b/.test(b)) return "Two Hand Swords";
    if (/\bone[\s-]?hand sword\b|\bsword\b|\bblade\b|\brapier\b|\bsabre\b/.test(b)) return "One Hand Swords";
    if (/\btwo[\s-]?hand axe\b|\bgreataxe\b/.test(b)) return "Two Hand Axes";
    if (/\bone[\s-]?hand axe\b|\baxe\b|\bcleaver\b/.test(b)) return "One Hand Axes";
    if (/\btwo[\s-]?hand mace\b|\bgreathammer\b|\bmaul\b/.test(b)) return "Two Hand Maces";
    if (/\bone[\s-]?hand mace\b|\bmace\b|\bclub\b|\bhammer\b|\bwarpick\b/.test(b)) return "One Hand Maces";
    if (b.includes("dagger") || b.includes("knife")) return "Daggers";
    if (b.includes("claw")) return "Claws";
    if (b.includes("spear")) return "Spears";
    if (b.includes("flail")) return "Flails";
    if (b.includes("talisman")) return "Talismans";
  }
  return null;
}

/**
 * Sanitize a single BaseType name against PoE 2 1.0.0c renames and removals.
 */
export function sanitizeBaseTypeName(
  rawName: string,
  warnings: string[],
  sourceLabel: string,
): string | null {
  const trimmed = rawName.trim();
  if (!trimmed) return null;
  const key = trimmed.toLowerCase();
  if (REMOVED_LOWER.has(key)) {
    warnings.push(`Skipped removed PoE 2 1.0.0 BaseType "${trimmed}" from ${sourceLabel}.`);
    return null;
  }
  const renamed = RENAMED_LOWER.get(key);
  if (renamed) {
    warnings.push(`Normalized renamed PoE 2 1.0.0c BaseType "${trimmed}" -> "${renamed}" from ${sourceLabel}.`);
    return renamed;
  }
  return trimmed;
}

/**
 * Extract active equipped gear base types from a parsed PoB2 build.
 */
export function extractBuildPriorityBases(
  build: ParsedPobBuild,
  warnings: string[] = [],
): BuildPriorityBase[] {
  const result: BuildPriorityBase[] = [];
  const seen = new Set<string>();

  for (const item of build.items) {
    if (item.isSwap) continue;
    const itemClass = inferGearItemClass(item.slot, item.base);
    if (!itemClass) continue;
    const cleanBase = sanitizeBaseTypeName(item.base, warnings, `build slot ${item.slot}`);
    if (!cleanBase) continue;
    const key = cleanBase.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      baseType: cleanBase,
      itemClass,
      slot: item.slot,
      rarity: item.rarity,
    });
  }

  return result;
}

function quoteList(values: readonly string[]): string {
  return values.map((v) => `"${v.replace(/"/g, '\\"')}"`).join(" ");
}

function formatBlock(
  action: "Show" | "Hide" | "Minimal",
  comment: string,
  conditions: string[],
  style?: TierStyleSpec,
): string {
  const lines: string[] = [`${action} # ${comment}`];
  for (const c of conditions) {
    lines.push(`    ${c}`);
  }
  if (style) {
    lines.push(`    SetFontSize ${style.fontSize}`);
    lines.push(`    SetTextColor ${style.textColor}`);
    lines.push(`    SetBorderColor ${style.borderColor}`);
    lines.push(`    SetBackgroundColor ${style.backgroundColor}`);
    if (style.alertSound) lines.push(`    ${style.alertSound}`);
    if (style.minimapIcon) lines.push(`    MinimapIcon ${style.minimapIcon}`);
    if (style.playEffect) lines.push(`    PlayEffect ${style.playEffect}`);
  }
  return lines.join("\n");
}

/**
 * Build a clean PoE 2 1.0.0c `.filter` file from scratch and verify it via `auditLootFilter`.
 */
export function generateLootFilter(
  opts: GenerateLootFilterOptions = {},
): GenerateLootFilterResult {
  const strictness: FilterStrictness = opts.strictness ?? "strict";
  const theme: FilterTheme = opts.theme ?? "obsidian_gold";
  const palette = FILTER_THEMES[theme];
  const showExceptional = opts.showExceptional ?? true;
  const includeInflationGuard = opts.includeInflationGuard ?? true;
  const minimalAction: "Show" | "Minimal" = opts.ruthless ? "Minimal" : "Show";
  const minWaystoneTier = opts.minWaystoneTier ?? DEFAULT_MIN_WAYSTONE_TIER[strictness];
  const warnings: string[] = [];

  if (minWaystoneTier > 15) {
    warnings.push(
      `minWaystoneTier=${minWaystoneTier} hides Tier 15 Waystones; endgame sustain expects Tier 15+ shown.`,
    );
  }

  const priorityBases: string[] = [];
  const prioritySeen = new Set<string>();
  const addPriorityBase = (name: string) => {
    const k = name.toLowerCase();
    if (!prioritySeen.has(k)) {
      prioritySeen.add(k);
      priorityBases.push(name);
    }
  };

  const buildBases = opts.build ? extractBuildPriorityBases(opts.build, warnings) : [];
  for (const bb of buildBases) {
    addPriorityBase(bb.baseType);
  }

  if (opts.extraPriorityBases) {
    for (const raw of opts.extraPriorityBases) {
      const clean = sanitizeBaseTypeName(raw, warnings, "extraPriorityBases");
      if (clean) addPriorityBase(clean);
    }
  }

  const blocks: string[] = [];

  // 1. Live-price overrides (items >= 5 ex promoted automatically)
  const liveHigh: string[] = [];
  const liveChase: string[] = [];
  if (opts.livePricesEx) {
    for (const [rawName, price] of Object.entries(opts.livePricesEx)) {
      if (!Number.isFinite(price)) continue;
      const clean = sanitizeBaseTypeName(rawName, warnings, "livePricesEx");
      if (!clean) continue;
      if (price >= 50) liveChase.push(clean);
      else if (price >= 5) liveHigh.push(clean);
    }
  }
  if (liveChase.length > 0) {
    blocks.push(
      formatBlock(
        "Show",
        "[exile-mcp live-price] Chase >= 50 ex",
        [`BaseType == ${quoteList(liveChase)}`],
        palette.chase,
      ),
    );
  }
  if (liveHigh.length > 0) {
    blocks.push(
      formatBlock(
        "Show",
        "[exile-mcp live-price] High Value >= 5 ex",
        [`BaseType == ${quoteList(liveHigh)}`],
        palette.high,
      ),
    );
  }

  // 2. Chase & High-Tier Currency
  blocks.push(
    formatBlock(
      "Show",
      "Chase Currency & 1.0.0c Sanguar Forgemarks",
      [`Class == "Stackable Currency"`, `BaseType == ${quoteList(CHASE_CURRENCY_BASES)}`],
      palette.chase,
    ),
  );
  blocks.push(
    formatBlock(
      "Show",
      "High-Value Currency",
      [`Class == "Stackable Currency"`, `BaseType == ${quoteList(HIGH_CURRENCY_BASES)}`],
      palette.high,
    ),
  );

  // 3. Live Ritual Omens (never includes removed PoE 2 1.0.0 omens)
  blocks.push(
    formatBlock(
      "Show",
      "Chase Ritual Omens",
      [`Class == "Omen"`, `BaseType == ${quoteList(CHASE_OMEN_BASES)}`],
      palette.chase,
    ),
  );
  blocks.push(
    formatBlock(
      "Show",
      "Live Ritual Omens",
      [`Class == "Omen"`, `BaseType == ${quoteList(LIVE_RITUAL_OMEN_BASES)}`],
      palette.omen,
    ),
  );
  blocks.push(
    formatBlock(
      "Show",
      "All Other Live Omens",
      [`Class == "Omen"`],
      palette.omen,
    ),
  );

  // 4. Pinnacle Keys, Endgame Invitations, Precursor Tablets & Splinters
  blocks.push(
    formatBlock(
      "Show",
      "Pinnacle Keys & Boss Invitations",
      [`Class == "Pinnacle Keys"`],
      palette.pinnacle,
    ),
  );
  blocks.push(
    formatBlock(
      "Show",
      "Endgame Trial Keys & Expedition Logbooks",
      [`BaseType == ${quoteList(ENDGAME_KEY_BASES)}`],
      palette.pinnacle,
    ),
  );
  blocks.push(
    formatBlock(
      "Show",
      "Precursor Tablets",
      [`Class "Tablet"`],
      palette.waystone,
    ),
  );
  blocks.push(
    formatBlock(
      "Show",
      "Endgame Pinnacle Splinters",
      [`Class == "Stackable Currency"`, `BaseType == ${quoteList(PINNACLE_SPLINTER_BASES)}`],
      palette.high,
    ),
  );

  // 4b. PoE 2 1.0 Crafting Drops (Essences, Catalysts, Liquid Emotions, Abyssal Bones, Fluxes)
  blocks.push(
    formatBlock(
      "Show",
      "Perfect & Corrupted Essences",
      [`Class == "Stackable Currency"`, `BaseType == ${quoteList(CHASE_ESSENCE_BASES)}`],
      palette.chase,
    ),
  );
  blocks.push(
    formatBlock(
      "Show",
      "Greater Essences",
      [`Class == "Stackable Currency"`, `BaseType == ${quoteList(GREATER_ESSENCE_BASES)}`],
      palette.high,
    ),
  );
  if (strictness === "regular" || strictness === "semi_strict" || strictness === "strict") {
    blocks.push(
      formatBlock(
        "Show",
        "Standard & Lesser Essences",
        [`Class == "Stackable Currency"`, `BaseType "Essence"`],
        palette.mid,
      ),
    );
  }
  blocks.push(
    formatBlock(
      "Show",
      "Refined Breach Catalysts",
      [`Class == "Stackable Currency"`, `BaseType == ${quoteList(REFINED_CATALYST_BASES)}`],
      palette.chase,
    ),
  );
  blocks.push(
    formatBlock(
      "Show",
      "Breach Catalysts",
      [`Class == "Stackable Currency"`, `BaseType == ${quoteList(STANDARD_CATALYST_BASES)}`],
      palette.high,
    ),
  );
  blocks.push(
    formatBlock(
      "Show",
      "Ancient, Concentrated & Potent Liquid Emotions",
      [`Class == "Stackable Currency"`, `BaseType == ${quoteList(CHASE_LIQUID_EMOTION_BASES)}`],
      palette.chase,
    ),
  );
  blocks.push(
    formatBlock(
      "Show",
      "Standard Liquid Emotions",
      [`Class == "Stackable Currency"`, `BaseType == ${quoteList(STANDARD_LIQUID_EMOTION_BASES)}`],
      palette.high,
    ),
  );
  if (strictness !== "uber_strict") {
    blocks.push(
      formatBlock(
        "Show",
        "Diluted Liquid Emotions",
        [`Class == "Stackable Currency"`, `BaseType == ${quoteList(DILUTED_LIQUID_EMOTION_BASES)}`],
        palette.mid,
      ),
    );
  }
  blocks.push(
    formatBlock(
      "Show",
      "Ancient Abyssal Bones",
      [`Class == "Stackable Currency"`, `BaseType == ${quoteList(ANCIENT_BONE_BASES)}`],
      palette.chase,
    ),
  );
  blocks.push(
    formatBlock(
      "Show",
      "Preserved Abyssal Bones",
      [`Class == "Stackable Currency"`, `BaseType == ${quoteList(PRESERVED_BONE_BASES)}`],
      palette.high,
    ),
  );
  if (strictness === "regular" || strictness === "semi_strict" || strictness === "strict") {
    blocks.push(
      formatBlock(
        "Show",
        "Lower Abyssal Bones",
        [`Class == "Stackable Currency"`, `BaseType == ${quoteList(LOW_BONE_BASES)}`],
        palette.mid,
      ),
    );
  }
  blocks.push(
    formatBlock(
      "Show",
      "Expedition Core Fluxes",
      [`Class == "Stackable Currency"`, `BaseType == ${quoteList(CORE_FLUX_BASES)}`],
      palette.high,
    ),
  );
  blocks.push(
    formatBlock(
      "Show",
      "High-Level Thaumaturgic Fluxes (18-20)",
      [`Class == "Stackable Currency"`, `BaseType == ${quoteList(HIGH_THAUM_FLUX_BASES)}`],
      palette.high,
    ),
  );
  if (strictness === "regular" || strictness === "semi_strict" || strictness === "strict") {
    blocks.push(
      formatBlock(
        "Show",
        "Lower Thaumaturgic Fluxes (13-17)",
        [`Class == "Stackable Currency"`, `BaseType == ${quoteList(LOW_THAUM_FLUX_BASES)}`],
        palette.mid,
      ),
    );
  }

  // 5. Chase Socketables / Runes / Soul Cores / Idols
  blocks.push(
    formatBlock(
      "Show",
      "Chase Runes, Soul Cores & Idols",
      [`Class == "Augment"`, `BaseType == ${quoteList(CHASE_SOCKETABLE_BASES)}`],
      palette.chase,
    ),
  );
  blocks.push(
    formatBlock(
      "Show",
      "Ultimatum Soul Cores",
      [`Class == "Augment"`, `BaseType == ${quoteList(HIGH_SOUL_CORE_BASES)}`],
      palette.high,
    ),
  );
  if (strictness === "regular" || strictness === "semi_strict") {
    blocks.push(
      formatBlock(
        "Show",
        "All Socketables & Runes",
        [`Class == "Augment"`],
        palette.mid,
      ),
    );
  }

  // 6. Chase Unique Jewels & Uniques
  blocks.push(
    formatBlock(
      "Show",
      "Chase Unique Jewels (Diamond / Time-Lost)",
      [
        `Class == "Jewels"`,
        `Rarity == Unique`,
        `BaseType == "Diamond" "Time-Lost Diamond" "Time-Lost Ruby" "Time-Lost Emerald" "Time-Lost Sapphire"`,
      ],
      palette.chase,
    ),
  );
  blocks.push(
    formatBlock(
      "Show",
      "All Other Unique Jewels",
      [`Class == "Jewels"`, `Rarity == Unique`],
      palette.unique,
    ),
  );
  blocks.push(
    formatBlock(
      "Show",
      "All Unique Equipment",
      [`Rarity == Unique`],
      palette.unique,
    ),
  );

  // 7. Uncut Gems (Level 20 always S-tier; strictness scales lower levels)
  blocks.push(
    formatBlock(
      "Show",
      "Level 20 Uncut Skill & Spirit Gems",
      [`Class "Uncut"`, `GemLevel >= 20`],
      palette.chase,
    ),
  );
  const minGemLevel =
    strictness === "regular"
      ? 1
      : strictness === "semi_strict"
        ? 17
        : strictness === "strict"
          ? 18
          : 19;
  blocks.push(
    formatBlock(
      "Show",
      `High-Level Uncut Gems (Level ${minGemLevel}+)`,
      [`Class "Uncut"`, `GemLevel >= ${minGemLevel}`],
      palette.gem,
    ),
  );

  // 8. Build-Priority Bases (from PoB2 build + extraPriorityBases)
  if (priorityBases.length > 0) {
    blocks.push(
      formatBlock(
        "Show",
        "[exile-mcp build-priority bases] Equipped & Priority Crafting Bases (ilvl 81+)",
        [`ItemLevel >= 81`, `Rarity <= Rare`, `BaseType == ${quoteList(priorityBases)}`],
        palette.build_base,
      ),
    );
  }

  // 9. Top Endgame Crafting Bases (ilvl 82+)
  const remainingTopBases = TOP_ENDGAME_CRAFTING_BASES.filter(
    (b) => !prioritySeen.has(b.toLowerCase()),
  );
  if (remainingTopBases.length > 0) {
    blocks.push(
      formatBlock(
        "Show",
        "ilvl 82+ Top Endgame Crafting Bases",
        [`ItemLevel >= 82`, `Rarity <= Rare`, `BaseType == ${quoteList(remainingTopBases)}`],
        palette.base,
      ),
    );
  }

  // 10. Exceptional Bases (Quality >= 21 or Sockets >= 3)
  if (showExceptional) {
    blocks.push(
      formatBlock(
        "Show",
        "Exceptional Overquality Gear (Quality >= 21)",
        [`Rarity <= Rare`, `Quality >= 21`],
        palette.exceptional,
      ),
    );
    blocks.push(
      formatBlock(
        "Show",
        "Exceptional Multi-Socket Gear (Sockets >= 3)",
        [`Rarity <= Rare`, `Sockets >= 3`],
        palette.exceptional,
      ),
    );
  }

  // 11. Waystones
  blocks.push(
    formatBlock(
      "Show",
      "Top-Tier Endgame Waystones (T15-T16)",
      [`Class == "Waystones"`, `WaystoneTier >= 15`],
      palette.waystone,
    ),
  );
  if (minWaystoneTier < 15) {
    blocks.push(
      formatBlock(
        "Show",
        `Mapping Waystones (Tier ${minWaystoneTier}+)`,
        [`Class == "Waystones"`, `WaystoneTier >= ${minWaystoneTier}`],
        palette.mid,
      ),
    );
  }

  // 12. Mid & Low Currency + Inflation Guard
  if (strictness === "uber_strict") {
    blocks.push(
      formatBlock(
        minimalAction,
        "Mid-Tier Crafting Currency",
        [`Class == "Stackable Currency"`, `BaseType == "Vaal Orb" "Regal Orb" "Orb of Alchemy" "Artificer's Orb"`],
        palette.minimal,
      ),
    );
    blocks.push(
      formatBlock(
        "Hide",
        "Inflation Guard: Low Currency & Shards",
        [
          `Class == "Stackable Currency"`,
          `BaseType == ${quoteList([...LOW_CURRENCY_BASES, ...SHARD_AND_SCROLL_CLUTTER])}`,
        ],
      ),
    );
  } else if (strictness === "very_strict" || strictness === "strict") {
    blocks.push(
      formatBlock(
        minimalAction,
        "Mid-Tier Crafting Currency",
        [`Class == "Stackable Currency"`, `BaseType == ${quoteList(MID_CURRENCY_BASES)}`],
        palette.minimal,
      ),
    );
    if (includeInflationGuard) {
      blocks.push(
        formatBlock(
          "Show",
          "Inflation Guard: Stacked Low Currency (StackSize >= 5)",
          [
            `Class == "Stackable Currency"`,
            `StackSize >= 5`,
            `BaseType == ${quoteList(LOW_CURRENCY_BASES)}`,
          ],
          palette.minimal,
        ),
      );
    }
    blocks.push(
      formatBlock(
        "Hide",
        "Inflation Guard: Single Shards & Scrolls",
        [
          `Class == "Stackable Currency"`,
          `BaseType == ${quoteList(SHARD_AND_SCROLL_CLUTTER)}`,
        ],
      ),
    );
    if (strictness === "strict") {
      blocks.push(
        formatBlock(
          minimalAction,
          "Single Transmutation & Augmentation Orbs",
          [`Class == "Stackable Currency"`, `BaseType == ${quoteList(LOW_CURRENCY_BASES)}`],
          palette.minimal,
        ),
      );
    } else {
      blocks.push(
        formatBlock(
          "Hide",
          "Single Transmutation & Augmentation Orbs in Very Strict",
          [`Class == "Stackable Currency"`, `BaseType == ${quoteList(LOW_CURRENCY_BASES)}`],
        ),
      );
    }
  } else if (strictness === "semi_strict") {
    blocks.push(
      formatBlock(
        minimalAction,
        "Mid & Low Crafting Currency",
        [
          `Class == "Stackable Currency"`,
          `BaseType == ${quoteList([...MID_CURRENCY_BASES, ...LOW_CURRENCY_BASES])}`,
        ],
        palette.minimal,
      ),
    );
    blocks.push(
      formatBlock(
        "Show",
        "Stacked Shards & Scrolls (StackSize >= 5)",
        [
          `Class == "Stackable Currency"`,
          `StackSize >= 5`,
          `BaseType == ${quoteList(SHARD_AND_SCROLL_CLUTTER)}`,
        ],
        palette.minimal,
      ),
    );
    blocks.push(
      formatBlock(
        "Hide",
        "Single Shards & Scrolls",
        [
          `Class == "Stackable Currency"`,
          `StackSize < 5`,
          `BaseType == ${quoteList(SHARD_AND_SCROLL_CLUTTER)}`,
        ],
      ),
    );
  } else {
    blocks.push(
      formatBlock(
        "Show",
        "All Remaining Stackable Currency",
        [`Class == "Stackable Currency"`],
        palette.minimal,
      ),
    );
  }

  // 13. Jewels (non-Unique) & Endgame Rares by Strictness
  if (strictness === "regular" || strictness === "semi_strict") {
    blocks.push(
      formatBlock(
        "Show",
        "Magic & Rare Jewels",
        [`Class == "Jewels"`],
        palette.mid,
      ),
    );
    blocks.push(
      formatBlock(
        "Show",
        "All Rare Equipment",
        [`Rarity == Rare`],
        palette.mid,
      ),
    );
  } else if (strictness === "strict") {
    blocks.push(
      formatBlock(
        "Show",
        "Rare Jewels",
        [`Class == "Jewels"`, `Rarity == Rare`],
        palette.mid,
      ),
    );
    blocks.push(
      formatBlock(
        "Show",
        "Endgame Rare Jewellery & Quivers",
        [`Rarity == Rare`, `ItemLevel >= 75`, `Class == "Rings" "Amulets" "Belts" "Quivers"`],
        palette.mid,
      ),
    );
    blocks.push(
      formatBlock(
        "Show",
        "Endgame Rare Gear (ilvl 81+)",
        [`Rarity == Rare`, `ItemLevel >= 81`],
        palette.minimal,
      ),
    );
  } else if (strictness === "very_strict") {
    blocks.push(
      formatBlock(
        "Show",
        "Rare Jewels",
        [`Class == "Jewels"`, `Rarity == Rare`],
        palette.mid,
      ),
    );
    blocks.push(
      formatBlock(
        "Show",
        "ilvl 81+ Rare Jewellery",
        [`Rarity == Rare`, `ItemLevel >= 81`, `Class == "Rings" "Amulets" "Belts"`],
        palette.mid,
      ),
    );
  } else {
    // uber_strict: only ilvl 82+ Rare Jewellery & priority/top/exceptional bases survive
    blocks.push(
      formatBlock(
        "Show",
        "ilvl 82+ Rare Jewellery",
        [`Rarity == Rare`, `ItemLevel >= 82`, `Class == "Rings" "Amulets" "Belts"`],
        palette.mid,
      ),
    );
  }

  // 14. Remaining Rules & Catch-All
  if (strictness === "regular") {
    blocks.push(
      formatBlock(
        "Show",
        "Leveling & Mapping Normal/Magic Gear",
        [`AreaLevel < 70`],
        palette.minimal,
      ),
    );
    blocks.push(
      formatBlock(
        "Hide",
        "Low Normal/Magic Clutter in Late Endgame",
        [`AreaLevel >= 70`, `Rarity <= Magic`, `ItemLevel < 75`],
      ),
    );
  } else {
    blocks.push(
      formatBlock(
        "Hide",
        `Catch-All Hide (${strictness} endgame mapping)`,
        [`AreaLevel >= 65`],
      ),
    );
  }

  const header = [
    `# =============================================================================`,
    `# PoE 2 (1.0.0c) Loot Filter — Generated by exile-mcp`,
    `# Strictness: ${strictness} | Theme: ${theme} | InflationGuard: ${includeInflationGuard}`,
    `# Clean-room PoE 2 syntax (zero removed/renamed BaseTypes, zero PoE1 socket traps)`,
    `# =============================================================================`,
  ].join("\n");

  let filterText = `${header}\n\n${blocks.join("\n\n")}\n`;
  let gfnSanitized: GfnSanitizeResult | undefined;
  if (opts.gfnSafe || opts.compact) {
    gfnSanitized = sanitizeFilterForGfn(filterText, { soundMode: opts.gfnSoundMode, compact: opts.compact });
    filterText = gfnSanitized.filterText;
  }
  const lines = filterText.split("\n").length;
  const auditResult = auditLootFilter({
    filter_text: filterText,
    strictness: toAuditStrictness(strictness),
    ruthless: opts.ruthless,
  });

  // Verify build priority bases are not hidden at ilvl 82
  if (buildBases.length > 0) {
    const parsed = parseLootFilter(filterText);
    for (const bb of buildBases) {
      if (!bb.itemClass) continue;
      const evalRes = evaluateItemAgainstFilter(parsed, {
        name: bb.baseType,
        itemClass: bb.itemClass,
        baseType: bb.baseType,
        rarity: "Normal",
        itemLevel: 82,
        areaLevel: 82,
      });
      if (evalRes.action === "Hide") {
        warnings.push(`Build priority base "${bb.baseType}" was hidden at line ${evalRes.matchedRuleLine}.`);
      }
    }
  }

  return {
    filterText,
    stats: {
      blocks: auditResult.stats.totalBlocks,
      priorityBases,
      strictness,
      theme,
      lines,
    },
    auditResult,
    warnings,
    ...(opts.gfnSafe && gfnSanitized
      ? { gfn: buildGfnInfo(gfnSanitized, auditResult.deprecated_basetypes.length) }
      : {}),
  };
}
