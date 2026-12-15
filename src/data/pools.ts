import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import type { ModPoolSpec } from "../types.js";

export interface BundledModPoolPack {
  patch: string;
  sourceVersion?: string;
  classes: Record<string, ModPoolSpec>;
  baseClassByName: Record<string, string>;
}

interface IndexedPack {
  raw: BundledModPoolPack;
  classKeys: string[];
  classByLower: Map<string, string>;
  baseByLower: Map<string, string>;
}

const packCache = new Map<string, IndexedPack>();

/** Returns the user-level ExileMcp data directory (`~/.exile-mcp/data`) used by `exile-mcp update-data`. */
export function getUserDataDir(): string {
  return join(homedir(), ".exile-mcp", "data");
}

/** Clears the in-memory mod-pool cache (e.g. after `exile-mcp update-data` writes a hotfix pack). */
export function clearModPoolCache(): void {
  packCache.clear();
}

function resolveDataFile(dataPath?: string): string {
  const userPack = join(getUserDataDir(), "mod-pools-1.0.json.gz");
  const candidates = [
    dataPath?.trim(),
    process.env.EXILE_MCP_DATA_PATH?.trim(),
    existsSync(userPack) ? userPack : undefined,
    fileURLToPath(new URL("../../data/mod-pools-1.0.json.gz", import.meta.url)),
    resolve(process.cwd(), "data/mod-pools-1.0.json.gz"),
    resolve(process.cwd(), "packages/exile-mcp/data/mod-pools-1.0.json.gz"),
  ].filter((p): p is string => Boolean(p));

  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error(
    `Bundled PoE2 mod-pool pack not found. Checked: ${candidates.join(", ")}. Set EXILE_MCP_DATA_PATH or pass dataPath.`,
  );
}

const JEWEL_CLASS_RE = /^(?:Emerald|Sapphire|Ruby|Diamond|Time-Lost\s+(?:Emerald|Sapphire|Ruby|Diamond))$/i;

const REMOVED_JEWEL_MOD_ID_RE =
  /^(?:Jewel(?:Radius)?(?:(?:Attack|Spell|Minion)?CriticalChance|CriticalStrikeChance.*|(?:Bow|Crossbow|Quarterstaff)Speed|SpearAttackSpeed|(?:Attack|Spell|Spear)CriticalDamage|BleedingChance|BlindonHit|DazeBuildup|IncisionChance|PoisonChance)|AbyssModJewelPrefix(?:Bleed|Poison)ChanceAndMagnitude)$/i;

function isSpellGemLevelTier(t: ModPoolSpec["tiers"][number]): boolean {
  return (
    /^Global(?:Chaos|Physical|Fire|Cold|Lightning)?SpellGemsLevel/i.test(t.id) ||
    /\+#\s+to\s+Level\s+of\s+all(?:\s+\w+)?\s+Spell\s+Skills/i.test(t.text)
  );
}

function getTierSortRoll(t: ModPoolSpec["tiers"][number]): number {
  if (!t.ranges?.length) return -t.tier;
  return Math.max(...t.ranges.map((r) => r.max ?? r.min ?? 0));
}

/**
 * Confirmed PoE2 1.0.0 released equipment bases added in the 1.0 game-data export that may be
 * absent from a pre-1.0 Craft of Exile mod-pool bundle.
 */
const BASE_1_0_GAME_DATA_MAPPINGS: Readonly<Record<string, string>> = {
  // Shadow Traps (22 TrapTool bases)
  "Basket Trap": "Traps",
  "Clay Trap": "Traps",
  "Clamping Trap": "Traps",
  "Urn Trap": "Traps",
  "Brazier Trap": "Traps",
  "Bladed Trap": "Traps",
  "Spike Trap": "Traps",
  "Conduit Trap": "Traps",
  "Snare Trap": "Traps",
  "Lead Trap": "Traps",
  "Medallion Trap": "Traps",
  "Clockwork Trap": "Traps",
  "Refined Trap": "Traps",
  "Jaw Trap": "Traps",
  "Amphora Trap": "Traps",
  "Arsonist's Trap": "Traps",
  "Lethal Trap": "Traps",
  "Voltaic Trap": "Traps",
  "Hook Trap": "Traps",
  "Heavy Trap": "Traps",
  "Mechanised Trap": "Traps",
  "Masterwork Trap": "Traps",
  // Shadow Daggers
  "Ethereal Blade": "Daggers",
  "Hexed Blade": "Daggers",
  // Duelist One Hand Swords
  "Slaughter Blade": "One Hand Swords",
  Kopis: "One Hand Swords",
  Sabre: "One Hand Swords",
  Machete: "One Hand Swords",
  "Temporal Blade": "One Hand Swords",
  // Duelist Two Hand Swords
  "Arced Blade": "Two Hand Swords",
  "Saw Blade": "Two Hand Swords",
  Montante: "Two Hand Swords",
  Khanda: "Two Hand Swords",
  Flamberge: "Two Hand Swords",
  "Lithe Blade": "Two Hand Swords",
  "Tyrant Blade": "Two Hand Swords",
  "Covetous Blade": "Two Hand Swords",
  "Cursed Blade": "Two Hand Swords",
  "Primordial Blade": "Two Hand Swords",
  "Runeforged Arced Blade": "Two Hand Swords",
  // 1.0 Armour, Weapons, Jewellery & Flask bases
  "Scholar's Raiment": "Body Armours (INT)",
  "Runeforged Scholar's Raiment": "Body Armours (INT)",
  "Runemastered Scholar's Raiment": "Body Armours (INT)",
  "Overclad Armour": "Body Armours (STR/DEX)",
  "Runeforged Overclad Armour": "Body Armours (STR/DEX)",
  "Maji Platemail": "Body Armours (STR/DEX)",
  "Umbral Garb": "Body Armours (DEX/INT)",
  "Runeforged Umbral Garb": "Body Armours (DEX/INT)",
  "Plumed Cap": "Helmets (DEX)",
  "Runeforged Plumed Cap": "Helmets (DEX)",
  "Runemastered Plumed Cap": "Helmets (DEX)",
  "Rotwood Oar": "Staves",
  "Scarlet Pendant": "Amulets",
  "Anemic Flask": "Mana Flasks",
  Warbow: "Bows",
  "Conscripted Instrument": "Crossbows",
};

/**
 * Applies PoE2 1.0.0 ("Conquerors of Wraeclast") pre-datamine mod-pool adjustments when loading
 * a pre-1.0 bundle (`sourceVersion` not starting with `"1."`), stepping aside automatically once
 * 1.0.0 datamined data lands.
 */
export function applyPoe2100PoolOverlay(pack: BundledModPoolPack): BundledModPoolPack {
  if (!pack.baseClassByName) pack.baseClassByName = {};
  for (const [baseName, cls] of Object.entries(BASE_1_0_GAME_DATA_MAPPINGS)) {
    if (!(baseName in pack.baseClassByName)) {
      pack.baseClassByName[baseName] = cls;
    }
  }

  if (String(pack.sourceVersion ?? "").startsWith("1.")) {
    return pack;
  }

  for (const [cls, pool] of Object.entries(pack.classes ?? {})) {
    const isWand = /^wands\b/i.test(cls);
    const isStaff = /^staves\b/i.test(cls);
    const isFocus = /^foci\b/i.test(cls);
    const isQuiver = /^quivers\b/i.test(cls);
    const isGloves = /^gloves\b/i.test(cls);
    const isJewel = JEWEL_CLASS_RE.test(cls);

    if (!isWand && !isStaff && !isFocus && !isQuiver && !isGloves && !isJewel) {
      continue;
    }

    const affectedSpellGroups = new Set<string>();
    const nextTiers: ModPoolSpec["tiers"] = [];

    for (const tier of pool.tiers) {
      // Pre-1.0 top tiers (ilvl 75) absent from 1.0 quiver data on poe2db; the 1.0 Fire/Cold/Lightning tiers
      // (Blasting/Polar/Discharging at ilvl 65) must stay in the pool.
      if (isQuiver && /^(?:Cremating|Entombing|Electrocuting)$/i.test(tier.name)) {
        continue;
      }

      if (isJewel) {
        if (
          REMOVED_JEWEL_MOD_ID_RE.test(tier.id) ||
          /^\s*#% increased Critical Hit Chance(?:\s+for\s+(?:Attacks|Spells))?\s*$/i.test(
            tier.ranges?.[0]?.text ?? "",
          )
        ) {
          continue;
        }
      }

      if (isGloves) {
        if (
          /^CriticalMultiplier\d*$/i.test(tier.id) ||
          /^AbyssModGloves(?:AmanamuSuffixDazeChance|UlamanSuffixIncisionChance)$/i.test(tier.id)
        ) {
          continue;
        }
      }

      if (isWand && /^AbyssModWandUlamanPrefixBleedMagnitude$/i.test(tier.id)) {
        continue;
      }

      if ((isWand || isStaff || isFocus) && isSpellGemLevelTier(tier)) {
        const isSpecific =
          /(?:Chaos|Physical|Fire|Cold|Lightning)SpellGemsLevel/i.test(tier.id) ||
          /\b(?:Chaos|Physical|Fire|Cold|Lightning)\s+Spell\s+Skills/i.test(tier.text);
        const cap = isFocus ? 1 : isWand ? (isSpecific ? 4 : 3) : isSpecific ? 5 : 4;

        const ranges = tier.ranges ?? [];
        const exceedsMin = ranges.some((r) => {
          const minVal = r.min ?? r.max;
          return minVal != null && minVal > cap;
        });
        if (exceedsMin) {
          continue;
        }

        const clampedRanges = ranges.map((r) =>
          r.max != null && r.max > cap ? { ...r, max: cap } : r,
        );
        affectedSpellGroups.add(tier.group);
        nextTiers.push({
          ...tier,
          side: "prefix",
          ...(tier.ranges ? { ranges: clampedRanges } : {}),
        });
        continue;
      }

      nextTiers.push(tier);
    }

    if (affectedSpellGroups.size > 0) {
      for (const group of affectedSpellGroups) {
        const groupTiers = nextTiers
          .filter((t) => t.group === group)
          .sort((a, b) => getTierSortRoll(b) - getTierSortRoll(a) || a.tier - b.tier);
        groupTiers.forEach((t, idx) => {
          t.tier = idx + 1;
        });
      }
    }

    pool.tiers = nextTiers;
  }

  return pack;
}

function loadPack(dataPath?: string): IndexedPack {
  const filePath = resolveDataFile(dataPath);
  const cached = packCache.get(filePath);
  if (cached) return cached;

  const buf = readFileSync(/*turbopackIgnore: true*/ filePath);
  const jsonStr = filePath.endsWith(".gz") ? gunzipSync(buf).toString("utf8") : buf.toString("utf8");
  const raw = applyPoe2100PoolOverlay(JSON.parse(jsonStr) as BundledModPoolPack);
  const classKeys = Object.keys(raw.classes ?? {}).sort();
  const classByLower = new Map<string, string>();
  for (const cls of classKeys) {
    classByLower.set(cls.toLowerCase(), cls);
  }
  const baseByLower = new Map<string, string>();
  for (const [baseName, cls] of Object.entries(raw.baseClassByName ?? {})) {
    baseByLower.set(baseName.toLowerCase(), cls);
  }

  const indexed: IndexedPack = { raw, classKeys, classByLower, baseByLower };
  packCache.set(filePath, indexed);
  return indexed;
}

const IRREGULAR_SINGULAR: Record<string, string> = {
  foci: "focus",
  staves: "staff",
  quarterstaves: "quarterstaff",
  gloves: "glove",
  boots: "boot",
};

function singularize(s: string): string {
  const lower = s.trim().toLowerCase();
  if (IRREGULAR_SINGULAR[lower]) return IRREGULAR_SINGULAR[lower]!;
  if (lower.endsWith("staves")) return `${lower.slice(0, -6)}staff`;
  if (lower.endsWith("ves") && !lower.endsWith("gloves")) return `${lower.slice(0, -3)}f`;
  if (lower.endsWith("ies")) return `${lower.slice(0, -3)}y`;
  return lower.replace(/s$/, "");
}

function stripVariantSuffix(cls: string): string {
  return cls.replace(/\s*\([^)]*\)\s*$/, "").trim().toLowerCase();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWord(hay: string, word: string): boolean {
  return new RegExp(`(?:^|[^a-z0-9])${escapeRe(word)}(?:$|[^a-z0-9])`, "i").test(hay);
}

/**
 * Extracts PoE2 armor defense variant tag from player shorthand such as:
 * "ES Helmet" -> "(int)", "EV/ES Boots" -> "(dex/int)", "AR/ES Body Armour" -> "(str/int)".
 */
function detectDefenseVariant(q: string): string | null {
  // Strip "body armour"/"body armor" so "ES Body Armour" does not falsely trigger STR ("armour")
  const stripped = q.replace(/\bbody\s*armou?r(?:s)?\b/gi, " ");
  const hasStr = /(?:^|[^a-z])(?:ar|arm|armour|armor|str)(?:$|[^a-z])/i.test(stripped);
  const hasDex = /(?:^|[^a-z])(?:ev|eva|evasion|dex)(?:$|[^a-z])/i.test(stripped);
  const hasInt = /(?:^|[^a-z])(?:es|energy\s+shield|int)(?:$|[^a-z])/i.test(stripped);
  const parts: string[] = [];
  if (hasStr) parts.push("str");
  if (hasDex) parts.push("dex");
  if (hasInt) parts.push("int");
  if (parts.length === 0) return null;
  return `(${parts.join("/")})`;
}

/** PoE2 1.0.0 base item renames mapped back to pre-1.0 bundled base keys when needed. */
const RENAMED_BASE_ALIASES: Record<string, string> = {
  "bladed spear": "sword spear",
};

/**
 * Bidirectional Shield 3-way split aliases between pre-1.0 (`Shields (STR)`, `Shields (STR/INT)`, `Shields (STR/DEX)`)
 * and PoE2 1.0.0 (`Tower Shields`, `Crest Shields`, `Targes`).
 */
const SHIELD_SPLIT_ALIASES: Record<string, string> = {
  "tower shields": "shields (str)",
  "tower shield": "shields (str)",
  "shields (str)": "tower shields",
  "crest shields": "shields (str/int)",
  "crest shield": "shields (str/int)",
  "shields (str/int)": "crest shields",
  targes: "shields (str/dex)",
  targe: "shields (str/dex)",
  "shields (str/dex)": "targes",
};

function lookupClassWithShieldAlias(pack: IndexedPack, keyLower: string): ModPoolSpec | null {
  const exact = pack.classByLower.get(keyLower);
  if (exact) return pack.raw.classes[exact] ?? null;
  const alias = SHIELD_SPLIT_ALIASES[keyLower];
  if (alias) {
    const aliasCls = pack.classByLower.get(alias);
    if (aliasCls) return pack.raw.classes[aliasCls] ?? null;
  }
  return null;
}

/** Common player shorthand aliases for PoE2 base item classes. */
const PLAYER_CLASS_ALIASES: Array<[RegExp, string]> = [
  [/\b(?:tiara|circlet|crown)\b/i, "helmets (int)"],
  [/\bfocus\b|\bfoci\b/i, "foci"],
  [/\bquarterstaff\b|\bquarterstaves\b|\bqstaff\b/i, "quarterstaves"],
  [/\bcrossbow(?:s)?\b|\bxbow\b/i, "crossbows"],
  [/\bbody\s*armou?r(?:s)?\b|\bchest(?:\s*piece)?\b|\bvestment\b|\brobe\b|\bregalia\b|\bjacket\b|\bcoat\b|\bplate\b/i, "body armours"],
  [/\bhelmet(?:s)?\b|\bhelm(?:s)?\b|\bmask\b|\bhood\b|\bgreathelm\b/i, "helmets"],
  [/\bglove(?:s)?\b|\bgauntlet(?:s)?\b|\bbracer(?:s)?\b|\bwrap(?:s)?\b|\bmitt(?:s)?\b/i, "gloves"],
  [/\bboot(?:s)?\b|\bgreave(?:s)?\b|\bsandal(?:s)?\b|\bslipper(?:s)?\b|\bsabaton(?:s)?\b/i, "boots"],
  [/\btower\s+shield(?:s)?\b/i, "shields (str)"],
  [/\bcrest\s+shield(?:s)?\b/i, "shields (str/int)"],
  [/\btarge(?:s)?\b/i, "shields (str/dex)"],
  [/\bbuckler(?:s)?\b/i, "bucklers"],
  [/\bshield(?:s)?\b/i, "shields (str)"],
  [/\bsceptre(?:s)?\b|\bscepter(?:s)?\b/i, "sceptres"],
  [/\bwand(?:s)?\b/i, "wands"],
  [/\bstaff\b|\bstaves\b/i, "staves"],
  [/\bbow(?:s)?\b/i, "bows"],
  [/\bquiver(?:s)?\b/i, "quivers"],
  [/\bamulet(?:s)?\b/i, "amulets"],
  [/\bring(?:s)?\b/i, "rings"],
  [/\bbelt(?:s)?\b|\bsash\b/i, "belts"],
  [/\b(?:dagger(?:s)?|knife|knives|dirk|kris|cinquedea)\b/i, "daggers"],
  [/\bspear(?:s)?\b/i, "spears"],
  [/\b(?:two[\s-]?hand\s+sword(?:s)?|2h\s+sword(?:s)?|greatsword(?:s)?|greatblade(?:s)?|claymore(?:s)?|longsword(?:s)?)\b/i, "two hand swords"],
  [/\b(?:one[\s-]?hand\s+sword(?:s)?|1h\s+sword(?:s)?|shortsword(?:s)?|broadsword(?:s)?|cutlass(?:es)?|falchion(?:s)?|sword(?:s)?)\b/i, "one hand swords"],
  [/\bclaw(?:s)?\b/i, "claws"],
  [/\bflail(?:s)?\b/i, "flails"],
  [/\btrap(?:s)?\b/i, "traps"],
  [/\bwaystone(?:s)?\b/i, "waystones (high)"],
];

/**
 * Resolves a bundled PoE2 1.0 mod pool by item class, base name, or player shorthand
 * (e.g. `"Breach Ring"`, `"Siphoning Wand"`, `"Warmonger Bow"`, `"ES Helmet"`, `"EV/ES Boots"`, `"Focus"`).
 */
export function resolveBundledModPool(baseOrClass: string, dataPath?: string): ModPoolSpec | null {
  const rawQ = baseOrClass.trim().toLowerCase();
  if (!rawQ) return null;

  const pack = loadPack(dataPath);

  // 1. Exact case-insensitive class match (including bidirectional Shield 3-way split aliases)
  const exactPool = lookupClassWithShieldAlias(pack, rawQ);
  if (exactPool) return exactPool;

  // 2. Exact case-insensitive base item name match
  const exactBase = pack.baseByLower.get(rawQ);
  if (exactBase) {
    return pack.raw.classes[exactBase] ?? (exactBase === "Traps" ? { itemClass: "Traps", maxPrefixes: 3, maxSuffixes: 3, tiers: [] } : null);
  }

  // 2b. Strip deprecated EA / magic quality prefixes (e.g. "Expert Dualstring Bow", "Superior Breach Ring")
  const cleaned = rawQ
    .replace(/^(?:expert|advanced|exceptional|superior|corrupted|sanctified)\s+/i, "")
    .replace(/\s+of\s+.+$/i, "")
    .trim();
  if (cleaned && cleaned !== rawQ) {
    const cleanPool = lookupClassWithShieldAlias(pack, cleaned);
    if (cleanPool) return cleanPool;
    const cleanBase = pack.baseByLower.get(cleaned);
    if (cleanBase) {
      return pack.raw.classes[cleanBase] ?? (cleanBase === "Traps" ? { itemClass: "Traps", maxPrefixes: 3, maxSuffixes: 3, tiers: [] } : null);
    }
  }

  // 2b2. PoE2 1.0.0 base item renames (e.g. "Bladed Spear" <- "Sword Spear")
  const renamedTarget = RENAMED_BASE_ALIASES[cleaned || rawQ];
  if (renamedTarget) {
    const renamedCls = pack.baseByLower.get(renamedTarget);
    if (renamedCls) return pack.raw.classes[renamedCls] ?? null;
  }

  // 2c. Exact base item name contained as whole words inside magic item name (e.g. "Swift Intrepid Gloves of the Lynx")
  const basesByLen = [...pack.baseByLower.entries()].sort((a, b) => b[0].length - a[0].length);
  for (const [baseName, cls] of basesByLen) {
    if (baseName.length >= 6 && hasWord(rawQ, baseName)) {
      return pack.raw.classes[cls] ?? null;
    }
  }

  // 3. Defense-variant + armour class shorthand (e.g. "ES Helmet" -> "Helmets (INT)", "EV/ES Boots" -> "Boots (DEX/INT)")
  const defVariant = detectDefenseVariant(rawQ);

  // 4. Exact match ignoring plural/variant suffix
  const qSing = singularize(cleaned || rawQ);
  if (defVariant) {
    for (const cls of pack.classKeys) {
      const bare = stripVariantSuffix(cls);
      const bareSing = singularize(bare);
      if ((hasWord(rawQ, bare) || hasWord(rawQ, bareSing) || bareSing === qSing) && cls.toLowerCase().endsWith(defVariant)) {
        return pack.raw.classes[cls] ?? null;
      }
    }
    if (hasWord(rawQ, "shield") || hasWord(rawQ, "shields")) {
      const shieldPool = lookupClassWithShieldAlias(pack, `shields ${defVariant}`);
      if (shieldPool) return shieldPool;
    }
  }
  for (const cls of pack.classKeys) {
    const bare = stripVariantSuffix(cls);
    const bareSing = singularize(bare);
    if ((bare === rawQ || bareSing === qSing) && cls.toLowerCase().includes("(base)")) {
      return pack.raw.classes[cls] ?? null;
    }
  }
  for (const cls of pack.classKeys) {
    const bare = stripVariantSuffix(cls);
    const bareSing = singularize(bare);
    if (bare === rawQ || bareSing === qSing) {
      return pack.raw.classes[cls] ?? null;
    }
  }

  // 5. Player alias table (e.g. "Focus" -> "Foci", "Tiara" -> "Helmets (INT)", "ES Body Armour" -> "Body Armours (INT)")
  for (const [re, target] of PLAYER_CLASS_ALIASES) {
    if (!re.test(rawQ)) continue;
    if (defVariant && !target.includes("(")) {
      const withVariant = lookupClassWithShieldAlias(pack, `${target} ${defVariant}`);
      if (withVariant) return withVariant;
    }
    const direct = lookupClassWithShieldAlias(pack, target);
    if (direct) return direct;
    const baseVariant = pack.classByLower.get(`${target} (base)`);
    if (baseVariant) return pack.raw.classes[baseVariant] ?? null;
    const firstPrefix = pack.classKeys.find((k) => stripVariantSuffix(k) === target);
    if (firstPrefix) return pack.raw.classes[firstPrefix] ?? null;
  }

  // 6. Longest WORD-BOUNDARY match (prevents "Dualstring Bow" from matching "Rings"!)
  const byLenDesc = [...pack.classKeys].sort((a, b) => stripVariantSuffix(b).length - stripVariantSuffix(a).length);
  for (const cls of byLenDesc) {
    const bare = stripVariantSuffix(cls);
    const bareSing = singularize(bare);
    if (bareSing.length < 3) continue;
    if (hasWord(rawQ, bare) || hasWord(rawQ, bareSing)) {
      if (defVariant && cls.toLowerCase().endsWith(defVariant)) {
        return pack.raw.classes[cls] ?? null;
      }
      if (cls.toLowerCase().includes("(base)") || !pack.classByLower.has(`${bare} (base)`)) {
        return pack.raw.classes[cls] ?? null;
      }
    }
  }

  // 7. Provisional PoE2 1.0.0 Shadow Traps fallback when pre-1.0 pack has no Trap pool yet
  if (/\btrap(?:s)?\b/i.test(cleaned || rawQ)) {
    return {
      itemClass: "Traps",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [],
    };
  }

  return null;
}

/**
 * Lists all item class keys available in the bundled PoE2 1.0 mod-pool pack.
 */
export function listBundledModPoolClasses(dataPath?: string): string[] {
  return [...loadPack(dataPath).classKeys];
}
