import { compilePoe2Regex } from "./lib/regex/compiler.js";
import { WAYSTONE_BUILD_PRESETS, WAYSTONE_MODS } from "./lib/data/waystone-mods.js";
import { POE2_RELIC_MODS, POE2_TABLET_MODS } from "./lib/data/regex-mod-tables.js";

const STORAGE_KEY = "exile_mcp_regex_studio_presets_v1";

const PRESET_LABELS = {
  es_ci: "CI / ES",
  melee: "Eviscerate / Melee",
  evasion: "Lightning Arrow / Evasion",
  cold_freeze: "Cold / Freeze",
  es_evasion: "ES + Evasion",
  mana_stacker: "Mana Stacker",
  crit: "Crit Build",
  chaos_low: "Low Chaos Res",
  minion: "Minions",
  bleed: "Bleed",
  leech: "Leech",
};

const TABLET_TYPES = [
  "irradiated",
  "breach",
  "expedition",
  "ritual",
  "delirium",
  "abyss",
  "temple",
  "overseer",
];

const TABLET_STIER_HIGHLIGHTS = [
  { label: "Item Rarity", match: "Rarity of Items found in Map" },
  { label: "Monster Effectiveness", match: "Monsters have (10-15)% increased Effectiveness" },
  { label: "Monster Rarity", match: "increased Monster Rarity" },
  { label: "Pack Size", match: "(5-7)% increased Pack Size in Map" },
  { label: "Ritual Omens", match: "chance to be Omens" },
  { label: "Ritual Rerolls", match: "allow rerolling Favours" },
  { label: "Buried Strongboxes", match: "buried Strongboxes" },
  { label: "Azmeri Spirits", match: "additional Azmeri Spirit" },
  { label: "Breach Pack Size", match: "Breaches in Map have" },
  { label: "Logbook Quantity", match: "Expedition Logbooks" },
  { label: "Waystone Qty", match: "Quantity of Waystones found in Map" },
  { label: "Rare Monsters", match: "number of Rare Monsters" },
];

const RELIC_STIER_HIGHLIGHTS = [
  { label: "Honour Res", match: "to Honour Resistance" },
  { label: "Max Honour Res", match: "to Maximum Honour Resistance" },
  { label: "Max Honour", match: "increased maximum Honour" },
  { label: "Relic Quantity", match: "quantity of Relics" },
  { label: "Merchant Choices", match: "additional Choice" },
  { label: "Merchant Prices", match: "reduced Merchant Prices" },
  { label: "Boss Damage", match: "Bosses take" },
  { label: "Movement Speed", match: "increased Movement Speed" },
  { label: "Sacred Water", match: "double Sacred Water" },
  { label: "Key Quantity", match: "quantity of Keys" },
];

const VENDOR_MS_OPTIONS = [
  { label: "Any MS", term: "movement speed" },
  { label: "10%", term: "10% movement speed" },
  { label: "15%", term: "15% movement speed" },
  { label: "20%", term: "20% movement speed" },
  { label: "25%", term: "25% movement speed" },
  { label: "30%", term: "30% movement speed" },
  { label: "35%", term: "35% movement speed" },
];

const VENDOR_GROUPS = [
  {
    title: "Skills, Spirit & Core Stats",
    items: [
      { label: "+Skill Levels", term: "level of skills" },
      { label: "+Spell Skills", term: "all spell skills" },
      { label: "+Minion Skills", term: "minion skills" },
      { label: "+Melee Skills", term: "melee skills" },
      { label: "+Projectile Skills", term: "projectile skills" },
      { label: "+Fire Spell", term: "fire spell skills" },
      { label: "+Cold Spell", term: "cold spell skills" },
      { label: "+Lightning Spell", term: "lightning spell skills" },
      { label: "+Chaos Spell", term: "chaos spell skills" },
      { label: "Spirit", term: "spirit" },
      { label: "Item Rarity", term: "rarity" },
      { label: "Attack Speed", term: "attack speed" },
      { label: "Cast Speed", term: "cast speed" },
      { label: "Max Life", term: "maximum life" },
      { label: "Max Mana", term: "maximum mana" },
    ],
  },
  {
    title: "Resistances & Attributes",
    items: [
      { label: "Fire Res", term: "fire res" },
      { label: "Cold Res", term: "cold res" },
      { label: "Lightning Res", term: "lightning res" },
      { label: "Chaos Res", term: "chaos res" },
      { label: "Strength", term: "strength" },
      { label: "Dexterity", term: "dexterity" },
      { label: "Intelligence", term: "intelligence" },
    ],
  },
  {
    title: "Flat Physical & Elemental Damage",
    items: [
      { label: "Physical Damage", term: "physical damage" },
      { label: "Spell Damage", term: "spell damage" },
      { label: "Elemental Damage", term: "elemental damage" },
      { label: "Fire Damage", term: "fire damage" },
      { label: "Cold Damage", term: "cold damage" },
      { label: "Lightning Damage", term: "lightning damage" },
      { label: "Chaos Damage", term: "chaos damage" },
    ],
  },
  {
    title: "Weapon, Armour & Jewellery Slots",
    items: [
      { label: "Amulets", term: "amulet" },
      { label: "Rings", term: "ring" },
      { label: "Belts", term: "belt" },
      { label: "Wands", term: "wand" },
      { label: "Sceptres", term: "sceptre" },
      { label: "Staves", term: "staff" },
      { label: "Quarterstaves", term: "quarterstaff" },
      { label: "Bows", term: "bow" },
      { label: "Crossbows", term: "crossbow" },
      { label: "Spears", term: "spear" },
      { label: "Daggers", term: "dagger" },
      { label: "1H Maces", term: "one hand mace" },
      { label: "2H Maces", term: "two hand mace" },
      { label: "Talismans", term: "talisman" },
      { label: "Helmets", term: "helmet" },
      { label: "Body Armours", term: "body armour" },
      { label: "Gloves", term: "gloves" },
      { label: "Boots", term: "boots" },
      { label: "Shields", term: "shield" },
      { label: "Bucklers", term: "buckler" },
      { label: "Foci", term: "focus" },
      { label: "Quivers", term: "quiver" },
    ],
  },
];

// Strictly live PoE 2 1.0 items (zero removed PoE 1 / EA currencies or benches)
const EXPEDITION_STASH_GROUPS = [
  {
    title: "High-Value Currency & Orbs",
    items: [
      { label: "Divine Orb", term: "divine orb" },
      { label: "Mirror of Kalandra", term: "mirror of kalandra" },
      { label: "Fracturing Orb", term: "fracturing orb" },
      { label: "Orb of Annulment", term: "annulment" },
      { label: "Chaos Orb", term: "chaos orb" },
      { label: "Exalted Orb", term: "exalted orb" },
      { label: "Vaal Orb", term: "vaal orb" },
      { label: "Regal Orb", term: "regal orb" },
      { label: "Orb of Alchemy", term: "alchemy" },
      { label: "Perfect Jeweller's", term: "perfect jeweller" },
      { label: "Greater Jeweller's", term: "greater jeweller" },
      { label: "Gemcutter's Prism", term: "gemcutter" },
    ],
  },
  {
    title: "High-Value 1.0 Omens",
    items: [
      { label: "Omen of Whittling", term: "whittling" },
      { label: "Sinistral Erasure", term: "sinistral erasure" },
      { label: "Dextral Erasure", term: "dextral erasure" },
      { label: "Sinistral Annulment", term: "sinistral annul" },
      { label: "Dextral Annulment", term: "dextral annul" },
      { label: "Omen of Amelioration", term: "amelioration" },
      { label: "Greater Exaltation", term: "greater exaltation" },
    ],
  },
  {
    title: "Expedition, Jewels & Endgame Bases",
    items: [
      { label: "Expedition Logbook", term: "logbook" },
      { label: "Heavy Belt", term: "heavy belt" },
      { label: "Stellar Amulet", term: "stellar amulet" },
      { label: "Gold Amulet", term: "gold amulet" },
      { label: "Breach Ring", term: "breach ring" },
      { label: "Sapphire Ring", term: "sapphire ring" },
      { label: "Ruby Ring", term: "ruby ring" },
      { label: "Topaz Ring", term: "topaz ring" },
      { label: "Waystone T15/T16", term: "tier 1[56]" },
      { label: "Sapphire/Ruby/Emerald", term: "jewel" },
    ],
  },
];

const SANDBOX_SAMPLES = {
  t16_clean: `Item Class: Waystones
Rarity: Rare
Grim Sanctuary
Waystone (Tier 16)
--------
Revives Available: 2 (augmented)
Pack Size: +28% (augmented)
Monster Effectiveness: +32% (augmented)
Item Rarity: +92% (augmented)
Monster Rarity: +45% (augmented)
Waystone Drop Chance: +180% (augmented)
--------
Item Level: 82
--------
25% more Monster Life
Monsters deal 20% of Damage as Extra Cold
+35% Monster Elemental Resistances
--------
Can be used in a Map Device, allowing you to enter a Map. Waystones can only be used once.`,
  t16_brick: `Item Class: Waystones
Rarity: Rare
Ruined Hollow
Waystone (Tier 16)
--------
Revives Available: 1 (augmented)
Pack Size: +24% (augmented)
Monster Effectiveness: +22% (augmented)
Item Rarity: +68% (augmented)
Waystone Drop Chance: +140% (augmented)
--------
Item Level: 82
--------
Players have 40% less Recovery Rate of Life and Energy Shield
Monster Damage Penetrates 15% Elemental Resistances
Players are periodically Cursed with Temporal Chains
Corrupted`,
  tablet_breach: `Item Class: Tablet
Rarity: Rare
Breach Precursor Tablet
--------
Uses Remaining: 12
--------
Breaches in Map have 14% increased Pack Size
(8-12)% increased Rarity of Items found in Map
Monsters have 15% increased Effectiveness`,
  vendor_boots: `Item Class: Boots
Rarity: Rare
Windrunner Greaves
--------
Quality: +20% (augmented)
Sockets: S S
--------
Requirements: Level 65
Item Level: 81
--------
30% increased Movement Speed
+92 to maximum Life
+41% to Fire Resistance
+38% to Cold Resistance`,
  relic_good: `Item Class: Relic
Rarity: Magic
Seal Relic
--------
+32% to Honour Resistance
24% increased quantity of Relics dropped by Monsters`,
};

const state = {
  domain: "waystone",
  max: 50,
  matchMode: "any", // "any" | "all"
  preset: "es_ci",
  excludedWsIds: new Set(),
  wantedWsIds: new Set(),
  wsSearch: "",
  wsFilter: "all",
  tabletTypes: new Set(),
  wantedTbTexts: new Set(),
  excludedTbTexts: new Set(),
  tbSearch: "",
  wantedRlTexts: new Set(),
  excludedRlTexts: new Set(),
  rlSearch: "",
  rlFilter: "all",
  vendorTerms: new Set(),
  vendorMs: "",
  vendorRare: false,
  vendorMagic: false,
  vendorNormal: false,
  vendorQuality: false,
  vendorSockets: false,
  vendorMinIlvl: "",
  vendorMaxIlvl: "",
  vendorMinClvl: "",
  vendorMaxClvl: "",
  stashTerms: new Set(),
  minTier: "",
  maxTier: "",
  minRev: "",
  ir: "",
  pack: "",
  wd: "",
  mr: "",
  me: "",
  qty: "",
  uses: "",
  tbRare: false,
  tbMagic: false,
  tbNormal: false,
  rare: false,
  magic: false,
  normal: false,
  delir: false,
  uncorr: false,
  corr: false,
  unid: false,
  r10: false,
  opt: true,
  must: "",
  extraExclude: "",
};

let lastCompiledRegex = "";
let lastCompileResult = null;
const $ = (id) => document.getElementById(id);

function parseIntOrUndef(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? Math.floor(n) : undefined;
}

function splitCsv(raw) {
  return String(raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function serializeState() {
  const p = new URLSearchParams();
  p.set("domain", state.domain);
  p.set("max", String(state.max));
  if (state.matchMode !== "any") p.set("mm", state.matchMode);
  if (state.domain === "waystone" && state.preset) p.set("preset", state.preset);
  if (state.excludedWsIds.size) p.set("exclude", [...state.excludedWsIds].join(","));
  if (state.wantedWsIds.size) p.set("wsWant", [...state.wantedWsIds].join(","));
  if (state.tabletTypes.size) p.set("types", [...state.tabletTypes].join(","));
  if (state.wantedTbTexts.size) p.set("tbWant", [...state.wantedTbTexts].join("||"));
  if (state.excludedTbTexts.size) p.set("tmod", [...state.excludedTbTexts].join("||"));
  if (state.wantedRlTexts.size) p.set("rlWant", [...state.wantedRlTexts].join("||"));
  if (state.excludedRlTexts.size) p.set("rlEx", [...state.excludedRlTexts].join("||"));
  if (state.vendorTerms.size) p.set("vn", [...state.vendorTerms].join(","));
  if (state.vendorMs) p.set("vnMs", state.vendorMs);
  if (state.vendorRare) p.set("vnR", "1");
  if (state.vendorMagic) p.set("vnM", "1");
  if (state.vendorNormal) p.set("vnN", "1");
  if (state.vendorQuality) p.set("vnQ", "1");
  if (state.vendorSockets) p.set("vnS", "1");
  if (state.vendorMinIlvl) p.set("vnMinI", state.vendorMinIlvl);
  if (state.vendorMaxIlvl) p.set("vnMaxI", state.vendorMaxIlvl);
  if (state.vendorMinClvl) p.set("vnMinC", state.vendorMinClvl);
  if (state.vendorMaxClvl) p.set("vnMaxC", state.vendorMaxClvl);
  if (state.stashTerms.size) p.set("ex", [...state.stashTerms].join(","));
  if (state.minTier) p.set("minTier", state.minTier);
  if (state.maxTier) p.set("maxTier", state.maxTier);
  if (state.minRev) p.set("minRev", state.minRev);
  if (state.ir) p.set("ir", state.ir);
  if (state.pack) p.set("pack", state.pack);
  if (state.wd) p.set("wd", state.wd);
  if (state.mr) p.set("mr", state.mr);
  if (state.me) p.set("me", state.me);
  if (state.qty) p.set("qty", state.qty);
  if (state.uses) p.set("uses", state.uses);
  if (state.tbRare) p.set("tbR", "1");
  if (state.tbMagic) p.set("tbM", "1");
  if (state.tbNormal) p.set("tbN", "1");
  if (state.rare) p.set("rare", "1");
  if (state.magic) p.set("magic", "1");
  if (state.normal) p.set("normal", "1");
  if (state.delir) p.set("delir", "1");
  if (state.uncorr) p.set("uncorr", "1");
  if (state.corr) p.set("corr", "1");
  if (state.unid) p.set("unid", "1");
  if (state.r10) p.set("r10", "1");
  if (!state.opt) p.set("opt", "0");
  if (state.must.trim()) p.set("want", state.must.trim());
  if (state.extraExclude.trim()) p.set("x", state.extraExclude.trim());
  return p.toString();
}

function applyParamsToState(params) {
  const domain = (params.get("domain") || params.get("d") || "").toLowerCase();
  if (["waystone", "vendor", "tablet", "relic", "item"].includes(domain)) state.domain = domain;
  const max = parseIntOrUndef(params.get("max"));
  if (max === 250 || max === 50) state.max = max;
  state.matchMode = params.get("mm") === "all" ? "all" : "any";
  if (params.has("preset") || params.has("p")) {
    const p = params.get("preset") ?? params.get("p") ?? "";
    state.preset = WAYSTONE_BUILD_PRESETS[p] ? p : "";
  }
  state.excludedWsIds = new Set(splitCsv(params.get("exclude")));
  state.wantedWsIds = new Set(splitCsv(params.get("wsWant")));
  state.tabletTypes = new Set(splitCsv(params.get("types")).filter((t) => TABLET_TYPES.includes(t)));
  const splitPipe = (v) => String(v || "").split("||").map((s) => s.trim()).filter(Boolean);
  state.wantedTbTexts = new Set(splitPipe(params.get("tbWant")));
  state.excludedTbTexts = new Set(splitPipe(params.get("tmod")));
  state.wantedRlTexts = new Set(splitPipe(params.get("rlWant")));
  state.excludedRlTexts = new Set(splitPipe(params.get("rlEx")));
  state.vendorTerms = new Set(splitCsv(params.get("vn")));
  state.vendorMs = params.get("vnMs") || "";
  state.vendorRare = params.get("vnR") === "1";
  state.vendorMagic = params.get("vnM") === "1";
  state.vendorNormal = params.get("vnN") === "1";
  state.vendorQuality = params.get("vnQ") === "1";
  state.vendorSockets = params.get("vnS") === "1";
  state.vendorMinIlvl = params.get("vnMinI") || "";
  state.vendorMaxIlvl = params.get("vnMaxI") || "";
  state.vendorMinClvl = params.get("vnMinC") || "";
  state.vendorMaxClvl = params.get("vnMaxC") || "";
  state.stashTerms = new Set(splitCsv(params.get("ex")));
  state.minTier = params.get("minTier") || params.get("tier") || "";
  state.maxTier = params.get("maxTier") || "";
  state.minRev = params.get("minRev") || "";
  state.ir = params.get("ir") || "";
  state.pack = params.get("pack") || "";
  state.wd = params.get("wd") || "";
  state.mr = params.get("mr") || "";
  state.me = params.get("me") || "";
  state.qty = params.get("qty") || "";
  state.uses = params.get("uses") || "";
  state.tbRare = params.get("tbR") === "1";
  state.tbMagic = params.get("tbM") === "1";
  state.tbNormal = params.get("tbN") === "1";
  state.rare = params.get("rare") === "1";
  state.magic = params.get("magic") === "1";
  state.normal = params.get("normal") === "1";
  state.delir = params.get("delir") === "1";
  state.uncorr = params.get("uncorr") === "1";
  state.corr = params.get("corr") === "1";
  state.unid = params.get("unid") === "1";
  state.r10 = params.get("r10") === "1";
  state.opt = params.get("opt") !== "0";
  state.must = params.get("want") || "";
  state.extraExclude = params.get("x") || "";
}

function loadStateFromUrl() {
  const rawSearch = window.location.search.slice(1);
  const rawHash = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : "";
  const params = new URLSearchParams(rawSearch || rawHash);
  if (![...params.keys()].length) return;
  applyParamsToState(params);
}

function getEffectiveWsExcludedSet() {
  const s = new Set(state.preset ? WAYSTONE_BUILD_PRESETS[state.preset] || [] : []);
  for (const id of state.excludedWsIds) s.add(id);
  for (const id of state.wantedWsIds) s.delete(id);
  return s;
}

function buildCompileInput() {
  const customMust = splitCsv(state.must);
  const customExclude = splitCsv(state.extraExclude);

  const input = {
    domain: state.domain,
    max_chars: state.max,
    round10: state.r10,
    optimize_tokens: state.opt,
  };

  if (state.domain === "waystone") {
    const rarities = [];
    if (state.rare) rarities.push("rare");
    if (state.magic) rarities.push("magic");
    if (state.normal) rarities.push("normal");
    if (rarities.length) input.rarity = rarities;

    const effectiveExclude = getEffectiveWsExcludedSet();
    if (effectiveExclude.size || customExclude.length) {
      input.exclude = [...effectiveExclude, ...customExclude];
    }
    if (state.wantedWsIds.size) {
      input.wanted_mods = [...state.wantedWsIds];
      input.wanted_mods_match = state.matchMode;
    }

    input.min_tier = parseIntOrUndef(state.minTier);
    input.max_tier = parseIntOrUndef(state.maxTier);
    input.min_revives = parseIntOrUndef(state.minRev);
    input.min_item_rarity = parseIntOrUndef(state.ir);
    input.min_pack_size = parseIntOrUndef(state.pack);
    input.min_waystone_drop = parseIntOrUndef(state.wd);
    input.min_monster_rarity = parseIntOrUndef(state.mr);
    input.min_monster_effectiveness = parseIntOrUndef(state.me);

    if (state.delir) input.delirious = true;
    if (state.corr && !state.uncorr) input.corrupted = true;
    if (state.uncorr && !state.corr) input.uncorrupted = true;

    const mustList = [...customMust];
    if (state.unid) mustList.push("unid");
    const qtyNum = parseIntOrUndef(state.qty);
    if (qtyNum && qtyNum > 0) {
      mustList.push(`quan.*${qtyNum}%`);
    }
    if (mustList.length) input.must_match = mustList;
  } else if (state.domain === "vendor") {
    const rarities = [];
    if (state.vendorRare) rarities.push("rare");
    if (state.vendorMagic) rarities.push("magic");
    if (state.vendorNormal) rarities.push("normal");
    if (rarities.length) input.rarity = rarities;
    if (state.vendorQuality) input.quality = true;
    if (state.vendorSockets) input.sockets = true;
    input.min_ilvl = parseIntOrUndef(state.vendorMinIlvl);
    input.max_ilvl = parseIntOrUndef(state.vendorMaxIlvl);
    input.min_clvl = parseIntOrUndef(state.vendorMinClvl);
    input.max_clvl = parseIntOrUndef(state.vendorMaxClvl);

    const selectedTerms = [...state.vendorTerms];
    if (state.vendorMs) selectedTerms.push(state.vendorMs);
    if (selectedTerms.length) {
      if (state.matchMode === "all") input.must_match = [...selectedTerms, ...customMust];
      else {
        input.any_match = selectedTerms;
        if (customMust.length) input.must_match = customMust;
      }
    } else if (customMust.length) {
      input.must_match = customMust;
    }
    if (customExclude.length) input.exclude = customExclude;
  } else if (state.domain === "tablet") {
    const rarities = [];
    if (state.tbRare) rarities.push("rare");
    if (state.tbMagic) rarities.push("magic");
    if (state.tbNormal) rarities.push("normal");
    if (rarities.length) input.rarity = rarities;
    if (state.tabletTypes.size) input.tablet_types = [...state.tabletTypes];
    input.min_uses = parseIntOrUndef(state.uses);

    if (state.wantedTbTexts.size) {
      const wants = [...state.wantedTbTexts];
      if (state.matchMode === "all") input.must_match = [...wants, ...customMust];
      else {
        input.any_match = wants;
        if (customMust.length) input.must_match = customMust;
      }
    } else if (customMust.length) {
      input.must_match = customMust;
    }
    const ex = [...state.excludedTbTexts, ...customExclude];
    if (ex.length) input.exclude = ex;
  } else if (state.domain === "relic") {
    if (state.wantedRlTexts.size) {
      const wants = [...state.wantedRlTexts];
      if (state.matchMode === "all") input.must_match = [...wants, ...customMust];
      else {
        input.any_match = wants;
        if (customMust.length) input.must_match = customMust;
      }
    } else if (customMust.length) {
      input.must_match = customMust;
    }
    const ex = [...state.excludedRlTexts, ...customExclude];
    if (ex.length) input.exclude = ex;
  } else {
    // Expedition & Stash
    const selected = [...state.stashTerms];
    if (selected.length) {
      if (state.matchMode === "all") input.must_match = [...selected, ...customMust];
      else {
        input.any_match = selected;
        if (customMust.length) input.must_match = customMust;
      }
    } else if (customMust.length) {
      input.must_match = customMust;
    }
    if (customExclude.length) input.exclude = customExclude;
  }

  return input;
}

function updateTabCounters() {
  const wsCount = getEffectiveWsExcludedSet().size + state.wantedWsIds.size;
  const vnCount = state.vendorTerms.size + (state.vendorMs ? 1 : 0);
  const tbCount = state.tabletTypes.size + state.wantedTbTexts.size + state.excludedTbTexts.size;
  const rlCount = state.wantedRlTexts.size + state.excludedRlTexts.size;
  const exCount = state.stashTerms.size;

  const setCount = (id, n) => {
    const node = $(id);
    if (!node) return;
    node.textContent = String(n);
    node.classList.toggle("is-zero", n === 0);
  };
  setCount("count-waystone", wsCount);
  setCount("count-vendor", vnCount);
  setCount("count-tablet", tbCount);
  setCount("count-relic", rlCount);
  setCount("count-item", exCount);
}

function syncControlsFromState() {
  for (const btn of document.querySelectorAll("#domain-row .tab-btn")) {
    const active = btn.getAttribute("data-domain") === state.domain;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  }
  for (const btn of document.querySelectorAll("#max-row .chip")) {
    btn.classList.toggle("is-active", Number(btn.getAttribute("data-max")) === state.max);
  }
  for (const btn of document.querySelectorAll(".match-mode-btn")) {
    btn.classList.toggle("is-active", btn.getAttribute("data-match-mode") === state.matchMode);
  }

  $("waystone-controls").classList.toggle("hidden", state.domain !== "waystone");
  $("vendor-controls").classList.toggle("hidden", state.domain !== "vendor");
  $("tablet-controls").classList.toggle("hidden", state.domain !== "tablet");
  $("relic-controls").classList.toggle("hidden", state.domain !== "relic");
  $("item-controls").classList.toggle("hidden", state.domain !== "item");

  // Waystone presets & mod list
  for (const btn of document.querySelectorAll("#preset-row .chip")) {
    btn.classList.toggle("is-active", btn.getAttribute("data-preset") === state.preset);
  }
  const effectiveExclude = getEffectiveWsExcludedSet();
  const wsQuery = state.wsSearch.trim().toLowerCase();
  for (const card of document.querySelectorAll("#ws-mod-list .mod-item")) {
    const id = card.getAttribute("data-mod-id");
    const side = card.getAttribute("data-side");
    const hay = card.getAttribute("data-search") || "";
    const isAvoid = effectiveExclude.has(id);
    const isWant = state.wantedWsIds.has(id);
    card.classList.toggle("is-avoid", isAvoid);
    card.classList.toggle("is-want", isWant);
    const pill = card.querySelector(".mod-state-pill");
    if (pill) pill.textContent = isAvoid ? "Avoid" : isWant ? "Want" : "Ignore";
    const lock = card.querySelector(".mod-preset-lock");
    if (lock) {
      const fromPreset = state.preset && (WAYSTONE_BUILD_PRESETS[state.preset] || []).includes(id) && !state.wantedWsIds.has(id);
      lock.textContent = fromPreset ? "preset" : "";
    }
    let show = true;
    if (wsQuery && !hay.includes(wsQuery)) show = false;
    if (state.wsFilter === "prefix" && side !== "prefix") show = false;
    if (state.wsFilter === "suffix" && side !== "suffix") show = false;
    if (state.wsFilter === "avoid" && !isAvoid) show = false;
    if (state.wsFilter === "want" && !isWant) show = false;
    card.classList.toggle("hidden", !show);
  }
  $("ws-mod-count").textContent = `${effectiveExclude.size} avoid · ${state.wantedWsIds.size} want`;

  // Tablet UI
  for (const btn of document.querySelectorAll("#tablet-types-row .chip")) {
    btn.classList.toggle("is-active", state.tabletTypes.has(btn.getAttribute("data-type")));
  }
  const tbQuery = state.tbSearch.trim().toLowerCase();
  for (const card of document.querySelectorAll("#tb-mod-list .mod-item")) {
    const txt = card.getAttribute("data-tb-text");
    const isWant = state.wantedTbTexts.has(txt);
    const isAvoid = state.excludedTbTexts.has(txt);
    card.classList.toggle("is-want", isWant);
    card.classList.toggle("is-avoid", isAvoid);
    const pill = card.querySelector(".mod-state-pill");
    if (pill) pill.textContent = isWant ? "Want" : isAvoid ? "Avoid" : "Ignore";
    card.classList.toggle("hidden", Boolean(tbQuery && !txt.toLowerCase().includes(tbQuery)));
  }
  for (const btn of document.querySelectorAll("#tb-stier-row .chip")) {
    btn.classList.toggle("is-want", state.wantedTbTexts.has(btn.getAttribute("data-tb-text")));
  }
  $("tb-mod-count").textContent = `${state.excludedTbTexts.size} avoid · ${state.wantedTbTexts.size} want`;

  // Relic UI
  const rlQuery = state.rlSearch.trim().toLowerCase();
  for (const card of document.querySelectorAll("#rl-mod-list .mod-item")) {
    const txt = card.getAttribute("data-rl-text");
    const affix = card.getAttribute("data-affix");
    const isWant = state.wantedRlTexts.has(txt);
    const isAvoid = state.excludedRlTexts.has(txt);
    card.classList.toggle("is-want", isWant);
    card.classList.toggle("is-avoid", isAvoid);
    const pill = card.querySelector(".mod-state-pill");
    if (pill) pill.textContent = isWant ? "Want" : isAvoid ? "Avoid" : "Ignore";
    let show = true;
    if (rlQuery && !txt.toLowerCase().includes(rlQuery)) show = false;
    if (state.rlFilter !== "all" && affix !== state.rlFilter) show = false;
    card.classList.toggle("hidden", !show);
  }
  for (const btn of document.querySelectorAll("#rl-stier-row .chip")) {
    btn.classList.toggle("is-want", state.wantedRlTexts.has(btn.getAttribute("data-rl-text")));
  }
  $("rl-mod-count").textContent = `${state.excludedRlTexts.size} avoid · ${state.wantedRlTexts.size} want`;

  // Vendor & Stash chips
  for (const btn of document.querySelectorAll("#vn-ms-row .chip")) {
    btn.classList.toggle("is-want", btn.getAttribute("data-term") === state.vendorMs);
  }
  for (const btn of document.querySelectorAll("#vn-groups .chip")) {
    btn.classList.toggle("is-want", state.vendorTerms.has(btn.getAttribute("data-term")));
  }
  for (const btn of document.querySelectorAll("#ex-groups .chip")) {
    btn.classList.toggle("is-want", state.stashTerms.has(btn.getAttribute("data-term")));
  }

  // Inputs
  $("ws-min-tier").value = state.minTier;
  $("ws-max-tier").value = state.maxTier;
  $("ws-min-rev").value = state.minRev;
  $("ws-ir").value = state.ir;
  $("ws-pack").value = state.pack;
  $("ws-wd").value = state.wd;
  $("ws-mr").value = state.mr;
  $("ws-me").value = state.me;
  $("ws-qty").value = state.qty;
  $("ws-rare").checked = state.rare;
  $("ws-magic").checked = state.magic;
  $("ws-normal").checked = state.normal;
  $("ws-delir").checked = state.delir;
  $("ws-uncorr").checked = state.uncorr;
  $("ws-corr").checked = state.corr;
  $("ws-unid").checked = state.unid;
  $("ws-r10").checked = state.r10;
  $("ws-opt").checked = state.opt;

  $("vn-rare").checked = state.vendorRare;
  $("vn-magic").checked = state.vendorMagic;
  $("vn-normal").checked = state.vendorNormal;
  $("vn-quality").checked = state.vendorQuality;
  $("vn-sockets").checked = state.vendorSockets;
  $("vn-min-ilvl").value = state.vendorMinIlvl;
  $("vn-max-ilvl").value = state.vendorMaxIlvl;
  $("vn-min-clvl").value = state.vendorMinClvl;
  $("vn-max-clvl").value = state.vendorMaxClvl;

  $("tb-uses").value = state.uses;
  $("tb-rare").checked = state.tbRare;
  $("tb-magic").checked = state.tbMagic;
  $("tb-normal").checked = state.tbNormal;

  $("custom-must").value = state.must;
  $("custom-exclude").value = state.extraExclude;

  updateTabCounters();
}

function compileAndRender() {
  const query = serializeState();
  if (window.history && window.history.replaceState) {
    const nextUrl = query ? `${window.location.pathname}?${query}` : window.location.pathname;
    window.history.replaceState(null, "", nextUrl);
  }

  const input = buildCompileInput();
  const result = compilePoe2Regex(input);
  lastCompileResult = result;
  lastCompiledRegex = result.regex || "";

  const outEl = $("regex-output");
  if (result.regex) {
    outEl.textContent = result.regex;
    outEl.classList.remove("is-empty");
  } else {
    outEl.textContent = "Select a preset, modifier, or filter to compile…";
    outEl.classList.add("is-empty");
  }

  const charBadge = $("char-badge");
  charBadge.textContent = `${result.char_length} / ${result.max_chars} chars`;
  charBadge.style.color =
    result.char_length > result.max_chars
      ? "var(--fm-crimson)"
      : result.char_length > 50
        ? "var(--fm-gold-bright)"
        : "var(--fm-emerald)";

  const meterHint = $("meter-hint");
  if (result.char_length > 250) {
    meterHint.textContent = `${result.char_length} / 250 EXCEEDED`;
  } else if (result.char_length > 50) {
    meterHint.textContent = `${result.char_length} / 50 (extended mode <= 250)`;
  } else {
    meterHint.textContent = `${result.char_length} / 50 universal · 250 max`;
  }

  const pct = Math.min(100, Math.round((result.char_length / Math.max(1, result.max_chars)) * 100));
  const meter = $("meter-fill");
  meter.style.width = `${pct}%`;
  meter.className =
    "meter-fill" +
    (result.char_length > result.max_chars ? " is-over" : result.char_length > 50 || pct >= 85 ? " is-warn" : "");

  const statusRow = $("status-row");
  const fpOk = result.false_positives === 0;
  statusRow.replaceChildren(
    el("span", `pill-badge ${fpOk ? "pill-emerald" : "pill-crimson"}`, `${result.false_positives} FP · ${result.false_negatives} FN`),
    el("span", `pill-badge ${result.within_client_limit ? "pill-teal" : "pill-crimson"}`, result.within_client_limit ? "Client Safe" : "Over Limit"),
    el("span", "pill-badge pill-gold", result.domain.toUpperCase()),
  );
  const heroBadge = $("hero-fp-badge");
  if (heroBadge) {
    heroBadge.textContent = fpOk ? "0-FP Header Verified" : `${result.false_positives} Header Collision`;
    heroBadge.className = `pill-badge ${fpOk ? "pill-emerald" : "pill-crimson"}`;
  }

  $("clause-count").textContent = String(result.clauses.length);
  const clauseList = $("clause-list");
  clauseList.replaceChildren();
  for (const c of result.clauses) {
    const li = el("li", `clause-item${c.negated ? " is-negated" : ""}`);
    li.appendChild(el("span", "", c.label));
    li.appendChild(el("code", "", c.formatted));
    clauseList.appendChild(li);
  }
  if (!result.clauses.length) {
    const li = el("li", "clause-item");
    li.appendChild(el("span", "", "No active clauses yet."));
    clauseList.appendChild(li);
  }

  const warnContainer = $("warn-container");
  warnContainer.replaceChildren();
  const warnings = [...(result.warnings || [])];
  if (state.domain === "waystone" && state.qty && parseIntOrUndef(state.qty)) {
    warnings.push("Note: PoE 2 1.0 Waystones primarily roll Item Rarity & Monster Effectiveness; Item Quantity % is added as a custom regex clause.");
  }
  if (result.char_length > 50 && result.char_length <= 250) {
    warnings.push("Regex exceeds the 50-char universal limit; verify it fits in your target PoE 2 search bar (up to 250 chars supported in stash tabs).");
  }
  if (warnings.length) {
    const box = el("div", "warn-box");
    for (const w of warnings) box.appendChild(el("div", "", w));
    warnContainer.appendChild(box);
  }

  syncControlsFromState();
  runSandboxTest();
  return result;
}

// ============ PO2 CLIENT SEARCH PARSER & SANDBOX TESTER ============
function tokenizePoe2Search(regexStr) {
  const tokens = [];
  const src = String(regexStr || "").trim();
  let i = 0;
  while (i < src.length) {
    while (i < src.length && /\s/.test(src[i])) i++;
    if (i >= src.length) break;
    if (src[i] === '"') {
      i++;
      let buf = "";
      while (i < src.length && src[i] !== '"') {
        buf += src[i++];
      }
      if (src[i] === '"') i++;
      if (buf) tokens.push(buf);
    } else {
      let buf = "";
      while (i < src.length && !/\s/.test(src[i])) {
        buf += src[i++];
      }
      if (buf) tokens.push(buf);
    }
  }
  return tokens.map((raw) => {
    const negated = raw.startsWith("!");
    const pattern = negated ? raw.slice(1) : raw;
    return { raw, negated, pattern };
  });
}

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function runSandboxTest() {
  const text = $("sandbox-text").value || "";
  const verdict = $("sandbox-verdict");
  const trace = $("sandbox-trace");
  const preview = $("sandbox-preview");
  trace.replaceChildren();

  if (!lastCompiledRegex) {
    verdict.className = "verdict-banner";
    verdict.textContent = "Compile a regex above to test items.";
    preview.textContent = text || "Highlighted token matches will appear here.";
    return;
  }
  if (!text.trim()) {
    verdict.className = "verdict-banner";
    verdict.textContent = "Paste an item or click a sample button above.";
    preview.textContent = "Highlighted token matches will appear here.";
    return;
  }

  const lines = text.split(/\r?\n/);
  const clauses = tokenizePoe2Search(lastCompiledRegex);
  let allPass = true;
  const spans = []; // { start, end, kind: "want" | "avoid" }

  for (const c of clauses) {
    let re = null;
    try {
      re = new RegExp(c.pattern, "i");
    } catch {
      re = null;
    }

    const li = el("li", "trace-item");
    if (!re) {
      allPass = false;
      li.classList.add("fail");
      li.appendChild(el("code", "", c.raw));
      li.appendChild(el("span", "trace-hit", "Invalid JS RegExp syntax in clause."));
      trace.appendChild(li);
      continue;
    }

    let matchedLine = null;
    let matchedText = null;
    for (const line of lines) {
      const m = re.exec(line);
      if (m) {
        matchedLine = line;
        matchedText = m[0];
        const globalRe = new RegExp(c.pattern, "ig");
        let gm;
        const lineStart = text.indexOf(line);
        if (lineStart !== -1) {
          while ((gm = globalRe.exec(line)) !== null) {
            if (!gm[0]) { globalRe.lastIndex++; continue; }
            spans.push({
              start: lineStart + gm.index,
              end: lineStart + gm.index + gm[0].length,
              kind: c.negated ? "avoid" : "want",
            });
          }
        }
        break;
      }
    }

    const passed = c.negated ? !matchedLine : Boolean(matchedLine);
    if (!passed) allPass = false;
    li.classList.add(passed ? "pass" : "fail");

    const head = el("div", "");
    head.appendChild(el("strong", "", passed ? "PASS · " : "FAIL · "));
    head.appendChild(el("code", "", c.negated ? `"!${c.pattern}"` : c.raw));
    li.appendChild(head);

    if (matchedLine) {
      li.appendChild(
        el(
          "span",
          "trace-hit",
          `${c.negated ? "Excluded hit" : "Matched"} "${matchedText}" in: ${matchedLine}`,
        ),
      );
    } else {
      li.appendChild(
        el("span", "trace-hit", c.negated ? "No excluded modifier found." : "No matching line found."),
      );
    }
    trace.appendChild(li);
  }

  verdict.className = `verdict-banner ${allPass ? "is-match" : "is-reject"}`;
  verdict.textContent = allPass
    ? "MATCHES — Item stays highlighted in PoE 2"
    : "REJECTED — Item is dimmed / filtered out";

  // Build highlighted preview safely without overlapping spans
  spans.sort((a, b) => a.start - b.start || (a.kind === "avoid" ? -1 : 1));
  let html = "";
  let cursor = 0;
  for (const sp of spans) {
    if (sp.start < cursor) continue;
    html += escapeHtml(text.slice(cursor, sp.start));
    html += `<span class="${sp.kind === "avoid" ? "hl-avoid" : "hl-want"}">${escapeHtml(text.slice(sp.start, sp.end))}</span>`;
    cursor = sp.end;
  }
  html += escapeHtml(text.slice(cursor));
  preview.innerHTML = html;
}

// ============ LOCAL STORAGE CUSTOM PRESETS ============
function readSavedPresets() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeSavedPresets(list) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {}
}

function renderSavedPresets() {
  const wrap = $("saved-presets-list");
  wrap.replaceChildren();
  const list = readSavedPresets();
  if (!list.length) {
    wrap.appendChild(el("span", "group-meta", "No saved presets yet. Click “Save Preset” above to store your current regex."));
    return;
  }
  list.forEach((item, idx) => {
    const chip = el("span", "saved-preset-chip");
    const loadBtn = el("button", "", item.name);
    loadBtn.type = "button";
    loadBtn.title = `Load ${item.name} (${item.domain})`;
    loadBtn.addEventListener("click", () => {
      applyParamsToState(new URLSearchParams(item.query));
      compileAndRender();
    });
    const delBtn = el("button", "del-btn", "×");
    delBtn.type = "button";
    delBtn.title = "Delete preset";
    delBtn.addEventListener("click", () => {
      const next = readSavedPresets().filter((_, i) => i !== idx);
      writeSavedPresets(next);
      renderSavedPresets();
    });
    chip.appendChild(loadBtn);
    chip.appendChild(delBtn);
    wrap.appendChild(chip);
  });
}

function copyText(text, btn, defaultLabel, tempLabel = "Copied!") {
  if (!text || !btn) return;
  const flash = () => {
    btn.textContent = tempLabel;
    btn.classList.add("is-copied");
    window.clearTimeout(btn._copyTimer);
    btn._copyTimer = window.setTimeout(() => {
      btn.textContent = defaultLabel;
      btn.classList.remove("is-copied");
    }, 1400);
  };
  const fallback = () => {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      flash();
    } catch {}
  };
  if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(flash).catch(fallback);
  } else {
    fallback();
  }
}

function safeMdUrl(url) {
  return String(url).replace(/\(/g, "%28").replace(/\)/g, "%29");
}

function buildRegexSummaryLine() {
  const parts = [];
  if (state.domain === "waystone") {
    if (state.preset) parts.push(`Preset: ${PRESET_LABELS[state.preset] || state.preset}`);
    const effEx = getEffectiveWsExcludedSet().size;
    if (effEx) parts.push(`Avoid: ${effEx}`);
    if (state.wantedWsIds.size) parts.push(`Want: ${state.wantedWsIds.size} (${state.matchMode.toUpperCase()})`);
    if (state.minTier) parts.push(`T${state.minTier}${state.maxTier ? `-${state.maxTier}` : "+"}`);
    if (state.minRev) parts.push(`${state.minRev}+ revives`);
    if (state.ir) parts.push(`${state.ir}%+ rarity`);
    if (state.pack) parts.push(`${state.pack}%+ pack`);
  } else if (state.domain === "vendor") {
    const vnCount = state.vendorTerms.size + (state.vendorMs ? 1 : 0);
    if (vnCount) parts.push(`${vnCount} filter${vnCount === 1 ? "" : "s"} (${state.matchMode.toUpperCase()})`);
    if (state.vendorMs) parts.push(`MS: ${state.vendorMs}`);
    if (state.vendorMinIlvl) parts.push(`ilvl ${state.vendorMinIlvl}+`);
  } else if (state.domain === "tablet") {
    if (state.tabletTypes.size) parts.push(`Types: ${[...state.tabletTypes].join(", ")}`);
    if (state.wantedTbTexts.size) parts.push(`Want: ${state.wantedTbTexts.size}`);
    if (state.excludedTbTexts.size) parts.push(`Avoid: ${state.excludedTbTexts.size}`);
    if (state.uses) parts.push(`${state.uses}+ uses`);
  } else if (state.domain === "relic") {
    if (state.wantedRlTexts.size) parts.push(`Want: ${state.wantedRlTexts.size}`);
    if (state.excludedRlTexts.size) parts.push(`Avoid: ${state.excludedRlTexts.size}`);
  } else {
    if (state.stashTerms.size) parts.push(`${state.stashTerms.size} stash highlight${state.stashTerms.size === 1 ? "" : "s"} (${state.matchMode.toUpperCase()})`);
  }
  if (state.must.trim()) parts.push(`Custom want: ${state.must.trim()}`);
  if (state.extraExclude.trim()) parts.push(`Custom avoid: ${state.extraExclude.trim()}`);
  return parts.join(" · ");
}

function findModBySubstring(catalog, substr) {
  const lc = substr.toLowerCase();
  return catalog.find((m) => m.text.toLowerCase().includes(lc));
}

function buildStaticUi() {
  // Waystone presets
  const presetRow = $("preset-row");
  for (const key of Object.keys(WAYSTONE_BUILD_PRESETS)) {
    const btn = el("button", "chip is-danger", PRESET_LABELS[key] || key);
    btn.type = "button";
    btn.setAttribute("data-preset", key);
    btn.addEventListener("click", () => {
      state.preset = state.preset === key ? "" : key;
      compileAndRender();
    });
    presetRow.appendChild(btn);
  }

  // Waystone 32-mod list (Ignore -> Avoid -> Want -> Ignore)
  const wsList = $("ws-mod-list");
  for (const mod of WAYSTONE_MODS) {
    const card = el("button", "mod-item");
    card.type = "button";
    card.setAttribute("data-mod-id", mod.id);
    card.setAttribute("data-side", mod.side);
    const hay = [mod.text, mod.affixName || "", mod.token || "", ...(mod.aliases || [])].join(" ").toLowerCase();
    card.setAttribute("data-search", hay);
    card.appendChild(el("span", "", mod.text.replace(/\n/g, " / ")));
    const meta = el("div", "mod-item-meta");
    const left = el("span", "", `${mod.side} · tok: ${mod.token || "auto"}`);
    const right = el("span", "");
    right.appendChild(el("span", "mod-preset-lock", ""));
    right.appendChild(document.createTextNode(" "));
    right.appendChild(el("span", "mod-state-pill", "Ignore"));
    meta.appendChild(left);
    meta.appendChild(right);
    card.appendChild(meta);
    card.addEventListener("click", () => {
      const effectiveExclude = getEffectiveWsExcludedSet();
      const inPreset = state.preset && (WAYSTONE_BUILD_PRESETS[state.preset] || []).includes(mod.id);
      if (state.wantedWsIds.has(mod.id)) {
        state.wantedWsIds.delete(mod.id);
        state.excludedWsIds.delete(mod.id);
      } else if (effectiveExclude.has(mod.id)) {
        state.excludedWsIds.delete(mod.id);
        state.wantedWsIds.add(mod.id);
      } else {
        if (inPreset) state.wantedWsIds.delete(mod.id);
        state.excludedWsIds.add(mod.id);
      }
      compileAndRender();
    });
    wsList.appendChild(card);
  }

  // Vendor MS chips
  const msRow = $("vn-ms-row");
  for (const opt of VENDOR_MS_OPTIONS) {
    const btn = el("button", "chip", opt.label);
    btn.type = "button";
    btn.setAttribute("data-term", opt.term);
    btn.addEventListener("click", () => {
      state.vendorMs = state.vendorMs === opt.term ? "" : opt.term;
      compileAndRender();
    });
    msRow.appendChild(btn);
  }

  // Vendor mod & slot groups
  const vnGroups = $("vn-groups");
  for (const grp of VENDOR_GROUPS) {
    const sec = el("div", "sub-section");
    sec.appendChild(el("h4", "sub-title", grp.title));
    const row = el("div", "chip-row");
    for (const item of grp.items) {
      const btn = el("button", "chip", item.label);
      btn.type = "button";
      btn.setAttribute("data-term", item.term);
      btn.addEventListener("click", () => {
        if (state.vendorTerms.has(item.term)) state.vendorTerms.delete(item.term);
        else state.vendorTerms.add(item.term);
        compileAndRender();
      });
      row.appendChild(btn);
    }
    sec.appendChild(row);
    vnGroups.appendChild(sec);
  }

  // Tablet types
  const ttRow = $("tablet-types-row");
  for (const type of TABLET_TYPES) {
    const btn = el("button", "chip", type.charAt(0).toUpperCase() + type.slice(1));
    btn.type = "button";
    btn.setAttribute("data-type", type);
    btn.addEventListener("click", () => {
      if (state.tabletTypes.has(type)) state.tabletTypes.delete(type);
      else state.tabletTypes.add(type);
      compileAndRender();
    });
    ttRow.appendChild(btn);
  }

  // Tablet S-tier quick chips
  const tbStier = $("tb-stier-row");
  for (const h of TABLET_STIER_HIGHLIGHTS) {
    const mod = findModBySubstring(POE2_TABLET_MODS, h.match);
    if (!mod) continue;
    const btn = el("button", "chip chip-sm", h.label);
    btn.type = "button";
    btn.setAttribute("data-tb-text", mod.text);
    btn.addEventListener("click", () => {
      if (state.wantedTbTexts.has(mod.text)) state.wantedTbTexts.delete(mod.text);
      else {
        state.excludedTbTexts.delete(mod.text);
        state.wantedTbTexts.add(mod.text);
      }
      compileAndRender();
    });
    tbStier.appendChild(btn);
  }

  // Tablet 86-mod picker (Ignore -> Want -> Avoid -> Ignore)
  const tbList = $("tb-mod-list");
  for (const mod of POE2_TABLET_MODS) {
    const card = el("button", "mod-item");
    card.type = "button";
    card.setAttribute("data-tb-text", mod.text);
    card.appendChild(el("span", "", mod.text));
    const meta = el("div", "mod-item-meta");
    meta.appendChild(el("span", "", `tok: ${mod.token}`));
    meta.appendChild(el("span", "mod-state-pill", "Ignore"));
    card.appendChild(meta);
    card.addEventListener("click", () => {
      if (state.wantedTbTexts.has(mod.text)) {
        state.wantedTbTexts.delete(mod.text);
        state.excludedTbTexts.add(mod.text);
      } else if (state.excludedTbTexts.has(mod.text)) {
        state.excludedTbTexts.delete(mod.text);
      } else {
        state.wantedTbTexts.add(mod.text);
      }
      compileAndRender();
    });
    tbList.appendChild(card);
  }

  // Relic S-tier quick chips
  const rlStier = $("rl-stier-row");
  for (const h of RELIC_STIER_HIGHLIGHTS) {
    const mod = findModBySubstring(POE2_RELIC_MODS, h.match);
    if (!mod) continue;
    const btn = el("button", "chip chip-sm", h.label);
    btn.type = "button";
    btn.setAttribute("data-rl-text", mod.text);
    btn.addEventListener("click", () => {
      if (state.wantedRlTexts.has(mod.text)) state.wantedRlTexts.delete(mod.text);
      else {
        state.excludedRlTexts.delete(mod.text);
        state.wantedRlTexts.add(mod.text);
      }
      compileAndRender();
    });
    rlStier.appendChild(btn);
  }

  // Relic 31-mod picker (Ignore -> Want -> Avoid -> Ignore)
  const rlList = $("rl-mod-list");
  for (const mod of POE2_RELIC_MODS) {
    const card = el("button", "mod-item");
    card.type = "button";
    card.setAttribute("data-rl-text", mod.text);
    card.setAttribute("data-affix", mod.affix);
    card.appendChild(el("span", "", mod.text));
    const meta = el("div", "mod-item-meta");
    meta.appendChild(el("span", "", `${mod.affix.toLowerCase()} · tok: ${mod.token}`));
    meta.appendChild(el("span", "mod-state-pill", "Ignore"));
    card.appendChild(meta);
    card.addEventListener("click", () => {
      if (state.wantedRlTexts.has(mod.text)) {
        state.wantedRlTexts.delete(mod.text);
        state.excludedRlTexts.add(mod.text);
      } else if (state.excludedRlTexts.has(mod.text)) {
        state.excludedRlTexts.delete(mod.text);
      } else {
        state.wantedRlTexts.add(mod.text);
      }
      compileAndRender();
    });
    rlList.appendChild(card);
  }

  // Expedition & Stash groups
  const exGroups = $("ex-groups");
  for (const grp of EXPEDITION_STASH_GROUPS) {
    const sec = el("div", "sub-section");
    sec.appendChild(el("h4", "sub-title", grp.title));
    const row = el("div", "chip-row");
    for (const item of grp.items) {
      const btn = el("button", "chip", item.label);
      btn.type = "button";
      btn.setAttribute("data-term", item.term);
      btn.addEventListener("click", () => {
        if (state.stashTerms.has(item.term)) state.stashTerms.delete(item.term);
        else state.stashTerms.add(item.term);
        compileAndRender();
      });
      row.appendChild(btn);
    }
    sec.appendChild(row);
    exGroups.appendChild(sec);
  }

  // Tabs, Max, Match Mode
  for (const btn of document.querySelectorAll("#domain-row .tab-btn")) {
    btn.addEventListener("click", () => {
      state.domain = btn.getAttribute("data-domain") || "waystone";
      compileAndRender();
    });
  }
  for (const btn of document.querySelectorAll("#max-row .chip")) {
    btn.addEventListener("click", () => {
      state.max = Number(btn.getAttribute("data-max")) || 50;
      compileAndRender();
    });
  }
  for (const btn of document.querySelectorAll(".match-mode-btn")) {
    btn.addEventListener("click", () => {
      state.matchMode = btn.getAttribute("data-match-mode") === "all" ? "all" : "any";
      compileAndRender();
    });
  }

  // Waystone search & filter chips
  $("ws-search").addEventListener("input", (ev) => {
    state.wsSearch = ev.target.value;
    syncControlsFromState();
  });
  for (const btn of document.querySelectorAll("#ws-filter-row .chip")) {
    btn.addEventListener("click", () => {
      state.wsFilter = btn.getAttribute("data-ws-filter") || "all";
      for (const b of document.querySelectorAll("#ws-filter-row .chip")) b.classList.remove("is-active");
      btn.classList.add("is-active");
      syncControlsFromState();
    });
  }

  $("tb-search").addEventListener("input", (ev) => {
    state.tbSearch = ev.target.value;
    syncControlsFromState();
  });
  $("rl-search").addEventListener("input", (ev) => {
    state.rlSearch = ev.target.value;
    syncControlsFromState();
  });
  for (const btn of document.querySelectorAll("#rl-filter-row .chip")) {
    btn.addEventListener("click", () => {
      state.rlFilter = btn.getAttribute("data-rl-filter") || "all";
      for (const b of document.querySelectorAll("#rl-filter-row .chip")) b.classList.remove("is-active");
      btn.classList.add("is-active");
      syncControlsFromState();
    });
  }

  // Quick buttons
  $("btn-clear-preset").addEventListener("click", () => {
    state.preset = "";
    state.excludedWsIds.clear();
    state.wantedWsIds.clear();
    compileAndRender();
  });
  $("btn-boss-rush").addEventListener("click", () => {
    state.minTier = "15";
    state.maxTier = "16";
    state.rare = true;
    state.me = "25";
    compileAndRender();
  });

  // Numeric & text bindings
  const textBindings = [
    ["ws-min-tier", "minTier"],
    ["ws-max-tier", "maxTier"],
    ["ws-min-rev", "minRev"],
    ["ws-ir", "ir"],
    ["ws-pack", "pack"],
    ["ws-wd", "wd"],
    ["ws-mr", "mr"],
    ["ws-me", "me"],
    ["ws-qty", "qty"],
    ["vn-min-ilvl", "vendorMinIlvl"],
    ["vn-max-ilvl", "vendorMaxIlvl"],
    ["vn-min-clvl", "vendorMinClvl"],
    ["vn-max-clvl", "vendorMaxClvl"],
    ["tb-uses", "uses"],
    ["custom-must", "must"],
    ["custom-exclude", "extraExclude"],
  ];
  for (const [id, key] of textBindings) {
    $(id).addEventListener("input", (ev) => {
      state[key] = ev.target.value;
      compileAndRender();
    });
  }

  const boolBindings = [
    ["ws-rare", "rare"],
    ["ws-magic", "magic"],
    ["ws-normal", "normal"],
    ["ws-delir", "delir"],
    ["ws-uncorr", "uncorr"],
    ["ws-corr", "corr"],
    ["ws-unid", "unid"],
    ["ws-r10", "r10"],
    ["ws-opt", "opt"],
    ["vn-rare", "vendorRare"],
    ["vn-magic", "vendorMagic"],
    ["vn-normal", "vendorNormal"],
    ["vn-quality", "vendorQuality"],
    ["vn-sockets", "vendorSockets"],
    ["tb-rare", "tbRare"],
    ["tb-magic", "tbMagic"],
    ["tb-normal", "tbNormal"],
  ];
  for (const [id, key] of boolBindings) {
    $(id).addEventListener("change", (ev) => {
      state[key] = Boolean(ev.target.checked);
      compileAndRender();
    });
  }

  // Output actions
  $("btn-copy-regex").addEventListener("click", () => {
    if (lastCompiledRegex) copyText(lastCompiledRegex, $("btn-copy-regex"), "Copy Regex");
  });
  $("btn-copy-link").addEventListener("click", () => {
    const query = serializeState();
    const shareUrl = `${window.location.origin}${window.location.pathname}${query ? `?${query}` : ""}`;
    copyText(shareUrl, $("btn-copy-link"), "Copy Share Link", "Copied!");
  });
  $("btn-copy-markdown")?.addEventListener("click", () => {
    if (!lastCompiledRegex) return;
    const query = serializeState();
    const shareUrl = safeMdUrl(`https://exilemcp.com/regex/${query ? `?${query}` : ""}`);
    const len = lastCompileResult ? lastCompileResult.char_length : lastCompiledRegex.length;
    const maxChars = lastCompileResult ? lastCompileResult.max_chars : state.max;
    const fpLabel = lastCompileResult && lastCompileResult.false_positives > 0
      ? `${lastCompileResult.false_positives} FP`
      : "0-FP verified";
    const domainNames = {
      waystone: "Waystone",
      vendor: "Vendor / Shop",
      tablet: "Precursor Tablet",
      relic: "Sekhemas Relic",
      item: "Expedition & Stash",
    };
    const domainLabel = domainNames[state.domain] || (state.domain.charAt(0).toUpperCase() + state.domain.slice(1));
    const summary = buildRegexSummaryLine();
    const lines = [
      `**PoE 2 ${domainLabel} Regex** (\`${len} / ${maxChars} chars\` · ${fpLabel})`,
    ];
    if (summary) lines.push(summary);
    lines.push("```", lastCompiledRegex, "```", `[Built with exilemcp.com/regex/](${shareUrl})`);
    copyText(lines.join("\n"), $("btn-copy-markdown"), "Copy for Reddit / Discord", "Copied!");
  });
  $("btn-save-preset").addEventListener("click", () => {
    const defaultName = `${state.domain.toUpperCase()} (${new Date().toLocaleDateString()})`;
    const name = window.prompt("Name this custom regex preset:", defaultName);
    if (!name || !name.trim()) return;
    const list = readSavedPresets();
    list.unshift({ name: name.trim().slice(0, 32), domain: state.domain, query: serializeState() });
    writeSavedPresets(list.slice(0, 12));
    renderSavedPresets();
  });
  $("btn-reset").addEventListener("click", () => {
    state.domain = "waystone";
    state.max = 50;
    state.matchMode = "any";
    state.preset = "es_ci";
    state.excludedWsIds.clear();
    state.wantedWsIds.clear();
    state.tabletTypes.clear();
    state.wantedTbTexts.clear();
    state.excludedTbTexts.clear();
    state.wantedRlTexts.clear();
    state.excludedRlTexts.clear();
    state.vendorTerms.clear();
    state.vendorMs = "";
    state.vendorRare = state.vendorMagic = state.vendorNormal = state.vendorQuality = state.vendorSockets = false;
    state.vendorMinIlvl = state.vendorMaxIlvl = state.vendorMinClvl = state.vendorMaxClvl = "";
    state.stashTerms.clear();
    state.minTier = state.maxTier = state.minRev = state.ir = state.pack = state.wd = state.mr = state.me = state.qty = state.uses = "";
    state.tbRare = state.tbMagic = state.tbNormal = false;
    state.rare = state.magic = state.normal = state.delir = state.uncorr = state.corr = state.unid = state.r10 = false;
    state.opt = true;
    state.must = state.extraExclude = "";
    compileAndRender();
  });
  $("btn-copy-install").addEventListener("click", () => {
    copyText("npx -y exile-mcp@latest init", $("btn-copy-install"), "Copy");
  });

  // Sandbox tester bindings
  $("sandbox-text").addEventListener("input", runSandboxTest);
  for (const btn of document.querySelectorAll("[data-sample]")) {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-sample");
      if (key && SANDBOX_SAMPLES[key]) {
        $("sandbox-text").value = SANDBOX_SAMPLES[key];
        runSandboxTest();
      }
    });
  }
}

loadStateFromUrl();
buildStaticUi();
renderSavedPresets();
// Preload a sample T16 Waystone in the sandbox so users immediately see the live tester in action
$("sandbox-text").value = SANDBOX_SAMPLES.t16_clean;
compileAndRender();
