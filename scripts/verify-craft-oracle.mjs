#!/usr/bin/env node
/**
 * Independent, clean-room PoE 2 (1.0.0c Conquerors of Wraeclast) Monte Carlo Crafting Oracle Simulator.
 *
 * Strictly zero-dependency Node 24+ ESM (uses only node:fs, node:zlib, node:path, node:url).
 * Has ZERO imports from src/crafting/ to prevent circular validation.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_MOD_POOLS_PATH = resolve(__dirname, "..", "data", "mod-pools-1.0.json.gz");

// ---------------------------------------------------------------------------
// Seeded PRNG (mulberry32)
// ---------------------------------------------------------------------------

/**
 * Deterministic 32-bit seeded PRNG returning floats in [0, 1).
 * @param {number} seed
 * @returns {() => number}
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Error types
// ---------------------------------------------------------------------------

export class IllegalActionError extends Error {
  /**
   * @param {string} message
   * @param {object} [details]
   */
  constructor(message, details = {}) {
    super(message);
    this.name = "IllegalActionError";
    this.details = details;
  }
}

export class InvariantViolationError extends Error {
  /**
   * @param {string} invariant
   * @param {string} message
   * @param {{ trace?: any[], prevItem?: any, nextItem?: any }} [context]
   */
  constructor(invariant, message, context = {}) {
    super(`[${invariant}] ${message}`);
    this.name = "InvariantViolationError";
    this.invariant = invariant;
    this.trace = context.trace ?? [];
    this.prevItem = context.prevItem ?? null;
    this.nextItem = context.nextItem ?? null;
  }
}

// ---------------------------------------------------------------------------
// Constants & PoE 2 1.0.0c Reference Tables
// ---------------------------------------------------------------------------

export const MIN_ILVL_BY_CURRENCY = {
  transmute: { standard: 1, greater: 44, perfect: 70 },
  augment: { standard: 1, greater: 44, perfect: 70 },
  regal: { standard: 1, greater: 35, perfect: 50 },
  alchemy: { standard: 1 },
  exalt: { standard: 1, greater: 35, perfect: 50 },
  chaos: { standard: 1, greater: 35, perfect: 50 },
  forgemark: { standard: 1, greater: 35, perfect: 50 },
  bloodvial: { standard: 65, bloodvial: 65 },
  desecrate: { preserved: 1, gnawed: 1, ancient: 40 },
};

/**
 * Catalyst name -> matching mod tag keys in mod-pools-1.0.json.gz / CoE mtypes.
 * Omen of Catalysing Exaltation scales matching tag weights by (1 + quality / 5)
 * (e.g. 20% = 5x, 40% = 9x, 50% hard cap = 11x) and consumes item quality to 0.
 */
export const CATALYST_TAGS = {
  adaptive: ["attribute"],
  carapace: ["armour", "evasion", "energy_shield", "defences"],
  chayula: ["chaos", "chaos_damage"],
  "chayula's": ["chaos", "chaos_damage"],
  esh: ["lightning"],
  "esh's": ["lightning"],
  flesh: ["life"],
  necrotic: ["minion"],
  neural: ["mana"],
  reaver: ["attack"],
  sibilant: ["caster"],
  skittering: ["speed"],
  tul: ["cold"],
  "tul's": ["cold"],
  "uul-netol": ["physical", "physical_damage"],
  "uul-netol's": ["physical", "physical_damage"],
  xoph: ["fire"],
  "xoph's": ["fire"],
};

/**
 * Exclusive Bloodforged suffix pool from Conquerors 1.0.0c Bloodvials
 * (Komaki, Eldra, Rithva, Sevira). Max 1 Bloodvial mark per item, suffix-only.
 */
export const BLOODFORGED_SUFFIX_POOL = [
  {
    id: "BloodforgedPurityOfIce",
    group: "BloodforgedSkillPurityOfIce",
    family: "BloodforgedSkill",
    name: "of Sevira",
    text: "Grants Skill: Purity of Ice",
    side: "suffix",
    reqIlvl: 65,
    tier: 1,
    weight: 1000,
    tags: ["cold", "aura"],
    clans: ["sevira", "eldra", "conquerors"],
    source: "bloodvial",
  },
  {
    id: "BloodforgedSpellslinger",
    group: "BloodforgedSkillSpellslinger",
    family: "BloodforgedSkill",
    name: "of Rithva",
    text: "Grants Skill: Spellslinger",
    side: "suffix",
    reqIlvl: 65,
    tier: 1,
    weight: 1000,
    tags: ["caster"],
    clans: ["rithva", "sevira", "conquerors"],
    source: "bloodvial",
  },
  {
    id: "BloodforgedCharmSlot",
    group: "BloodforgedExtraCharmSlot",
    family: "BloodforgedCharmSlot",
    name: "of Komaki",
    text: "+1 Charm Slot",
    side: "suffix",
    reqIlvl: 65,
    tier: 1,
    weight: 1000,
    tags: ["charm"],
    clans: ["komaki", "conquerors"],
    source: "bloodvial",
  },
  {
    id: "BloodforgedLifeLeech",
    group: "BloodforgedLifeLeech",
    family: "BloodforgedLeech",
    name: "of Eldra",
    text: "Leech 4% of Physical Damage as Life",
    side: "suffix",
    reqIlvl: 65,
    tier: 1,
    weight: 1000,
    tags: ["life", "physical"],
    clans: ["eldra", "conquerors"],
    source: "bloodvial",
  },
];

export const DEFAULT_PRICES_EX = {
  baseEx: 15,
  transmute: 0.05,
  greaterTransmute: 0.5,
  perfectTransmute: 5,
  augment: 0.05,
  greaterAugment: 0.5,
  perfectAugment: 5,
  regal: 0.25,
  greaterRegal: 2,
  perfectRegal: 15,
  alchemy: 1.42,
  exalt: 1.0,
  greaterExalt: 15.78,
  perfectExalt: 416.63,
  chaos: 11.79,
  greaterChaos: 32.24,
  perfectChaos: 401.59,
  annul: 53.46,
  fractureOrb: 220,
  sinistralExaltation: 9.44,
  dextralExaltation: 16.78,
  greaterExaltation: 8.3,
  catalysingExaltation: 24.57,
  sinistralAnnulment: 738.23,
  dextralAnnulment: 887.71,
  whittling: 696.69,
  sinistralErasure: 674.9,
  dextralErasure: 865.27,
  sinistralCrystallisation: 44.07,
  dextralCrystallisation: 76.57,
  sinistralNecromancy: 88.84,
  dextralNecromancy: 26.11,
  abyssalEchoes: 746.85,
  omenOfLight: 2560.47,
  essenceMagic: 3.16,
  essenceRare: 4.29,
  desecrate: 12.32,
  forgemark: 120,
  greaterForgemark: 260,
  perfectForgemark: 600,
  bloodvial: 110,
  upgradingForgemark: 45,
};

// ---------------------------------------------------------------------------
// Pool Loading (mod-pools-1.0.json.gz + optional --coe-data)
// ---------------------------------------------------------------------------

function normalizeTier(raw, defaultInfluence = "Base") {
  const influence = raw.influence ?? defaultInfluence;
  const families = Array.isArray(raw.families) ? raw.families : raw.family ? [raw.family] : [];
  return {
    id: String(raw.id),
    group: String(raw.group),
    groups: Array.isArray(raw.groups) ? raw.groups.map(String) : [String(raw.group)],
    family: families[0] ?? "",
    families,
    name: raw.name ?? String(raw.id),
    text: raw.text ?? raw.name ?? String(raw.id),
    side: raw.side,
    reqIlvl: Number(raw.reqIlvl ?? raw.ilvl ?? 1),
    tier: Number(raw.tier ?? 1),
    weight: Number(raw.weight ?? 0),
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    influence,
    weightKnown: raw.weightKnown !== false && influence !== "Desecrated",
    ranges: Array.isArray(raw.ranges) ? raw.ranges : [],
  };
}

function loadRawJsonMaybeGzip(filePath, stripPrefix = null) {
  const buf = readFileSync(filePath);
  const text = filePath.endsWith(".gz") ? gunzipSync(buf).toString("utf8") : buf.toString("utf8");
  if (stripPrefix && text.startsWith(stripPrefix)) {
    return JSON.parse(text.slice(stripPrefix.length).replace(/;\s*$/, ""));
  }
  return JSON.parse(text);
}

function parseCoeDataset(raw) {
  const poecd = raw.poecd ?? raw;
  const poecl = raw.poecl ?? {};
  if (!poecd?.bases?.seq || !poecd?.modifiers?.seq || !poecd?.basemods || !poecd?.tiers) {
    throw new Error("Invalid Craft of Exile dataset: missing bases/modifiers/basemods/tiers");
  }
  const mtypeById = new Map((poecd.mtypes?.seq ?? []).map((m) => [String(m.id_mtype), m.name_mtype]));
  const modById = new Map(poecd.modifiers.seq.map((m) => [String(m.id_modifier), m]));
  const classes = {};

  for (const base of poecd.bases.seq) {
    const baseId = String(base.id_base);
    const itemClass = base.name_base;
    const modIds = poecd.basemods[baseId] ?? [];
    const buckets = new Map();

    for (const mid of modIds) {
      const mod = modById.get(String(mid));
      if (!mod) continue;
      if (mod.ubt) continue;
      if (mod.affix !== "prefix" && mod.affix !== "suffix") continue;
      const mgroupId = String(mod.id_mgroup);
      if (mgroupId !== "1" && mgroupId !== "10") continue;
      const influence = mgroupId === "10" ? "Desecrated" : "Base";
      const rawTiers = poecd.tiers[String(mid)]?.[baseId] ?? [];
      let groups = [];
      try {
        groups = JSON.parse(mod.modgroups || "[]").map(String);
      } catch {
        groups = [String(mod.id_modifier)];
      }
      if (groups.length === 0) groups = [String(mod.id_modifier)];
      const tags = (mod.mtypes || "")
        .split("|")
        .filter(Boolean)
        .map((id) => (mtypeById.get(id) || id).toLowerCase());

      const bucketKey = `${influence}:${groups.join(",")}:${mod.affix}:${mod.id_modifier}`;
      const list = [];
      for (const t of rawTiers) {
        const w = Number(t.weighting);
        if (!Number.isFinite(w) || w <= 0) continue;
        list.push({
          id: `${mod.id_modifier}_${t.ilvl}`,
          group: groups[0],
          groups,
          family: mod.name_modifier,
          families: [mod.name_modifier],
          name: mod.name_modifier,
          text: mod.name_modifier,
          side: mod.affix,
          reqIlvl: Number(t.ilvl) || 1,
          tier: 0,
          weight: w,
          tags,
          influence,
          weightKnown: influence === "Base",
          ranges: [],
        });
      }
      if (list.length > 0) {
        list.sort((a, b) => b.reqIlvl - a.reqIlvl);
        buckets.set(
          bucketKey,
          list.map((t, i) => ({ ...t, tier: i + 1 })),
        );
      }
    }

    const allTiers = [...buckets.values()].flat();
    if (allTiers.length === 0) continue;
    const baseTiers = allTiers.filter((t) => t.influence === "Base");
    const desecratedTiers = allTiers.filter((t) => t.influence === "Desecrated");
    const influenceTiers = {};
    for (const t of allTiers) {
      if (t.influence === "Base" || t.influence === "Desecrated") continue;
      if (!influenceTiers[t.influence]) influenceTiers[t.influence] = [];
      influenceTiers[t.influence].push(t);
    }
    const isJewel = /jewel/i.test(itemClass);
    const maxP = isJewel ? 2 : 3;
    const maxS = isJewel ? 2 : 3;
    classes[itemClass] = {
      itemClass,
      maxPrefixes: maxP,
      maxSuffixes: maxS,
      baseTiers,
      desecratedTiers,
      influenceTiers,
      allTiers,
      tiersById: new Map(allTiers.map((t) => [t.id, t])),
    };
  }

  const baseClassByName = {};
  for (const bi of poecd.bitems?.seq ?? []) {
    const base = poecd.bases.seq[poecd.bases.ind?.[bi.id_base]];
    const clsName = base?.name_base ?? poecl.base?.[bi.id_base];
    if (bi.name_bitem && clsName && classes[clsName]) {
      baseClassByName[bi.name_bitem] = clsName;
    }
  }

  return {
    source: "Craft of Exile dataset",
    patch: "1.0.0",
    classes,
    baseClassByName,
  };
}

/**
 * Loads raw PoE 2 1.0 mod pools directly from data/mod-pools-1.0.json.gz (or --coe-data).
 * @param {{ dataPath?: string, coeDataPath?: string }} [options]
 */
export function createOraclePool(options = {}) {
  let rawPool;
  if (options.coeDataPath) {
    const coeRaw = loadRawJsonMaybeGzip(options.coeDataPath, "coedata=");
    rawPool = parseCoeDataset(coeRaw);
  } else {
    const path = options.dataPath ?? DEFAULT_MOD_POOLS_PATH;
    const json = loadRawJsonMaybeGzip(path);
    const classes = {};
    for (const [clsName, cls] of Object.entries(json.classes ?? {})) {
      const allTiers = (cls.tiers ?? []).map((t) => normalizeTier(t));
      const baseTiers = allTiers.filter((t) => t.influence === "Base");
      const desecratedTiers = allTiers.filter((t) => t.influence === "Desecrated");
      const influenceTiers = {};
      for (const t of allTiers) {
        if (t.influence === "Base" || t.influence === "Desecrated") continue;
        if (!influenceTiers[t.influence]) influenceTiers[t.influence] = [];
        influenceTiers[t.influence].push(t);
      }
      classes[clsName] = {
        itemClass: cls.itemClass ?? clsName,
        maxPrefixes: Number(cls.maxPrefixes ?? 3),
        maxSuffixes: Number(cls.maxSuffixes ?? 3),
        baseTiers,
        desecratedTiers,
        influenceTiers,
        allTiers,
        tiersById: new Map(allTiers.map((t) => [t.id, t])),
      };
    }
    rawPool = {
      source: json.source ?? path,
      patch: json.patch ?? "1.0",
      classes,
      baseClassByName: json.baseClassByName ?? {},
    };
  }

  const lowerClassIndex = new Map(
    Object.keys(rawPool.classes).map((k) => [k.toLowerCase(), k]),
  );
  const lowerBaseIndex = new Map(
    Object.entries(rawPool.baseClassByName).map(([b, c]) => [b.toLowerCase(), c]),
  );

  function resolveClassName(nameOrBase) {
    if (!nameOrBase) throw new Error("Missing itemClass / baseName");
    const q = String(nameOrBase).trim();
    if (rawPool.classes[q]) return q;
    if (rawPool.baseClassByName[q]) return rawPool.baseClassByName[q];
    const ql = q.toLowerCase();
    if (lowerClassIndex.has(ql)) return lowerClassIndex.get(ql);
    if (lowerBaseIndex.has(ql)) return lowerBaseIndex.get(ql);
    // Singular / plural normalization (e.g. "Ring" <-> "Rings", "Helmets (STR)" <-> "Helmet (STR)")
    const plural = ql.endsWith("y") ? `${ql.slice(0, -1)}ies` : `${ql}s`;
    if (lowerClassIndex.has(plural)) return lowerClassIndex.get(plural);
    const singular = ql.endsWith("ies") ? `${ql.slice(0, -3)}y` : ql.endsWith("s") ? ql.slice(0, -1) : ql;
    if (lowerClassIndex.has(singular)) return lowerClassIndex.get(singular);
    const parenMatch = ql.match(/^(.+?)\s*(\(.+\))$/);
    if (parenMatch) {
      const [, head, paren] = parenMatch;
      const headSing = head.endsWith("s") ? `${head.slice(0, -1)} ${paren}` : `${head}s ${paren}`;
      if (lowerClassIndex.has(headSing)) return lowerClassIndex.get(headSing);
    }
    throw new Error(`Unknown itemClass or baseName "${nameOrBase}"`);
  }

  function getClass(nameOrBase) {
    const clsName = resolveClassName(nameOrBase);
    return rawPool.classes[clsName];
  }

  function summary() {
    let baseTierCount = 0;
    let desecratedTierCount = 0;
    for (const c of Object.values(rawPool.classes)) {
      baseTierCount += c.baseTiers.length;
      desecratedTierCount += c.desecratedTiers.length;
    }
    return {
      source: rawPool.source,
      patch: rawPool.patch,
      classCount: Object.keys(rawPool.classes).length,
      baseTierCount,
      desecratedTierCount,
      baseCount: Object.keys(rawPool.baseClassByName).length,
    };
  }

  return {
    ...rawPool,
    resolveClassName,
    getClass,
    summary,
  };
}

// ---------------------------------------------------------------------------
// Item State Helpers & Hard Invariants
// ---------------------------------------------------------------------------

export function cloneItem(item) {
  return {
    ...item,
    mods: (item.mods ?? []).map((m) => ({
      ...m,
      tags: m.tags ? [...m.tags] : undefined,
      groups: m.groups ? [...m.groups] : undefined,
      markedForReforge: m.markedForReforge ? { ...m.markedForReforge } : undefined,
    })),
  };
}

/**
 * Constructs a clean PoE 2 1.0 item state with canonical defaults.
 * @param {object} spec
 */
export function createItem(spec) {
  const maxQuality = spec.maxQuality ?? (/breach ring/i.test(spec.baseName || "") ? 40 : 20);
  return cloneItem({
    itemClass: spec.itemClass,
    baseName: spec.baseName ?? null,
    ilvl: spec.ilvl ?? 82,
    rarity: spec.rarity ?? "normal",
    quality: spec.quality ?? 0,
    maxQuality,
    corrupted: Boolean(spec.corrupted),
    reforgedOnce: Boolean(spec.reforgedOnce),
    serleTriumph: Boolean(spec.serleTriumph),
    astridCreativity: Boolean(spec.astridCreativity),
    mods: (spec.mods ?? []).map((m, idx) => ({
      id: m.id ?? `custom_${idx}`,
      group: String(m.group ?? m.id ?? `group_${idx}`),
      groups: m.groups ? m.groups.map(String) : [String(m.group ?? m.id ?? `group_${idx}`)],
      family: m.family ?? "",
      side: m.side,
      tier: Number(m.tier ?? 1),
      reqIlvl: Number(m.reqIlvl ?? m.ilvl ?? 1),
      text: m.text ?? m.id ?? "",
      tags: Array.isArray(m.tags) ? [...m.tags] : [],
      source: m.source ?? "base",
      fractured: Boolean(m.fractured),
      ...(m.markedForReforge ? { markedForReforge: { ...m.markedForReforge } } : {}),
    })),
  });
}

export function getAffixCaps(item, poolClass = null) {
  if (item.rarity === "normal") return { maxP: 0, maxS: 0 };
  if (item.rarity === "magic") return { maxP: 1, maxS: 1 };
  const baseP = poolClass?.maxPrefixes ?? 3;
  const baseS = poolClass?.maxSuffixes ?? 3;
  return {
    maxP: baseP,
    maxS: baseS + (item.serleTriumph ? 1 : 0),
  };
}

function getModGroups(mod) {
  return mod.groups && mod.groups.length > 0 ? mod.groups : [String(mod.group)];
}

function getUsedGroups(mods) {
  const used = new Set();
  for (const m of mods) {
    for (const g of getModGroups(m)) used.add(String(g));
  }
  return used;
}

function countSides(mods) {
  let prefixes = 0;
  let suffixes = 0;
  for (const m of mods) {
    if (m.side === "prefix") prefixes++;
    else if (m.side === "suffix") suffixes++;
  }
  return { prefixes, suffixes };
}

/**
 * Asserts all hard PoE 2 1.0.0c crafting invariants after every single orb step.
 * Throws InvariantViolationError with full step trace if violated.
 */
export function assertInvariants(prevItem, nextItem, poolClass, trace = [], actionType = "") {
  const fail = (invariant, msg) => {
    throw new InvariantViolationError(invariant, msg, { trace, prevItem, nextItem });
  };

  if (prevItem?.corrupted) {
    fail("NO_CORRUPTED_EDIT", `Executed action "${actionType}" on already corrupted item`);
  }

  const { maxP, maxS } = getAffixCaps(nextItem, poolClass);
  const { prefixes, suffixes } = countSides(nextItem.mods);
  if (prefixes > maxP || suffixes > maxS) {
    fail("AFFIX_CAPS", `Affix cap exceeded (${prefixes}P/${suffixes}S > ${maxP}P/${maxS}S for ${nextItem.rarity})`);
  }

  const seenGroups = new Set();
  let bloodvialCount = 0;
  for (const m of nextItem.mods) {
    if (m.side !== "prefix" && m.side !== "suffix") {
      fail("VALID_SIDE", `Mod ${m.id} has invalid side "${m.side}"`);
    }
    for (const g of getModGroups(m)) {
      if (seenGroups.has(g)) {
        fail("NO_DUPLICATE_GROUP", `Duplicate mod group "${g}" on item (mod ${m.id})`);
      }
      seenGroups.add(g);
    }
    if (m.source === "desecrated" && m.fractured) {
      fail("NO_FRACTURED_DESECRATED", `Desecrated mod ${m.id} is marked fractured`);
    }
    if (m.markedForReforge?.kind === "bloodvial" || m.source === "bloodvial") {
      bloodvialCount++;
      if (m.side !== "suffix") {
        fail("BLOODVIAL_SUFFIX_ONLY", `Bloodvial mark/mod ${m.id} found on ${m.side} (suffix-only)`);
      }
    }
  }
  if (bloodvialCount > 1) {
    fail("BLOODVIAL_MAX_ONE", `Found ${bloodvialCount} Bloodvial marks/mods on item (max 1)`);
  }

  if (prevItem) {
    if (prevItem.reforgedOnce && !nextItem.reforgedOnce) {
      fail("REFORGE_MONOTONIC", "reforgedOnce reverted from true to false");
    }
    const prevFractured = prevItem.mods.filter((m) => m.fractured);
    for (const pf of prevFractured) {
      const stillPresent = nextItem.mods.find(
        (m) =>
          m.fractured &&
          m.id === pf.id &&
          m.group === pf.group &&
          m.side === pf.side &&
          m.reqIlvl === pf.reqIlvl &&
          m.source === pf.source,
      );
      if (!stillPresent) {
        fail("FRACTURED_IMMUTABLE", `Fractured mod ${pf.id} (${pf.group}) was removed or altered`);
      }
    }
    if (
      ["apply_forgemark", "apply_bloodvial", "apply_upgrading_forgemark", "execute_reforge"].includes(actionType) &&
      prevItem.reforgedOnce
    ) {
      fail("NO_SECOND_REFORGE", `Reforge action "${actionType}" succeeded after reforgedOnce === true`);
    }
  }
}

// ---------------------------------------------------------------------------
// Weighted Mod Rolling Helpers
// ---------------------------------------------------------------------------

function resolveCatalystTags(catalyst) {
  if (!catalyst) return [];
  const key = String(catalyst).toLowerCase().replace(/\s+catalyst$/i, "").trim();
  if (CATALYST_TAGS[key]) return CATALYST_TAGS[key];
  return [key];
}

function isTierGroupFree(tier, usedGroups) {
  for (const g of getModGroups(tier)) {
    if (usedGroups.has(String(g))) return false;
  }
  return true;
}

function rollWeighted(entries, rng) {
  let total = 0;
  for (const e of entries) total += e.effectiveWeight;
  if (total <= 0) return null;
  let r = rng() * total;
  for (const e of entries) {
    r -= e.effectiveWeight;
    if (r <= 0) return e;
  }
  return entries[entries.length - 1];
}

function makeItemModFromTier(tier, source = "base", fractured = false) {
  return {
    id: tier.id,
    group: tier.group,
    groups: [...getModGroups(tier)],
    family: tier.family ?? "",
    side: tier.side,
    tier: tier.tier,
    reqIlvl: tier.reqIlvl,
    text: tier.text,
    tags: [...(tier.tags ?? [])],
    source,
    fractured,
  };
}

function rollBaseMod(item, cls, rng, opts = {}) {
  const minIlvl = opts.minIlvl ?? 1;
  const maxIlvl = opts.maxIlvl ?? item.ilvl;
  const forcedSide = opts.side ?? null;
  const { maxP, maxS } = getAffixCaps(item, cls);
  const { prefixes, suffixes } = countSides(item.mods);
  const openP = prefixes < maxP;
  const openS = suffixes < maxS;

  if (forcedSide === "prefix" && !openP) return null;
  if (forcedSide === "suffix" && !openS) return null;
  if (!openP && !openS) return null;

  const usedGroups = getUsedGroups(item.mods);
  const catTags = opts.catalystTags ?? [];
  const catMult = opts.catalystMultiplier ?? 1;

  const candidates = [];
  for (const t of cls.baseTiers) {
    if (t.weight <= 0) continue;
    if (t.reqIlvl > maxIlvl || t.reqIlvl < minIlvl) continue;
    if (forcedSide && t.side !== forcedSide) continue;
    if (t.side === "prefix" && !openP) continue;
    if (t.side === "suffix" && !openS) continue;
    if (!isTierGroupFree(t, usedGroups)) continue;
    let w = t.weight;
    if (catMult > 1 && catTags.length > 0 && t.tags.some((tg) => catTags.includes(tg))) {
      w *= catMult;
    }
    candidates.push({ tier: t, effectiveWeight: w });
  }

  const picked = rollWeighted(candidates, rng);
  return picked ? makeItemModFromTier(picked.tier, opts.source ?? "base", Boolean(opts.fractured)) : null;
}

// ---------------------------------------------------------------------------
// Omen Validation & Action Execution
// ---------------------------------------------------------------------------

const OMEN_ALLOWED_ACTIONS = {
  sinistral_exaltation: ["exalt"],
  dextral_exaltation: ["exalt"],
  greater_exaltation: ["exalt"],
  catalysing_exaltation: ["exalt"],
  sinistral_annulment: ["annul"],
  dextral_annulment: ["annul"],
  omen_of_light: ["annul"],
  whittling: ["chaos"],
  sinistral_erasure: ["chaos"],
  dextral_erasure: ["chaos"],
  sinistral_crystallisation: ["essence_rare_replace"],
  dextral_crystallisation: ["essence_rare_replace"],
  sinistral_necromancy: ["desecrate"],
  dextral_necromancy: ["desecrate"],
  abyssal_echoes: ["desecrate"],
};

function normalizeOmens(action) {
  const raw = Array.isArray(action.omens)
    ? action.omens
    : action.omen
      ? [action.omen]
      : [];
  const omens = [...new Set(raw.map((o) => String(o).toLowerCase()))];
  for (const o of omens) {
    const allowed = OMEN_ALLOWED_ACTIONS[o];
    if (!allowed) throw new IllegalActionError(`Unknown omen "${o}"`);
    if (!allowed.includes(action.type)) {
      throw new IllegalActionError(`Omen "${o}" cannot be used with "${action.type}"`);
    }
  }
  const hasLeft = omens.some((o) => o.startsWith("sinistral_"));
  const hasRight = omens.some((o) => o.startsWith("dextral_"));
  if (hasLeft && hasRight) {
    throw new IllegalActionError("Cannot combine Sinistral and Dextral omens on the same orb");
  }
  if (omens.includes("omen_of_light") && (hasLeft || hasRight)) {
    throw new IllegalActionError("Cannot combine Omen of Light with directional Annulment omens");
  }
  return omens;
}

function pickRandom(arr, rng) {
  return arr[Math.floor(rng() * arr.length)];
}

function findModIndexByTarget(mods, action) {
  if (typeof action.modIndex === "number") {
    return action.modIndex >= 0 && action.modIndex < mods.length ? action.modIndex : -1;
  }
  if (action.modId) {
    return mods.findIndex((m) => m.id === action.modId);
  }
  if (typeof action.predicate === "function") {
    return mods.findIndex(action.predicate);
  }
  return mods.findIndex((m) => !m.fractured && m.source !== "desecrated" && !m.markedForReforge);
}

/**
 * Executes a single crafting step (orb + optional omens, essence, desecrate, or Conquerors reforge)
 * on a PoE 2 1.0 item, asserting all hard invariants afterward.
 *
 * @param {object} item
 * @param {object} action
 * @param {object} pool
 * @param {() => number} [rng]
 * @param {any[]} [trace]
 * @returns {{ item: object, event: object }}
 */
export function applyAction(item, action, pool, rng = mulberry32(1), trace = []) {
  if (!action || !action.type) {
    throw new IllegalActionError("Missing action.type");
  }
  if (item.corrupted) {
    throw new IllegalActionError("Cannot modify a corrupted item", { action });
  }

  const cls = pool.getClass(item.itemClass);
  const omens = normalizeOmens(action);
  const next = cloneItem(item);
  const event = { type: action.type, omens, added: [], removed: [], details: {} };

  switch (action.type) {
    case "transmute": {
      if (next.rarity !== "normal" || next.mods.length > 0) {
        throw new IllegalActionError(`transmute requires a Normal item with 0 mods (got ${next.rarity}, ${next.mods.length} mods)`);
      }
      const tier = action.tier ?? "standard";
      const minIlvl = action.minIlvl ?? MIN_ILVL_BY_CURRENCY.transmute[tier];
      if (!minIlvl) throw new IllegalActionError(`Invalid transmute tier "${tier}"`);
      next.rarity = "magic";
      const count =
        action.modCount === "1-2"
          ? rng() < 0.5
            ? 1
            : 2
          : Math.min(2, Math.max(1, Number(action.modCount ?? 1)));
      for (let i = 0; i < count; i++) {
        const added = rollBaseMod(next, cls, rng, { minIlvl });
        if (!added) throw new IllegalActionError("No eligible mod to roll on transmute");
        next.mods.push(added);
        event.added.push(added);
      }
      break;
    }

    case "augment": {
      if (next.rarity !== "magic") {
        throw new IllegalActionError(`augment requires Magic rarity (got ${next.rarity})`);
      }
      const { maxP, maxS } = getAffixCaps(next, cls);
      const { prefixes, suffixes } = countSides(next.mods);
      if (prefixes >= maxP && suffixes >= maxS) {
        throw new IllegalActionError("Magic item has no open affix slots for augment");
      }
      const tier = action.tier ?? "standard";
      const minIlvl = action.minIlvl ?? MIN_ILVL_BY_CURRENCY.augment[tier];
      if (!minIlvl) throw new IllegalActionError(`Invalid augment tier "${tier}"`);
      const added = rollBaseMod(next, cls, rng, { minIlvl });
      if (!added) throw new IllegalActionError("No eligible mod to roll on augment");
      next.mods.push(added);
      event.added.push(added);
      break;
    }

    case "regal": {
      if (next.rarity !== "magic") {
        throw new IllegalActionError(`regal requires Magic rarity (got ${next.rarity})`);
      }
      const tier = action.tier ?? "standard";
      const minIlvl = action.minIlvl ?? MIN_ILVL_BY_CURRENCY.regal[tier];
      if (!minIlvl) throw new IllegalActionError(`Invalid regal tier "${tier}"`);
      next.rarity = "rare";
      const added = rollBaseMod(next, cls, rng, { minIlvl });
      if (!added) throw new IllegalActionError("No eligible mod to roll on regal");
      next.mods.push(added);
      event.added.push(added);
      break;
    }

    case "alchemy": {
      if (next.rarity !== "normal" || next.mods.length > 0) {
        throw new IllegalActionError(`alchemy requires Normal item with 0 mods (got ${next.rarity})`);
      }
      const minIlvl = action.minIlvl ?? 1;
      next.rarity = "rare";
      const count = action.modCount ?? 4;
      for (let i = 0; i < count; i++) {
        const added = rollBaseMod(next, cls, rng, { minIlvl });
        if (!added) break;
        next.mods.push(added);
        event.added.push(added);
      }
      if (event.added.length === 0) throw new IllegalActionError("No eligible mod to roll on alchemy");
      break;
    }

    case "exalt": {
      if (next.rarity !== "rare") {
        throw new IllegalActionError(`exalt requires Rare rarity (got ${next.rarity})`);
      }
      const tier = action.tier ?? "standard";
      const minIlvl = action.minIlvl ?? MIN_ILVL_BY_CURRENCY.exalt[tier];
      if (!minIlvl) throw new IllegalActionError(`Invalid exalt tier "${tier}"`);

      const forcedSide = omens.includes("sinistral_exaltation")
        ? "prefix"
        : omens.includes("dextral_exaltation")
          ? "suffix"
          : null;
      const { maxP, maxS } = getAffixCaps(next, cls);
      const { prefixes, suffixes } = countSides(next.mods);

      if (forcedSide === "prefix" && prefixes >= maxP) {
        throw new IllegalActionError(`No open prefix slots for Sinistral Exaltation (${prefixes}/${maxP})`);
      }
      if (forcedSide === "suffix" && suffixes >= maxS) {
        throw new IllegalActionError(`No open suffix slots for Dextral Exaltation (${suffixes}/${maxS})`);
      }
      if (prefixes >= maxP && suffixes >= maxS) {
        throw new IllegalActionError(`No open affix slots on Rare (${prefixes}P/${suffixes}S, cap ${maxP}P/${maxS}S)`);
      }

      let catTags = [];
      let catMult = 1;
      if (omens.includes("catalysing_exaltation")) {
        const effectiveQuality = Math.min(Number(next.quality ?? 0), Number(next.maxQuality ?? 20), 50);
        if (action.catalystMultiplier != null) {
          catMult = Number(action.catalystMultiplier);
        } else {
          if (effectiveQuality <= 0) {
            throw new IllegalActionError("Omen of Catalysing Exaltation requires item quality > 0");
          }
          if (!action.catalyst && !action.catalystTags) {
            throw new IllegalActionError("Omen of Catalysing Exaltation requires catalyst or catalystTags");
          }
          // PoE 2 live scaling: 20% = 5x, 40% = 9x, 50% = 11x -> (1 + quality / 5)
          catMult = 1 + effectiveQuality / 5;
        }
        catTags = action.catalystTags ?? resolveCatalystTags(action.catalyst);
        event.details.catalystMultiplier = catMult;
        event.details.consumedQuality = next.quality;
        next.quality = 0;
      }

      const slamCount = omens.includes("greater_exaltation") ? 2 : 1;
      for (let i = 0; i < slamCount; i++) {
        const curCounts = countSides(next.mods);
        const sideAvail =
          forcedSide === "prefix"
            ? curCounts.prefixes < maxP
            : forcedSide === "suffix"
              ? curCounts.suffixes < maxS
              : curCounts.prefixes < maxP || curCounts.suffixes < maxS;
        if (!sideAvail) break;
        const added = rollBaseMod(next, cls, rng, {
          minIlvl,
          side: forcedSide,
          catalystTags: catTags,
          catalystMultiplier: catMult,
        });
        if (!added) {
          if (i === 0) throw new IllegalActionError("No eligible mod to roll on exalt");
          break;
        }
        next.mods.push(added);
        event.added.push(added);
      }
      break;
    }

    case "chaos": {
      if (next.rarity !== "rare") {
        throw new IllegalActionError(`chaos requires Rare rarity (got ${next.rarity})`);
      }
      const tier = action.tier ?? "standard";
      const minIlvl = action.minIlvl ?? MIN_ILVL_BY_CURRENCY.chaos[tier];
      if (!minIlvl) throw new IllegalActionError(`Invalid chaos tier "${tier}"`);

      let candidates = next.mods.filter((m) => !m.fractured);
      if (omens.includes("sinistral_erasure")) {
        candidates = candidates.filter((m) => m.side === "prefix");
      } else if (omens.includes("dextral_erasure")) {
        candidates = candidates.filter((m) => m.side === "suffix");
      }
      if (candidates.length === 0) {
        throw new IllegalActionError("No eligible non-fractured mod for Chaos Orb to remove");
      }

      let toRemove;
      if (omens.includes("whittling")) {
        const minReq = Math.min(...candidates.map((m) => m.reqIlvl));
        const tied = candidates.filter((m) => m.reqIlvl === minReq);
        toRemove = pickRandom(tied, rng);
        event.details.whittledReqIlvl = minReq;
      } else {
        toRemove = pickRandom(candidates, rng);
      }

      next.mods = next.mods.filter((m) => m !== toRemove);
      event.removed.push(toRemove);

      const added = rollBaseMod(next, cls, rng, { minIlvl });
      if (!added) throw new IllegalActionError("No eligible mod to roll after Chaos removal");
      next.mods.push(added);
      event.added.push(added);
      break;
    }

    case "annul": {
      if (next.rarity !== "magic" && next.rarity !== "rare") {
        throw new IllegalActionError(`annul requires Magic or Rare rarity (got ${next.rarity})`);
      }
      let candidates = next.mods.filter((m) => !m.fractured);
      if (omens.includes("omen_of_light")) {
        candidates = candidates.filter((m) => m.source === "desecrated");
        if (candidates.length === 0) {
          throw new IllegalActionError("Omen of Light requires at least 1 Desecrated mod");
        }
      } else if (omens.includes("sinistral_annulment")) {
        candidates = candidates.filter((m) => m.side === "prefix");
        if (candidates.length === 0) {
          throw new IllegalActionError("Sinistral Annulment requires at least 1 non-fractured prefix");
        }
      } else if (omens.includes("dextral_annulment")) {
        candidates = candidates.filter((m) => m.side === "suffix");
        if (candidates.length === 0) {
          throw new IllegalActionError("Dextral Annulment requires at least 1 non-fractured suffix");
        }
      } else if (candidates.length === 0) {
        throw new IllegalActionError("No non-fractured mod to remove on Annulment");
      }

      const toRemove = pickRandom(candidates, rng);
      next.mods = next.mods.filter((m) => m !== toRemove);
      event.removed.push(toRemove);
      break;
    }

    case "fracture_orb": {
      if (next.rarity !== "rare") {
        throw new IllegalActionError(`fracture_orb requires Rare rarity (got ${next.rarity})`);
      }
      if (next.mods.some((m) => m.fractured)) {
        throw new IllegalActionError("fracture_orb cannot be used when a fractured mod already exists");
      }
      const eligible = next.mods.filter((m) => !m.fractured && m.source !== "desecrated");
      if (eligible.length < 4) {
        throw new IllegalActionError(
          `fracture_orb requires >= 4 non-fractured, non-Desecrated mods (found ${eligible.length})`,
        );
      }
      const chosen = pickRandom(eligible, rng);
      chosen.fractured = true;
      event.details.fracturedMod = chosen;
      break;
    }

    case "essence_magic_to_rare": {
      if (next.rarity !== "magic") {
        throw new IllegalActionError(`essence_magic_to_rare requires Magic rarity (got ${next.rarity})`);
      }
      const outcomes = resolveEssenceOutcomes(action, next, cls, { isRareReplace: false });
      if (outcomes.length === 0) {
        throw new IllegalActionError("Essence cannot add any spawnable non-colliding mod to this Magic item");
      }
      const chosen = pickEssenceOutcome(outcomes, rng);
      next.rarity = "rare";
      const added = makeItemModFromTier(chosen, "essence", Boolean(action.fractured));
      next.mods.push(added);
      event.added.push(added);
      event.details.hitProb = action.hitProb ?? 1 / outcomes.length;
      break;
    }

    case "essence_rare_replace": {
      if (next.rarity !== "rare") {
        throw new IllegalActionError(`essence_rare_replace requires Rare rarity (got ${next.rarity})`);
      }
      const nonFrac = next.mods.filter((m) => !m.fractured);
      if (nonFrac.length === 0) {
        throw new IllegalActionError("essence_rare_replace requires >= 1 non-fractured mod");
      }
      let removePool = nonFrac;
      if (omens.includes("sinistral_crystallisation")) {
        removePool = removePool.filter((m) => m.side === "prefix");
      } else if (omens.includes("dextral_crystallisation")) {
        removePool = removePool.filter((m) => m.side === "suffix");
      }
      if (removePool.length === 0) {
        throw new IllegalActionError("No eligible non-fractured mod matching Crystallisation omen");
      }

      // Filter removal choices that allow the guaranteed essence mod to legally fit without exceeding caps or colliding groups
      const legalPairs = [];
      for (const rm of removePool) {
        const tempItem = { ...next, mods: next.mods.filter((m) => m !== rm) };
        const outcomes = resolveEssenceOutcomes(action, tempItem, cls, { isRareReplace: true });
        if (outcomes.length > 0) {
          legalPairs.push({ rm, outcomes });
        }
      }
      if (legalPairs.length === 0) {
        throw new IllegalActionError("Essence guaranteed mod cannot fit or collides with kept/fractured groups");
      }

      const pair = pickRandom(legalPairs, rng);
      next.mods = next.mods.filter((m) => m !== pair.rm);
      event.removed.push(pair.rm);

      const chosen = pickEssenceOutcome(pair.outcomes, rng);
      const added = makeItemModFromTier(chosen, "essence", Boolean(action.fractured));
      next.mods.push(added);
      event.added.push(added);
      break;
    }

    case "desecrate": {
      if (next.rarity !== "rare") {
        throw new IllegalActionError(`desecrate requires Rare rarity (got ${next.rarity})`);
      }
      const boneTier = action.boneTier ?? "preserved";
      const minIlvl = action.minIlvl ?? MIN_ILVL_BY_CURRENCY.desecrate[boneTier] ?? 1;
      const maxItemIlvl = boneTier === "gnawed" ? 64 : Infinity;
      if (next.ilvl > maxItemIlvl) {
        throw new IllegalActionError(`Gnawed bone cannot be used on ilvl ${next.ilvl} (> 64)`);
      }

      const forcedSide = omens.includes("sinistral_necromancy")
        ? "prefix"
        : omens.includes("dextral_necromancy")
          ? "suffix"
          : null;
      const { maxP, maxS } = getAffixCaps(next, cls);
      const { prefixes, suffixes } = countSides(next.mods);
      const openP = prefixes < maxP;
      const openS = suffixes < maxS;

      if (forcedSide === "prefix" && !openP) {
        throw new IllegalActionError("No open prefix for Sinistral Necromancy");
      }
      if (forcedSide === "suffix" && !openS) {
        throw new IllegalActionError("No open suffix for Dextral Necromancy");
      }
      if (!openP && !openS) {
        throw new IllegalActionError("No open affix slots for Desecration");
      }

      const usedGroups = getUsedGroups(next.mods);
      const eligible = cls.desecratedTiers.filter((t) => {
        if (t.reqIlvl > next.ilvl || t.reqIlvl < minIlvl) return false;
        if (forcedSide && t.side !== forcedSide) return false;
        if (t.side === "prefix" && !openP) return false;
        if (t.side === "suffix" && !openS) return false;
        return isTierGroupFree(t, usedGroups);
      });

      if (eligible.length === 0) {
        throw new IllegalActionError("No eligible Desecrated mods available");
      }

      // Draw 3 distinct mods without replacement (6 distinct draws with Abyssal Echoes)
      const drawChoices = (poolArr, count) => {
        const remaining = [...poolArr];
        const picks = [];
        const pickedGroups = new Set();
        while (picks.length < count && remaining.length > 0) {
          const candidates = remaining.filter((t) => isTierGroupFree(t, pickedGroups));
          if (candidates.length === 0) break;
          const totalW = candidates.reduce((s, t) => s + (t.weight > 0 ? t.weight : 1), 0);
          let r = rng() * totalW;
          let chosen = candidates[candidates.length - 1];
          for (const c of candidates) {
            r -= c.weight > 0 ? c.weight : 1;
            if (r <= 0) {
              chosen = c;
              break;
            }
          }
          picks.push(chosen);
          for (const g of getModGroups(chosen)) pickedGroups.add(String(g));
          const idx = remaining.indexOf(chosen);
          if (idx >= 0) remaining.splice(idx, 1);
        }
        return picks;
      };

      const round1 = drawChoices(eligible, 3);
      let allChoices = [...round1];
      const matchesTarget = (tier) => {
        if (!action.preferMatch && !action.targetPattern) return false;
        if (typeof action.preferMatch === "function") return action.preferMatch(tier);
        const re = action.targetPattern instanceof RegExp
          ? action.targetPattern
          : new RegExp(String(action.targetPattern ?? action.preferMatch), "i");
        return re.test(tier.text) || re.test(tier.id) || re.test(tier.name);
      };

      let chosen = round1.find(matchesTarget) ?? null;
      if (!chosen && omens.includes("abyssal_echoes")) {
        const round1Ids = new Set(round1.map((t) => t.id));
        const round1Groups = new Set(round1.flatMap((t) => getModGroups(t)));
        const rest = eligible.filter((t) => !round1Ids.has(t.id) && isTierGroupFree(t, round1Groups));
        const round2 = drawChoices(rest.length >= 3 ? rest : eligible.filter((t) => !round1Ids.has(t.id)), 3);
        allChoices = [...round1, ...round2];
        chosen = round2.find(matchesTarget) ?? allChoices[0];
      } else if (!chosen) {
        chosen = typeof action.pickIndex === "number"
          ? round1[Math.min(action.pickIndex, round1.length - 1)]
          : round1[0];
      }

      const added = makeItemModFromTier(chosen, "desecrated", false);
      next.mods.push(added);
      event.added.push(added);
      event.details.unveilChoices = allChoices.map((c) => c.id);
      event.details.drawCount = allChoices.length;
      break;
    }

    case "apply_forgemark": {
      if (next.rarity !== "rare") {
        throw new IllegalActionError(`apply_forgemark requires Rare rarity (got ${next.rarity})`);
      }
      if (next.reforgedOnce) {
        throw new IllegalActionError("Item has already been Reforged (reforgedOnce === true)");
      }
      if (next.mods.some((m) => m.fractured)) {
        throw new IllegalActionError("apply_forgemark cannot be used on an item with existing fractured mods");
      }
      const idx = findModIndexByTarget(next.mods, action);
      if (idx < 0) {
        throw new IllegalActionError("No eligible unmarked, non-fractured, non-Desecrated mod to Forgemark");
      }
      const targetMod = next.mods[idx];
      if (targetMod.fractured) throw new IllegalActionError("Cannot Forgemark a fractured mod");
      if (targetMod.source === "desecrated") throw new IllegalActionError("Cannot Forgemark a Desecrated mod");
      if (targetMod.markedForReforge) throw new IllegalActionError("Target mod is already marked for Reforge");

      const tier = action.tier ?? "standard";
      const minIlvl = action.minIlvl ?? MIN_ILVL_BY_CURRENCY.forgemark[tier];
      if (!minIlvl) throw new IllegalActionError(`Invalid forgemark tier "${tier}"`);
      targetMod.markedForReforge = { kind: "forgemark", tier, minIlvl };
      event.details.markedMod = targetMod;
      break;
    }

    case "apply_bloodvial": {
      if (next.rarity !== "rare") {
        throw new IllegalActionError(`apply_bloodvial requires Rare rarity (got ${next.rarity})`);
      }
      if (next.reforgedOnce) {
        throw new IllegalActionError("Item has already been Reforged (reforgedOnce === true)");
      }
      if (next.mods.some((m) => m.fractured)) {
        throw new IllegalActionError("apply_bloodvial cannot be used on an item with existing fractured mods");
      }
      const existingBv = next.mods.filter((m) => m.markedForReforge?.kind === "bloodvial" || m.source === "bloodvial");
      if (existingBv.length >= 1) {
        throw new IllegalActionError("At most 1 Bloodvial mark is allowed per item");
      }
      const idx =
        typeof action.modIndex === "number" || action.modId || typeof action.predicate === "function"
          ? findModIndexByTarget(next.mods, action)
          : next.mods.findIndex((m) => m.side === "suffix" && !m.fractured && m.source !== "desecrated" && !m.markedForReforge);
      if (idx < 0) {
        throw new IllegalActionError("No eligible suffix mod for Bloodvial");
      }
      const targetMod = next.mods[idx];
      if (targetMod.side !== "suffix") {
        throw new IllegalActionError(`Bloodvial can only mark a suffix (got ${targetMod.side})`);
      }
      if (targetMod.fractured) throw new IllegalActionError("Cannot Bloodmark a fractured mod");
      if (targetMod.source === "desecrated") throw new IllegalActionError("Cannot Bloodmark a Desecrated mod");
      if (targetMod.markedForReforge) throw new IllegalActionError("Target mod is already marked for Reforge");

      targetMod.markedForReforge = {
        kind: "bloodvial",
        tier: "bloodvial",
        minIlvl: action.minIlvl ?? 65,
        clan: String(action.clan ?? "conquerors").toLowerCase(),
      };
      event.details.markedMod = targetMod;
      break;
    }

    case "apply_upgrading_forgemark": {
      if (next.rarity !== "rare") {
        throw new IllegalActionError(`apply_upgrading_forgemark requires Rare rarity (got ${next.rarity})`);
      }
      if (next.reforgedOnce) {
        throw new IllegalActionError("Item has already been Reforged (reforgedOnce === true)");
      }
      if (next.mods.some((m) => m.fractured)) {
        throw new IllegalActionError("apply_upgrading_forgemark cannot be used on an item with existing fractured mods");
      }
      const idx = findModIndexByTarget(next.mods, action);
      if (idx < 0) {
        throw new IllegalActionError("No eligible mod for Sanguar Upgrading Forgemark");
      }
      const targetMod = next.mods[idx];
      if (targetMod.fractured) throw new IllegalActionError("Cannot mark a fractured mod");
      if (targetMod.source === "desecrated") throw new IllegalActionError("Cannot mark a Desecrated mod");
      if (targetMod.markedForReforge) throw new IllegalActionError("Target mod is already marked for Reforge");
      if (next.ilvl > 35 && targetMod.tier <= 1) {
        throw new IllegalActionError(`Sanguar Upgrading Forgemark requires item ilvl <= 35 or upgradable lower-tier mod`);
      }

      targetMod.markedForReforge = {
        kind: "upgrading",
        tier: "standard",
        minIlvl: 1,
        variant: action.variant ?? "sanguar_thread",
      };
      event.details.markedMod = targetMod;
      break;
    }

    case "execute_reforge": {
      if (next.rarity !== "rare") {
        throw new IllegalActionError(`execute_reforge requires Rare rarity (got ${next.rarity})`);
      }
      if (next.reforgedOnce) {
        throw new IllegalActionError("execute_reforge rejected: item has already been Reforged once");
      }
      if (next.mods.some((m) => m.fractured)) {
        throw new IllegalActionError("execute_reforge rejected: fractured mod already exists");
      }
      const markedMods = next.mods.filter((m) => Boolean(m.markedForReforge));
      if (markedMods.length === 0) {
        throw new IllegalActionError("execute_reforge requires at least 1 Forgemarked/Bloodmarked mod");
      }

      const unmarked = next.mods.filter((m) => !m.markedForReforge);
      const rebuilt = unmarked.map((m) => ({ ...m }));

      for (const oldMod of markedMods) {
        const mark = oldMod.markedForReforge;
        if (mark.kind === "upgrading") {
          // Sanguar Resin / Thread / Oil: upgrades existing explicit mod by +1 tier WITHOUT randomizing or fracturing
          const sameGroupTiers = cls.baseTiers
            .filter(
              (t) =>
                t.group === oldMod.group &&
                t.side === oldMod.side &&
                t.reqIlvl <= next.ilvl &&
                t.tier < oldMod.tier,
            )
            .sort((a, b) => b.tier - a.tier);
          const upgradedTier = sameGroupTiers[0];
          if (upgradedTier) {
            const upgraded = makeItemModFromTier(upgradedTier, oldMod.source, false);
            rebuilt.push(upgraded);
            event.removed.push(oldMod);
            event.added.push(upgraded);
          } else {
            // Already best spawnable tier at this ilvl; keep unfractured with mark cleared
            const kept = { ...oldMod };
            delete kept.markedForReforge;
            rebuilt.push(kept);
          }
          continue;
        }

        if (mark.kind === "bloodvial") {
          const bvPool = action.bloodforgedPool ?? BLOODFORGED_SUFFIX_POOL;
          const used = getUsedGroups(rebuilt);
          const candidates = bvPool
            .filter((t) => {
              if (t.side !== "suffix") return false;
              if ((t.reqIlvl ?? 65) > next.ilvl) return false;
              if (mark.clan && mark.clan !== "conquerors" && Array.isArray(t.clans) && !t.clans.includes(mark.clan)) {
                return false;
              }
              return isTierGroupFree(t, used);
            })
            .map((t) => ({ tier: t, effectiveWeight: t.weight ?? 1000 }));
          const picked = rollWeighted(candidates, rng);
          if (!picked) {
            throw new IllegalActionError("No eligible Bloodforged suffix available during execute_reforge");
          }
          const added = makeItemModFromTier(picked.tier, "bloodvial", true);
          rebuilt.push(added);
          event.removed.push(oldMod);
          event.added.push(added);
          continue;
        }

        // Standard / Greater / Perfect Forgemark: simultaneously replace with random Fractured mod matching side & minIlvl
        const used = getUsedGroups(rebuilt);
        const candidates = cls.baseTiers
          .filter(
            (t) =>
              t.weight > 0 &&
              t.side === oldMod.side &&
              t.reqIlvl <= next.ilvl &&
              t.reqIlvl >= mark.minIlvl &&
              isTierGroupFree(t, used),
          )
          .map((t) => ({ tier: t, effectiveWeight: t.weight }));
        const picked = rollWeighted(candidates, rng);
        if (!picked) {
          throw new IllegalActionError(
            `No eligible Forgemark replacement mod on ${oldMod.side} (minIlvl=${mark.minIlvl}, ilvl=${next.ilvl})`,
          );
        }
        const added = makeItemModFromTier(picked.tier, "forgemark", true);
        rebuilt.push(added);
        event.removed.push(oldMod);
        event.added.push(added);
      }

      next.mods = rebuilt;
      next.reforgedOnce = true;
      event.details.reforgedCount = markedMods.length;
      break;
    }

    default:
      throw new IllegalActionError(`Unknown action type "${action.type}"`);
  }

  const nextTrace = [...trace, { type: action.type, omens, event }];
  assertInvariants(item, next, cls, nextTrace, action.type);
  return { item: next, event };
}

function resolveEssenceOutcomes(action, item, cls, { isRareReplace }) {
  const { maxP, maxS } = getAffixCaps(item, cls);
  const { prefixes, suffixes } = countSides(item.mods);
  const usedGroups = getUsedGroups(item.mods);

  let rawOutcomes = [];
  if (Array.isArray(action.outcomes) && action.outcomes.length > 0) {
    rawOutcomes = action.outcomes;
  } else if (action.mod) {
    rawOutcomes = [action.mod];
  } else if (action.essencePattern || action.targetId) {
    const matches = cls.baseTiers.filter((t) => {
      if (action.targetId && t.id === action.targetId) return true;
      if (action.essencePattern) {
        const re = action.essencePattern instanceof RegExp
          ? action.essencePattern
          : new RegExp(String(action.essencePattern), "i");
        return re.test(t.text) || re.test(t.id) || re.test(t.name);
      }
      return false;
    });
    if (matches.length > 0) rawOutcomes = [matches[0]];
  }

  return rawOutcomes
    .map((o) =>
      normalizeTier({
        id: o.id ?? "EssenceMod",
        group: o.group ?? o.id ?? "EssenceGroup",
        groups: o.groups ?? [o.group ?? o.id ?? "EssenceGroup"],
        families: o.families ?? (o.family ? [o.family] : []),
        name: o.name ?? o.id ?? "Essence",
        text: o.text ?? o.name ?? o.id ?? "Essence Mod",
        side: o.side,
        ilvl: o.reqIlvl ?? o.ilvl ?? 1,
        tier: o.tier ?? 1,
        weight: o.weight ?? 1,
        tags: o.tags ?? [],
      }),
    )
    .filter((o) => {
      if (o.side === "prefix" && prefixes >= maxP) return false;
      if (o.side === "suffix" && suffixes >= maxS) return false;
      if (!isRareReplace && o.reqIlvl > item.ilvl && action.enforceIlvl) return false;
      return isTierGroupFree(o, usedGroups);
    });
}

function pickEssenceOutcome(outcomes, rng) {
  const total = outcomes.reduce((s, o) => s + (o.weight > 0 ? o.weight : 1), 0);
  let r = rng() * total;
  for (const o of outcomes) {
    r -= o.weight > 0 ? o.weight : 1;
    if (r <= 0) return o;
  }
  return outcomes[outcomes.length - 1];
}

// ---------------------------------------------------------------------------
// Costing, Target Matching, Monte Carlo Simulation & A/B Plan Comparison
// ---------------------------------------------------------------------------

export function estimateActionCostEx(action, prices = DEFAULT_PRICES_EX) {
  if (typeof action.costEx === "number") return action.costEx;
  const p = { ...DEFAULT_PRICES_EX, ...prices };
  const tier = action.tier ?? "standard";
  let cost = 0;

  switch (action.type) {
    case "transmute":
      cost += tier === "perfect" ? p.perfectTransmute : tier === "greater" ? p.greaterTransmute : p.transmute;
      break;
    case "augment":
      cost += tier === "perfect" ? p.perfectAugment : tier === "greater" ? p.greaterAugment : p.augment;
      break;
    case "regal":
      cost += tier === "perfect" ? p.perfectRegal : tier === "greater" ? p.greaterRegal : p.regal;
      break;
    case "alchemy":
      cost += p.alchemy;
      break;
    case "exalt":
      cost += tier === "perfect" ? p.perfectExalt : tier === "greater" ? p.greaterExalt : p.exalt;
      break;
    case "chaos":
      cost += tier === "perfect" ? p.perfectChaos : tier === "greater" ? p.greaterChaos : p.chaos;
      break;
    case "annul":
      cost += p.annul;
      break;
    case "fracture_orb":
      cost += p.fractureOrb;
      break;
    case "essence_magic_to_rare":
      cost += p.essenceMagic;
      break;
    case "essence_rare_replace":
      cost += p.essenceRare;
      break;
    case "desecrate":
      cost += p.desecrate;
      break;
    case "apply_forgemark":
      cost += tier === "perfect" ? p.perfectForgemark : tier === "greater" ? p.greaterForgemark : p.forgemark;
      break;
    case "apply_bloodvial":
      cost += p.bloodvial;
      break;
    case "apply_upgrading_forgemark":
      cost += p.upgradingForgemark;
      break;
    case "execute_reforge":
      cost += 0;
      break;
  }

  const omens = Array.isArray(action.omens) ? action.omens : action.omen ? [action.omen] : [];
  for (const o of omens) {
    const key = {
      sinistral_exaltation: "sinistralExaltation",
      dextral_exaltation: "dextralExaltation",
      greater_exaltation: "greaterExaltation",
      catalysing_exaltation: "catalysingExaltation",
      sinistral_annulment: "sinistralAnnulment",
      dextral_annulment: "dextralAnnulment",
      whittling: "whittling",
      sinistral_erasure: "sinistralErasure",
      dextral_erasure: "dextralErasure",
      sinistral_crystallisation: "sinistralCrystallisation",
      dextral_crystallisation: "dextralCrystallisation",
      sinistral_necromancy: "sinistralNecromancy",
      dextral_necromancy: "dextralNecromancy",
      abyssal_echoes: "abyssalEchoes",
      omen_of_light: "omenOfLight",
    }[o];
    if (key && p[key] != null) cost += p[key];
  }
  return cost;
}

function matchesOracleTarget(mod, target) {
  if (typeof target === "function") return Boolean(target(mod));
  if (target.id && mod.id !== target.id) return false;
  if (target.group && String(mod.group) !== String(target.group)) return false;
  if (target.family && mod.family !== target.family) return false;
  if (target.side && mod.side !== target.side) return false;
  if (target.maxTier != null && mod.tier > target.maxTier) return false;
  if (target.minReqIlvl != null && mod.reqIlvl < target.minReqIlvl) return false;
  if (target.source && mod.source !== target.source) return false;
  if (target.fractured != null && mod.fractured !== target.fractured) return false;
  if (target.textPattern) {
    const re = target.textPattern instanceof RegExp ? target.textPattern : new RegExp(target.textPattern, "i");
    if (!re.test(mod.text)) return false;
  }
  return true;
}

function checkPlanSuccess(item, plan) {
  if (typeof plan.isSuccess === "function") return Boolean(plan.isSuccess(item));
  if (Array.isArray(plan.targets) && plan.targets.length > 0) {
    return plan.targets.every((t) => item.mods.some((m) => matchesOracleTarget(m, t)));
  }
  return true;
}

function quantile(sorted, q) {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Runs a seeded Monte Carlo simulation of a crafting plan.
 *
 * @param {object} plan
 * @param {{ pool?: object, trials?: number, seed?: number, prices?: object, maxSteps?: number, throwOnLegalityError?: boolean }} [opts]
 */
export function simulatePlan(plan, opts = {}) {
  const pool = opts.pool ?? plan.pool ?? createOraclePool();
  const trials = opts.trials ?? plan.trials ?? 1000;
  const seed = opts.seed ?? plan.seed ?? 1337;
  const prices = { ...DEFAULT_PRICES_EX, ...(plan.prices ?? {}), ...(opts.prices ?? {}) };
  const maxSteps = opts.maxSteps ?? plan.maxSteps ?? 400;
  const rng = mulberry32(seed);

  let successes = 0;
  let totalCost = 0;
  let totalSteps = 0;
  let totalFracturedAtEnd = 0;
  let legalityErrors = 0;
  const costs = [];
  let sampleTrace = null;

  for (let t = 0; t < trials; t++) {
    const initialRaw = typeof plan.initialItem === "function" ? plan.initialItem(rng, pool) : plan.initialItem;
    let item = createItem(initialRaw);
    let costEx = plan.baseCostEx ?? 0;
    let steps = 0;
    const trace = [];
    let haltedByError = false;

    if (typeof plan.stepSelector === "function") {
      while (steps < maxSteps && !checkPlanSuccess(item, plan)) {
        const action = plan.stepSelector(item, { steps, costEx }, pool, rng);
        if (!action) break;
        if (action.type === "restart") {
          costEx += action.costEx ?? prices.baseEx;
          item = createItem(typeof plan.initialItem === "function" ? plan.initialItem(rng, pool) : plan.initialItem);
          steps++;
          trace.push({ step: steps, type: "restart", costEx });
          continue;
        }
        try {
          const res = applyAction(item, action, pool, rng, trace);
          costEx += estimateActionCostEx(action, prices);
          item = res.item;
          steps++;
          trace.push({ step: steps, type: action.type, omens: action.omens ?? [], added: res.event.added.map((m) => m.id), removed: res.event.removed.map((m) => m.id) });
        } catch (err) {
          if (err instanceof IllegalActionError) {
            legalityErrors++;
            if (opts.throwOnLegalityError) throw err;
            haltedByError = true;
            trace.push({ step: steps + 1, type: action.type, error: err.message });
            break;
          }
          throw err;
        }
      }
    } else if (Array.isArray(plan.steps)) {
      for (const action of plan.steps) {
        if (steps >= maxSteps) break;
        if (plan.stopOnSuccess && checkPlanSuccess(item, plan)) break;
        try {
          const res = applyAction(item, action, pool, rng, trace);
          costEx += estimateActionCostEx(action, prices);
          item = res.item;
          steps++;
          trace.push({ step: steps, type: action.type, omens: action.omens ?? [], added: res.event.added.map((m) => m.id), removed: res.event.removed.map((m) => m.id) });
        } catch (err) {
          if (err instanceof IllegalActionError) {
            legalityErrors++;
            if (opts.throwOnLegalityError) throw err;
            haltedByError = true;
            trace.push({ step: steps + 1, type: action.type, error: err.message });
            break;
          }
          throw err;
        }
      }
    }

    const ok = !haltedByError && checkPlanSuccess(item, plan);
    if (ok) successes++;
    totalCost += costEx;
    totalSteps += steps;
    totalFracturedAtEnd += item.mods.filter((m) => m.fractured).length;
    costs.push(costEx);

    if (t === 0) {
      sampleTrace = { finalItem: item, costEx, steps, success: ok, trace };
    }
  }

  const sortedCosts = [...costs].sort((a, b) => a - b);
  return {
    trials,
    successes,
    successRate: trials > 0 ? successes / trials : 0,
    avgCostEx: trials > 0 ? totalCost / trials : 0,
    medianCostEx: quantile(sortedCosts, 0.5),
    p90CostEx: quantile(sortedCosts, 0.9),
    avgSteps: trials > 0 ? totalSteps / trials : 0,
    legalityErrors,
    avgFracturedAtEnd: trials > 0 ? totalFracturedAtEnd / trials : 0,
    sampleTrace,
  };
}

/**
 * Compares two crafting plans A and B via independent seeded Monte Carlo simulations.
 *
 * @param {object} planA
 * @param {object} planB
 * @param {object} [opts]
 * @returns {{ winner: "A"|"B"|"tie", speedupRatio: number, savingsPct: number, a: object, b: object }}
 */
export function comparePlans(planA, planB, opts = {}) {
  const seed = opts.seed ?? 2026;
  const a = simulatePlan(planA, { ...opts, seed: opts.seedA ?? seed });
  const b = simulatePlan(planB, { ...opts, seed: opts.seedB ?? seed + 7919 });

  const effA = a.successRate > 0 ? a.avgCostEx / a.successRate : Infinity;
  const effB = b.successRate > 0 ? b.avgCostEx / b.successRate : Infinity;

  let winner = "tie";
  let speedupRatio = 1;
  let savingsPct = 0;

  if (Number.isFinite(effA) && !Number.isFinite(effB)) {
    winner = "A";
    speedupRatio = Infinity;
    savingsPct = 100;
  } else if (!Number.isFinite(effA) && Number.isFinite(effB)) {
    winner = "B";
    speedupRatio = Infinity;
    savingsPct = 100;
  } else if (Number.isFinite(effA) && Number.isFinite(effB)) {
    const minEv = Math.min(effA, effB);
    const maxEv = Math.max(effA, effB);
    if (maxEv > 0 && Math.abs(effA - effB) / maxEv > 0.005) {
      winner = effA < effB ? "A" : "B";
      speedupRatio = minEv > 0 ? maxEv / minEv : 1;
      savingsPct = ((maxEv - minEv) / maxEv) * 100;
    }
  }

  return { winner, speedupRatio, savingsPct, a, b };
}

// ---------------------------------------------------------------------------
// 6 Deterministic Self-Check Scenarios
// ---------------------------------------------------------------------------

/**
 * Runs the 6 deterministic seeded Monte Carlo validation scenarios.
 * @param {{ pool?: object, trials?: number, seed?: number }} [opts]
 */
export function runSelfCheck(opts = {}) {
  const pool = opts.pool ?? createOraclePool();
  const seed = opts.seed ?? 10001;
  const scenarios = [];

  // (a) 4-mod batch Forgemark + Bloodvial single Reforge (#12 Long Belt multi-fracture invariant)
  {
    const beltClass = pool.getClass("Belts");
    const uniquePrefixes = [];
    const seen = new Set();
    for (const t of beltClass.baseTiers) {
      if (t.side !== "prefix" || t.reqIlvl > 80 || seen.has(t.group)) continue;
      seen.add(t.group);
      uniquePrefixes.push({ ...t, source: "base", fractured: false });
      if (uniquePrefixes.length === 3) break;
    }
    const suffixMod = beltClass.baseTiers.find(
      (t) => t.side === "suffix" && t.reqIlvl <= 80 && !seen.has(t.group),
    );
    const uniqueMods = [...uniquePrefixes, { ...suffixMod, source: "base", fractured: false }];

    const res = simulatePlan(
      {
        initialItem: { itemClass: "Belts", baseName: "Long Belt", ilvl: 80, rarity: "rare", mods: uniqueMods },
        steps: [
          { type: "apply_forgemark", modIndex: 0, tier: "greater" },
          { type: "apply_forgemark", modIndex: 1, tier: "greater" },
          { type: "apply_forgemark", modIndex: 2, tier: "greater" },
          { type: "apply_bloodvial", modIndex: 3, clan: "sevira" },
          { type: "execute_reforge" },
        ],
        isSuccess: (it) =>
          it.reforgedOnce === true &&
          it.mods.filter((m) => m.fractured).length === 4 &&
          it.mods.some((m) => m.fractured && m.source === "bloodvial" && m.side === "suffix"),
      },
      { pool, trials: opts.trials ?? 500, seed },
    );
    const passed = res.successRate === 1 && res.legalityErrors === 0 && res.avgFracturedAtEnd === 4;
    scenarios.push({
      id: "a_long_belt_batch_reforge",
      name: "4-mod batch Forgemark + Bloodvial single Reforge (#12 Long Belt)",
      passed,
      details: {
        trials: res.trials,
        successRate: res.successRate,
        avgFracturedAtEnd: res.avgFracturedAtEnd,
        avgCostEx: Number(res.avgCostEx.toFixed(2)),
        legalityErrors: res.legalityErrors,
      },
    });
  }

  // (b) Ring T1 Life Perfect Exalt matching exact 1000 / 48050 analytical odds within 3 sigma
  {
    const trials = opts.oddsTrials ?? 25000;
    const pExpected = 1000 / 48050;
    const sigma = Math.sqrt((pExpected * (1 - pExpected)) / trials);
    const isT1Life = (m) =>
      m.side === "prefix" &&
      (m.id === "IncreasedLife8" || (/\+\# to maximum Life/i.test(m.text) && m.tier === 1));
    const res = simulatePlan(
      {
        initialItem: { itemClass: "Rings", baseName: "Breach Ring", ilvl: 82, rarity: "rare", mods: [] },
        steps: [{ type: "exalt", tier: "perfect" }],
        isSuccess: (it) => it.mods.some(isT1Life),
      },
      { pool, trials, seed },
    );
    const zScore = (res.successRate - pExpected) / sigma;
    const passed = Math.abs(zScore) <= 3 && res.legalityErrors === 0;
    scenarios.push({
      id: "b_ring_t1_life_perfect_exalt",
      name: "Ring ilvl82 T1 Life Perfect Exalt (1000/48050 within 3σ)",
      passed,
      details: {
        trials,
        observedRate: Number(res.successRate.toFixed(6)),
        expectedRate: Number(pExpected.toFixed(6)),
        zScore: Number(zScore.toFixed(3)),
        legalityErrors: res.legalityErrors,
      },
    });
  }

  // (c) Omen of Light safely removing Desecrated mod (and Desecrated never fractured)
  {
    const ringClass = pool.getClass("Rings");
    const lifeMod = ringClass.baseTiers.find(
      (t) => t.side === "prefix" && /\+\# to maximum Life/i.test(t.text) && t.tier === 1,
    );
    const res = simulatePlan(
      {
        initialItem: {
          itemClass: "Rings",
          ilvl: 82,
          rarity: "rare",
          mods: [{ ...lifeMod, source: "base", fractured: false }],
        },
        steps: [
          { type: "desecrate", boneTier: "preserved", omens: ["dextral_necromancy", "abyssal_echoes"] },
          { type: "annul", omens: ["omen_of_light"] },
        ],
        isSuccess: (it) =>
          it.mods.length === 1 &&
          it.mods[0].id === lifeMod.id &&
          it.mods.every((m) => m.source !== "desecrated" && !m.fractured),
      },
      { pool, trials: opts.trials ?? 500, seed },
    );
    const passed = res.successRate === 1 && res.legalityErrors === 0;
    scenarios.push({
      id: "c_omen_of_light_desecrated",
      name: "Desecrate (Abyssal Echoes) + Omen of Light Annul 100% safe removal",
      passed,
      details: {
        trials: res.trials,
        successRate: res.successRate,
        legalityErrors: res.legalityErrors,
      },
    });
  }

  // (d) Essence vs Exalt A/B comparePlans (Greater Essence of Ruin vs Regal+Exalt for Chaos Res on Boots)
  {
    const bootsClass = pool.getClass("Boots (STR)");
    const msMod = bootsClass.baseTiers.find(
      (t) => t.side === "prefix" && /Movement Speed/i.test(t.text) && t.tier === 1,
    );
    const chaosResEssence = bootsClass.baseTiers.find(
      (t) => t.side === "suffix" && /to Chaos Resistance/i.test(t.text) && t.tier === 3,
    );

    const planEssence = {
      initialItem: {
        itemClass: "Boots (STR)",
        ilvl: 82,
        rarity: "magic",
        mods: [{ ...msMod, source: "base", fractured: false }],
      },
      targets: [{ group: chaosResEssence.group }],
      stepSelector: (item, state) => {
        if (item.rarity === "magic") {
          return { type: "essence_magic_to_rare", mod: chaosResEssence };
        }
        return { type: "restart" };
      },
    };

    const planExalt = {
      initialItem: {
        itemClass: "Boots (STR)",
        ilvl: 82,
        rarity: "magic",
        mods: [{ ...msMod, source: "base", fractured: false }],
      },
      targets: [{ group: chaosResEssence.group }],
      stepSelector: (item) => {
        if (item.rarity === "magic") return { type: "regal", tier: "standard" };
        const sCount = item.mods.filter((m) => m.side === "suffix").length;
        if (sCount < 3) return { type: "exalt", tier: "standard", omens: ["dextral_exaltation"] };
        return { type: "restart" };
      },
    };

    const cmp = comparePlans(planEssence, planExalt, { pool, trials: opts.abTrials ?? 1000, seed });
    const passed = cmp.winner === "A" && cmp.speedupRatio > 1 && cmp.a.legalityErrors === 0 && cmp.b.legalityErrors === 0;
    scenarios.push({
      id: "d_essence_vs_exalt_ab",
      name: "Essence vs Exalt A/B comparePlans (Boots Chaos Resistance)",
      passed,
      details: {
        winner: cmp.winner,
        essenceAvgEx: Number(cmp.a.avgCostEx.toFixed(2)),
        exaltAvgEx: Number(cmp.b.avgCostEx.toFixed(2)),
        speedupRatio: Number(cmp.speedupRatio.toFixed(2)),
        savingsPct: Number(cmp.savingsPct.toFixed(2)),
      },
    });
  }

  // (e) Serle's Triumph 4th suffix
  {
    const helmetClass = pool.getClass("Helmets (STR)");
    const seedMods = [];
    const used = new Set();
    for (const t of helmetClass.baseTiers) {
      if (t.reqIlvl > 82 || used.has(t.group)) continue;
      const pCount = seedMods.filter((m) => m.side === "prefix").length;
      const sCount = seedMods.filter((m) => m.side === "suffix").length;
      if (t.side === "prefix" && pCount < 3) {
        used.add(t.group);
        seedMods.push({ ...t, source: "base", fractured: false });
      } else if (t.side === "suffix" && sCount < 3) {
        used.add(t.group);
        seedMods.push({ ...t, source: "base", fractured: false });
      }
      if (seedMods.length === 6) break;
    }

    const res = simulatePlan(
      {
        initialItem: {
          itemClass: "Helmets (STR)",
          ilvl: 82,
          rarity: "rare",
          serleTriumph: true,
          mods: seedMods,
        },
        steps: [{ type: "exalt", tier: "standard", omens: ["dextral_exaltation"] }],
        isSuccess: (it) =>
          it.mods.filter((m) => m.side === "prefix").length === 3 &&
          it.mods.filter((m) => m.side === "suffix").length === 4,
      },
      { pool, trials: opts.trials ?? 200, seed },
    );
    let fifthRejected = false;
    try {
      applyAction(res.sampleTrace.finalItem, { type: "exalt", omens: ["dextral_exaltation"] }, pool, mulberry32(1));
    } catch (err) {
      fifthRejected = err instanceof IllegalActionError;
    }
    const passed = res.successRate === 1 && res.legalityErrors === 0 && fifthRejected;
    scenarios.push({
      id: "e_serles_triumph_4th_suffix",
      name: "Serle's Triumph allows 3P/4S and rejects 5th suffix",
      passed,
      details: {
        trials: res.trials,
        successRate: res.successRate,
        fifthSuffixRejected: fifthRejected,
        legalityErrors: res.legalityErrors,
      },
    });
  }

  // (f) Rejecting 2nd Reforge after 1st Reforge
  {
    const ringClass = pool.getClass("Rings");
    const m0 = ringClass.baseTiers.find((t) => t.side === "prefix" && t.reqIlvl <= 82);
    const step1 = applyAction(
      createItem({ itemClass: "Rings", ilvl: 82, rarity: "rare", mods: [{ ...m0, source: "base", fractured: false }] }),
      { type: "apply_forgemark", modIndex: 0, tier: "standard" },
      pool,
      mulberry32(seed),
    );
    const reforged = applyAction(step1.item, { type: "execute_reforge" }, pool, mulberry32(seed + 1));
    let secondMarkRejected = false;
    let secondReforgeRejected = false;
    try {
      applyAction(reforged.item, { type: "apply_forgemark", modIndex: 0 }, pool, mulberry32(seed));
    } catch (err) {
      secondMarkRejected = err instanceof IllegalActionError;
    }
    try {
      applyAction(reforged.item, { type: "execute_reforge" }, pool, mulberry32(seed));
    } catch (err) {
      secondReforgeRejected = err instanceof IllegalActionError;
    }
    const passed = reforged.item.reforgedOnce === true && secondMarkRejected && secondReforgeRejected;
    scenarios.push({
      id: "f_reject_second_reforge",
      name: "Reject 2nd Forgemark & Reforge after reforgedOnce === true",
      passed,
      details: {
        reforgedOnce: reforged.item.reforgedOnce,
        secondMarkRejected,
        secondReforgeRejected,
      },
    });
  }

  const allPassed = scenarios.every((s) => s.passed);
  return {
    allPassed,
    poolSummary: pool.summary(),
    scenarios,
  };
}

// ---------------------------------------------------------------------------
// CLI Entrypoint
// ---------------------------------------------------------------------------

function parseCliArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        flags[k] = true;
      } else {
        flags[k] = next;
        i++;
      }
    }
  }
  return flags;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const flags = parseCliArgs(process.argv.slice(2));
  const pool = createOraclePool({
    ...(flags["coe-data"] ? { coeDataPath: resolve(String(flags["coe-data"])) } : {}),
  });

  if (flags["self-check"] || Object.keys(flags).length === 0) {
    const report = runSelfCheck({
      pool,
      ...(flags.trials ? { trials: Number(flags.trials) } : {}),
      ...(flags.seed ? { seed: Number(flags.seed) } : {}),
    });
    if (flags.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `PoE 2 1.0.0c Clean-Room Crafting Oracle (${report.poolSummary.classCount} classes, ${report.poolSummary.baseTierCount} base tiers, ${report.poolSummary.desecratedTierCount} desecrated tiers)`,
      );
      for (const s of report.scenarios) {
        console.log(`[${s.passed ? "PASS" : "FAIL"}] ${s.name}`);
        console.log(`       ${JSON.stringify(s.details)}`);
      }
    }
    if (!report.allPassed) process.exit(1);
  }
}
