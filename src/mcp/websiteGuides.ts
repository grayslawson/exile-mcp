/**
 * Canonical catalog and pure matching helpers for interactive PoE 2 1.0.1
 * field manuals hosted at https://exilemcp.com.
 *
 * Every slug in this module is asserted against `website/src/data/guides.ts`
 * by `src/mcp/websiteGuides.test.ts` so MCP tool responses never emit dead links.
 */

export const EXILEMCP_SITE_URL = "https://exilemcp.com";
export const FARMING_HUB_URL = `${EXILEMCP_SITE_URL}/farming/`;
export const BUILDS_HUB_URL = `${EXILEMCP_SITE_URL}/builds/`;
export const CRAFTING_HUB_URL = `${EXILEMCP_SITE_URL}/crafting/`;

export type WebsiteGuideSection = "farming" | "builds" | "crafting";

export interface WebsiteGuideRef {
  title: string;
  url: string;
  slug: string;
  category: string;
}

export interface WebsiteGuideCompact {
  url: string;
  title: string;
  hub: string;
}

export interface WebsiteGuidesBlock {
  hub: string;
  guides: WebsiteGuideRef[];
}

export interface WebsiteGuideCatalogEntry {
  slug: string;
  title: string;
  category: string;
  keywords: readonly string[];
  aliases?: readonly string[];
}

export interface BuildWebsiteGuideCatalogEntry extends WebsiteGuideCatalogEntry {
  ascendancy: string;
  className: string;
  skills: readonly string[];
}

export interface BuildWebsiteGuideQuery {
  ascendancy?: string;
  className?: string;
  skill?: string;
  query?: string;
}

export function resolveWebsiteGuideUrl(section: WebsiteGuideSection, slug: string): string {
  return `${EXILEMCP_SITE_URL}/${section}/${slug}/`;
}

export function toWebsiteGuideCompact(ref: WebsiteGuideRef, hub: string): WebsiteGuideCompact {
  return { url: ref.url, title: ref.title, hub };
}

export const FARMING_WEBSITE_GUIDES: readonly WebsiteGuideCatalogEntry[] = [
  {
    slug: "juiced-breach",
    title: "Most Lucrative Breach Farming Guide",
    category: "Breach",
    keywords: ["breach", "wombgift", "breachstone", "xesht", "splinter", "juiced", "atlas", "regex"],
    aliases: ["breach", "breach-delirium-packsize"],
  },
  {
    slug: "juiced-expedition",
    title: "Juiced Expedition Farming Guide",
    category: "Expedition",
    keywords: ["expedition", "logbook", "logbooks", "verisium", "olroth", "tujen", "rog", "juiced"],
    aliases: ["expedition-logbooks"],
  },
  {
    slug: "expedition-tablet-farming",
    title: "Expedition Tablet Farming & Crafting Guide",
    category: "Expedition",
    keywords: [
      "expedition tablet",
      "expedition tablets",
      "tablet farming",
      "irradiated tablet",
      "irradiated",
      "mountain mastery",
      "cultivate the sea",
      "partial translations",
      "unexpected missions",
      "verisium remnant",
      "runic modifier",
      "tablet crafting",
      "bawloch",
    ],
    aliases: ["expedition-tablet-farming-irradiated"],
  },
  {
    slug: "nuke-zone-expedition",
    title: "Nuke Zone Expedition Field Manual (100% More Effectiveness)",
    category: "Expedition",
    keywords: [
      "nuke zone",
      "nuke zone expedition",
      "100% more effectiveness",
      "effectiveness",
      "cleansed nexus",
      "expedition",
      "jado",
      "partial translations",
      "doryani",
      "fubgun",
      "verisium",
      "calculated investment",
    ],
    aliases: ["nuke-zone-expedition-fubgun"],
  },
  {
    slug: "nuke-zone-abyss",
    title: "Nuke Zone Abyss Field Manual (Doryani 8-Mod & Ulaman)",
    category: "Abyss",
    keywords: [
      "nuke zone",
      "nuke zone abyss",
      "abyss",
      "doryani",
      "8 mod",
      "ulaman",
      "agitation",
      "armaments of evil",
      "transcendental incitement",
      "fubgun",
      "cleansed",
    ],
    aliases: ["nuke-zone-abyss-fubgun"],
  },
  {
    slug: "sanguar-hunting-grounds",
    title: "Sanguar Hunting Grounds, Bat Idol & Essences",
    category: "Strongboxes",
    keywords: [
      "sanguar",
      "hunting grounds",
      "sanguar hunting grounds",
      "bat idol",
      "bloodbound feeder",
      "sanguar's touch",
      "anoint in blood",
      "crimson wildwood",
      "essence of the sanguar",
      "bloodbound essence",
      "on the wind",
      "rogue exile",
      "strongboxes",
    ],
    aliases: ["sanguar-hunting-grounds-bat-idol"],
  },
  {
    slug: "corrupted-nexus-cleansed",
    title: "Corrupted Nexus, Cleansed Atlas & Fracturing Orbs",
    category: "Conquerors",
    keywords: [
      "corrupted nexus",
      "cleansed",
      "cleansed atlas",
      "cleansed maps",
      "fracturing orb",
      "fracturing orbs",
      "doryani's science",
      "source of corruption",
      "eater of flesh",
      "pale angel",
      "skittermind",
      "ilvl 82",
    ],
    aliases: ["corrupted-nexus-cleansed-fracturing"],
  },
  {
    slug: "city-expedition",
    title: "City Expedition Field Manual (Vaal & Ezomyte)",
    category: "Expedition",
    keywords: [
      "city expedition",
      "vaal city",
      "ezomyte city",
      "grand mirror",
      "hilda",
      "doryani",
      "uncoveringexile",
      "verisium",
      "remnant",
      "gaining traction",
      "surpassing",
      "expedition",
    ],
    aliases: ["city-expedition-uncoveringexile"],
  },
  {
    slug: "juiced-tablets",
    title: "Juiced Precursor Tablet Farming Guide",
    category: "Tablets",
    keywords: ["tablets", "tablet", "precursor", "irradiated", "waystone", "waystones", "shrine", "juiced"],
    aliases: ["juiced-tablets"],
  },
  {
    slug: "conquerors-castle-hopping",
    title: "Conquerors: Castle Hopping & Sevira",
    category: "Conquerors",
    keywords: [
      "conquerors",
      "conquerors of wraeclast",
      "sevira",
      "castle",
      "castle hopping",
      "castle sieges",
      "warlords",
      "rathmire",
      "lazarin",
      "morukoa",
      "fortress",
      "treasury reforging",
      "atlas commanders",
    ],
    aliases: ["conquerors-fortress-pinnacle"],
  },
  {
    slug: "sekhemas-farming",
    title: "Trial of the Sekhemas (Zarokh & Temporalis)",
    category: "Sekhemas",
    keywords: ["sekhemas", "trial of the sekhemas", "zarokh", "temporalis", "djinn barya", "relic", "relics", "sanctum"],
    aliases: ["trial-sekhemas-chaos-rush"],
  },
  {
    slug: "trial-of-chaos",
    title: "Trial of Chaos (10-Room Ultimatum & Soul Cores)",
    category: "Ultimatum",
    keywords: ["ultimatum", "trial of chaos", "soul core", "soul cores", "trialmaster", "fate fragment", "adorned"],
    aliases: ["trial-sekhemas-chaos-rush"],
  },
  {
    slug: "vaal-temple-atziri",
    title: "Vaal Temple / Atziri Boss Rush (\"Straight Sausage\")",
    category: "Vaal Temple",
    keywords: ["vaal temple", "atziri", "incursion", "architect", "xipocado", "crystallised corruption"],
  },
  {
    slug: "citadel-halls-rush",
    title: "Citadel, Halls & Anomaly Map Rush",
    category: "Boss Rush",
    keywords: ["citadel", "arbiter", "origin core", "origin cradle", "origin spark", "crisis fragment", "anomaly", "pinnacle", "boss rush"],
    aliases: ["pinnacle-boss-rush", "conquerors-fortress-pinnacle"],
  },
  {
    slug: "empowered-kulemak",
    title: "Empowered Vessel of Kulemak (Lv 82 Gauntlet)",
    category: "Abyss",
    keywords: ["kulemak", "vessel of kulemak", "well of souls", "ancient bone", "grip of kulemak", "undying hate", "lich", "abyss"],
  },
  {
    slug: "buried-strongboxes",
    title: "Buried Strongboxes + Azmeri Spirits + Cryptic Keys",
    category: "Strongboxes",
    keywords: ["strongbox", "strongboxes", "azmeri", "cryptic key", "essence", "essences", "alch and go", "doryani's archaic corruption"],
    aliases: ["essence-strongbox-alch-go"],
  },
  {
    slug: "abyss-farming",
    title: "Abyss Farming Field Manual",
    category: "Abyss",
    keywords: ["abyss", "abyssal depths", "omen of light", "abyssal echoes", "amanamu", "ulaman", "unforeseen consequences", "cleansed", "depths"],
    aliases: ["abyss_low", "abyss_mid", "abyss_high"],
  },
  {
    slug: "ritual-farming",
    title: "Ritual Farming Field Manual",
    category: "Ritual",
    keywords: ["ritual", "king in the mists", "audience with the king", "tribute", "deferral", "omen", "omens", "deferred omens"],
    aliases: ["ritual", "ritual-omen-hunting"],
  },
  {
    slug: "delirium-farming",
    title: "Delirium Farming Field Manual",
    category: "Delirium",
    keywords: ["delirium", "liquid emotion", "liquid emotions", "simulacrum", "tangmazu", "fog", "grand mirror"],
    aliases: ["delirium", "breach-delirium-packsize"],
  },
  {
    slug: "splinter-farming",
    title: "Simulacrum Splinter Farming Manual",
    category: "Delirium",
    keywords: ["simulacrum splinter", "simulacrum splinters", "splinter", "splinters", "simulacrum", "delirium"],
  },
  {
    slug: "tablet-farming",
    title: "Precursor Tablet Sustain & Rolling Manual",
    category: "Tablets",
    keywords: ["tablet sustain", "tablet rolling", "precursor tablet", "precursor tablets", "tablet", "tablets", "sustain"],
  },
];

export const CRAFTING_WEBSITE_GUIDES: readonly WebsiteGuideCatalogEntry[] = [
  {
    slug: "2h-sword-profit-craft",
    title: "2H Sword Profit Craft — Field Manual",
    category: "Weapon Craft",
    keywords: ["two hand sword", "two hand swords", "2h sword", "greatsword", "sword", "swords", "bloodvial", "well of souls", "physical weapon"],
  },
  {
    slug: "jewellery-profit-craft",
    title: "Breach Rings & +3/Spirit Amulets Craft Manual",
    category: "Jewellery Craft",
    keywords: ["ring", "rings", "breach ring", "unset ring", "amulet", "amulets", "solar amulet", "belt", "belts", "jewellery", "jewelry", "spirit amulet"],
  },
  {
    slug: "profit-crafting-scan",
    title: "Live 1.0 Profit Crafting Market Playbook",
    category: "Market Playbook",
    keywords: ["profit craft", "profit crafting", "market", "scan", "playbook", "bankroll", "ev"],
  },
  {
    slug: "caster-wands-staves",
    title: "+4/+5 Caster Wands & Staves Craft Manual",
    category: "Weapon Craft",
    keywords: ["wand", "wands", "staff", "staves", "dueling wand", "attuned wand", "spell skill", "sorcery", "transcendent alloy", "caster"],
  },
  {
    slug: "bows-crossbows-quivers",
    title: "Endgame Bows, Crossbows & +1 Quivers",
    category: "Weapon Craft",
    keywords: ["bow", "bows", "gemini bow", "crossbow", "crossbows", "quiver", "quivers", "visceral quiver", "projectile", "celestial alloy", "battle"],
  },
  {
    slug: "boots-body-armour",
    title: "35% MS 2-Socket Boots & ES/EV Body Armour",
    category: "Armour Craft",
    keywords: ["boot", "boots", "sandals", "greaves", "body armour", "body armor", "chest", "vestment", "cuirass", "plate", "movement speed", "putrefaction"],
  },
  {
    slug: "minion-sceptres-helms",
    title: "Minion Sceptres, +2 Helmets & High-ES Foci",
    category: "Weapon Craft",
    keywords: ["sceptre", "sceptres", "scepter", "helmet", "helmets", "helm", "crown", "circlet", "focus", "foci", "minion", "command"],
  },
  {
    slug: "timelost-jewels",
    title: "5-Mod & Very-Large-Radius Time-Lost Jewels",
    category: "Jewel Craft",
    keywords: ["time-lost", "timelost", "jewel", "jewels", "ruby", "sapphire", "emerald", "contempt", "melancholy", "preserved cranium", "raw bloodstone"],
  },
  {
    slug: "block-shields-targes",
    title: "50% Unified-Block Shields, Targes & Bucklers",
    category: "Armour Craft",
    keywords: ["shield", "shields", "targe", "targes", "buckler", "bucklers", "tower shield", "block", "hysteria"],
  },
  {
    slug: "proj-crit-gloves",
    title: "+2 Skill / Crit-Chance Gloves (1.0 Rework)",
    category: "Armour Craft",
    keywords: ["glove", "gloves", "gauntlet", "gauntlets", "mitts", "wraps", "crit gloves", "horror"],
  },
  {
    slug: "precursor-tablets",
    title: "Precursor Tablet Crafting, Pricing & Regex Manual",
    category: "Endgame Craft",
    keywords: ["precursor tablet", "precursor tablets", "tablet", "tablets", "abyss tablet", "breach tablet", "ritual tablet", "expedition tablet", "delirium tablet", "irradiated tablet"],
  },
  {
    slug: "runeforged-crafting-runes",
    title: "Runeforged Influence & Crafting Runes (All 15 Runes)",
    category: "Endgame Craft",
    keywords: [
      "runeforged",
      "crafting rune",
      "crafting runes",
      "uhtred's sidereus",
      "uhtred",
      "chronomancy",
      "medved's tending",
      "medved",
      "vorana's carnage",
      "vorana",
      "kolr's hunt",
      "kolr",
      "katla's gloom",
      "katla",
      "thrud's might",
      "thrud",
      "aldur",
      "passion of aldur",
      "breath of aldur",
      "ire of aldur",
      "betrayal of aldur",
      "serle's triumph",
      "serle",
      "astrid's creativity",
      "astrid",
      "cadigan's epiphany",
      "cadigan",
      "masterwork rune",
      "aldur's legacy",
    ],
  },
];

export const BUILD_WEBSITE_GUIDES: readonly BuildWebsiteGuideCatalogEntry[] = [
  {
    slug: "eviscerate-duelist",
    title: "Eviscerate Duelist (Bleed / Retaliation & Crit Sandblast)",
    category: "Bossing & Ritual",
    ascendancy: "Master at Arms",
    className: "Duelist",
    skills: ["eviscerate", "retaliation", "crit sandblast", "sandblast", "sand of the dunes"],
    keywords: ["duelist", "master at arms", "eviscerate", "bleed", "retaliation", "parried", "block", "crit sandblast", "sandblast", "manifold master", "ws3", "sand of the dunes"],
  },
  {
    slug: "radiance-shaman",
    title: "Radiance Shaman (Wisdom of the Maji)",
    category: "Speed Mapper",
    ascendancy: "Shaman",
    className: "Druid",
    skills: ["radiance", "radiant grief", "wisdom of the maji"],
    keywords: ["shaman", "druid", "radiance", "radiance shaman", "wisdom of the maji", "bonded", "radiant grief", "light radius", "desert rune", "walking sim", "ignite"],
  },
  {
    slug: "doom-toads-bloodmage",
    title: "Doom Toads Blood Mage (Doedre's Undoing)",
    category: "All-Rounder",
    ascendancy: "Blood Mage",
    className: "Witch",
    skills: ["elemental weakness", "doedre's undoing", "imminent doom", "spell cascade", "archmage"],
    keywords: ["blood mage", "bloodmage", "witch", "doom toads", "doedre's undoing", "imminent doom", "spell cascade", "elemental weakness", "curse", "archmage", "deadrabb1t"],
  },
  {
    slug: "poisonburst-pathfinder",
    title: "Poisonburst & Gas Arrow Pathfinder",
    category: "League Starter",
    ascendancy: "Pathfinder",
    className: "Ranger",
    skills: ["poisonburst arrow", "gas arrow", "toxic growth", "herald of plague", "toxic residue"],
    keywords: ["pathfinder", "ranger", "poisonburst", "poisonburst arrow", "gas arrow", "toxic growth", "toxic residue", "herald of plague", "overwhelming toxicity", "poison", "rigwald's ferocity"],
  },
  {
    slug: "meta-mapper",
    title: "Lightning Arrow Deadeye (S-Tier Speed Mapper)",
    category: "Speed Mapper",
    ascendancy: "Deadeye",
    className: "Ranger",
    skills: ["lightning arrow", "herald of thunder", "herald of ice", "projected mirage", "mirage deadeye"],
    keywords: ["deadeye", "ranger", "lightning arrow", "speed mapper", "bow", "headhunter", "meta mapper"],
  },
  {
    slug: "pinnacle-bosser",
    title: "Minion Army Infernalist (Pinnacle Bosser)",
    category: "Pinnacle Bosser",
    ascendancy: "Infernalist",
    className: "Witch",
    skills: ["spectre", "vaal guard", "infernal hound", "pain offering", "minions"],
    keywords: ["infernalist", "witch", "minion", "minions", "minion army", "spectre", "pinnacle bosser"],
  },
  {
    slug: "freezing-trap-infiltrator",
    title: "Freezing Trap Infiltrator",
    category: "League Starter",
    ascendancy: "Infiltrator",
    className: "Shadow",
    skills: ["freezing trap", "concussive trap", "cluster trap", "herald of ice"],
    keywords: ["infiltrator", "shadow", "freezing trap", "trap", "concussive trap", "starter"],
  },
  {
    slug: "acolyte-of-decay-chayula",
    title: "Acolyte of Decay Chayula",
    category: "Pinnacle Bosser",
    ascendancy: "Acolyte of Chayula",
    className: "Monk",
    skills: ["whirling blades", "dreamer's wrath", "decay", "blackflame"],
    keywords: ["acolyte of chayula", "chayula", "monk", "decay", "whirling blades", "blackflame"],
  },
  {
    slug: "falling-thunder-martial-artist",
    title: "Falling Thunder Martial Artist",
    category: "All-Rounder",
    ascendancy: "Martial Artist",
    className: "Monk",
    skills: ["falling thunder", "tempest bell"],
    keywords: ["martial artist", "monk", "falling thunder", "tempest bell", "quarterstaff", "power charge"],
  },
  {
    slug: "arc-stormweaver",
    title: "Arc Stormweaver (CI Archmage)",
    category: "League Starter",
    ascendancy: "Stormweaver",
    className: "Sorceress",
    skills: ["arc", "orb of storms", "archmage"],
    keywords: ["stormweaver", "sorceress", "arc", "archmage", "ci", "chaos inoculation", "lightning infusion"],
  },
  {
    slug: "permafrost-bolt-witchhunter",
    title: "Permafrost Bolt Witchhunter",
    category: "League Starter",
    ascendancy: "Witchhunter",
    className: "Mercenary",
    skills: ["permafrost bolt", "fragmentation rounds"],
    keywords: ["witchhunter", "mercenary", "permafrost bolt", "fragmentation rounds", "crossbow", "sorcery ward", "freeze"],
  },
  {
    slug: "shield-wall-titan",
    title: "Shield Wall Titan (HC / Tank)",
    category: "Pinnacle Bosser",
    ascendancy: "Titan",
    className: "Warrior",
    skills: ["shield wall", "warcry"],
    keywords: ["titan", "warrior", "shield wall", "hc", "tank", "kaom's madness", "ahn's citadel"],
  },
  {
    slug: "lightning-spear-amazon",
    title: "Lightning Spear Amazon",
    category: "Speed Mapper",
    ascendancy: "Amazon",
    className: "Huntress",
    skills: ["lightning spear", "storm lance", "explosive spear"],
    keywords: ["amazon", "huntress", "lightning spear", "storm lance", "explosive spear", "spear", "penetrate"],
  },
  {
    slug: "plant-oracle-druid",
    title: "Plant Oracle Druid",
    category: "League Starter",
    ascendancy: "Oracle",
    className: "Druid",
    skills: ["entangle", "thrashing vines", "unearth"],
    keywords: ["oracle", "druid", "plant", "entangle", "thrashing vines", "unearth"],
  },
];

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hasPhrase(haystack: string, phrase: string): boolean {
  const norm = normalize(phrase);
  if (!norm) return false;
  return ` ${haystack} `.includes(` ${norm} `);
}

function toRef(section: WebsiteGuideSection, entry: WebsiteGuideCatalogEntry): WebsiteGuideRef {
  return {
    title: entry.title,
    url: resolveWebsiteGuideUrl(section, entry.slug),
    slug: entry.slug,
    category: entry.category,
  };
}

function clampLimit(limit: number | undefined, fallback = 3): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return fallback;
  return Math.max(1, Math.min(16, Math.floor(limit)));
}

/**
 * Matches interactive farming field manuals at https://exilemcp.com/farming/
 * by slug, strategy id, mechanic, or freeform keywords.
 */
export function matchFarmingWebsiteGuides(
  queryOrMechanics: string | readonly string[],
  limit = 3,
): WebsiteGuideRef[] {
  const maxResults = clampLimit(limit, 3);
  const parts = (Array.isArray(queryOrMechanics) ? queryOrMechanics : [queryOrMechanics])
    .map((p) => String(p ?? "").trim())
    .filter(Boolean);
  if (parts.length === 0) return [];

  const normParts = parts.map(normalize).filter(Boolean);
  const rawLowerParts = parts.map((p) => p.trim().toLowerCase());
  const haystack = normParts.join(" ");

  const scored: Array<{ entry: WebsiteGuideCatalogEntry; score: number }> = [];
  for (const entry of FARMING_WEBSITE_GUIDES) {
    let score = 0;
    const slugLower = entry.slug.toLowerCase();
    const slugNorm = normalize(entry.slug);
    const catNorm = normalize(entry.category);
    const titleNorm = normalize(entry.title);

    for (let i = 0; i < parts.length; i++) {
      const rawL = rawLowerParts[i]!;
      const normP = normParts[i]!;
      if (rawL === slugLower || normP === slugNorm) {
        score += 100;
      } else if (entry.aliases?.some((a) => a.toLowerCase() === rawL || normalize(a) === normP)) {
        score += 90;
      } else if (normP && normP === catNorm) {
        score += 45;
      }
    }

    if (hasPhrase(haystack, catNorm)) score += 20;
    if (hasPhrase(haystack, slugNorm)) score += 40;

    for (const kw of entry.keywords) {
      if (hasPhrase(haystack, kw)) {
        score += kw.includes(" ") ? 18 : 10;
      }
    }

    for (const tok of haystack.split(" ")) {
      if (tok.length < 4) continue;
      if (hasPhrase(titleNorm, tok)) score += 3;
    }

    if (score > 0) scored.push({ entry, score });
  }

  scored.sort((a, b) => b.score - a.score || a.entry.slug.localeCompare(b.entry.slug));
  return scored.slice(0, maxResults).map((s) => toRef("farming", s.entry));
}

/**
 * Matches interactive build field manuals at https://exilemcp.com/builds/
 * by ascendancy, class, skill, or freeform query.
 */
export function matchBuildWebsiteGuides(
  query: BuildWebsiteGuideQuery,
  limit = 3,
): WebsiteGuideRef[] {
  const maxResults = clampLimit(limit, 3);
  const ascNorm = normalize(query.ascendancy ?? "");
  const classNorm = normalize(query.className ?? "");
  const skillNorm = normalize(query.skill ?? "");
  const freeNorm = normalize(query.query ?? "");
  const combined = [ascNorm, classNorm, skillNorm, freeNorm].filter(Boolean).join(" ");
  if (!combined) return [];

  const scored: Array<{ entry: BuildWebsiteGuideCatalogEntry; score: number }> = [];
  for (const entry of BUILD_WEBSITE_GUIDES) {
    let score = 0;
    const entryAsc = normalize(entry.ascendancy);
    const entryClass = normalize(entry.className);
    const slugNorm = normalize(entry.slug);
    const titleNorm = normalize(entry.title);

    if (freeNorm && (query.query?.trim().toLowerCase() === entry.slug || freeNorm === slugNorm)) {
      score += 100;
    }

    if (ascNorm) {
      if (ascNorm === entryAsc) score += 80;
      else if (hasPhrase(ascNorm, entryAsc) || hasPhrase(entryAsc, ascNorm)) score += 50;
    } else if (hasPhrase(combined, entryAsc)) {
      score += 45;
    }

    if (classNorm) {
      if (classNorm === entryClass) score += 35;
      else if (hasPhrase(classNorm, entryClass)) score += 20;
    } else if (hasPhrase(combined, entryClass)) {
      score += 18;
    }

    for (const sk of entry.skills) {
      if (skillNorm && (skillNorm === normalize(sk) || hasPhrase(skillNorm, sk))) {
        score += 55;
      } else if (hasPhrase(combined, sk)) {
        score += sk.includes(" ") ? 30 : 15;
      }
    }

    for (const kw of entry.keywords) {
      if (hasPhrase(combined, kw)) {
        score += kw.includes(" ") ? 14 : 7;
      }
    }

    for (const tok of combined.split(" ")) {
      if (tok.length < 4) continue;
      if (hasPhrase(titleNorm, tok)) score += 2;
    }

    if (score > 0) scored.push({ entry, score });
  }

  scored.sort((a, b) => b.score - a.score || a.entry.slug.localeCompare(b.entry.slug));
  return scored.slice(0, maxResults).map((s) => toRef("builds", s.entry));
}

const CRAFTING_CLASS_RULES: ReadonlyArray<{ slug: string; test: RegExp }> = [
  { slug: "runeforged-crafting-runes", test: /\b(runeforged|crafting\s+runes?|aldur(?:'s)?|uhtred(?:'s)?|medved(?:'s)?|vorana(?:'s)?|kolr(?:'s)?|katla(?:'s)?|thrud(?:'s)?|serle(?:'s)?|astrid(?:'s)?|cadigan(?:'s)?|masterwork\s+rune)\b/i },
  { slug: "precursor-tablets", test: /\b(precursor\s+)?tablets?\b/i },
  { slug: "timelost-jewels", test: /\b(time[- ]?lost|timelost|jewels?|ruby|sapphire|emerald|diamond)\b/i },
  { slug: "2h-sword-profit-craft", test: /\b(two[- ]?hand(?:ed)?\s+swords?|2h\s+swords?|greatswords?|exquisite\s+blades?|swords?)\b/i },
  { slug: "bows-crossbows-quivers", test: /\b(crossbows?|quivers?|bows?)\b/i },
  { slug: "caster-wands-staves", test: /\b(wands?|staves)\b|(?<!quarter)\bstaff\b/i },
  { slug: "minion-sceptres-helms", test: /\b(sceptres?|scepters?|helmets?|helms?|crowns?|circlets?|foci|focus)\b/i },
  { slug: "block-shields-targes", test: /\b(shields?|targes?|bucklers?)\b/i },
  { slug: "proj-crit-gloves", test: /\b(gloves?|gauntlets?|mitts)\b/i },
  { slug: "boots-body-armour", test: /\b(boots?|sandals?|greaves?|body\s+armou?rs?|chests?|vestments?|cuirass(?:es)?|robes?|plates?)\b/i },
  { slug: "jewellery-profit-craft", test: /\b(rings?|amulets?|belts?|jewellery|jewelry)\b/i },
];

const CRAFTING_BY_SLUG = new Map<string, WebsiteGuideCatalogEntry>(
  CRAFTING_WEBSITE_GUIDES.map((g) => [g.slug, g]),
);

/**
 * Matches interactive crafting field manuals at https://exilemcp.com/crafting/
 * by item class/base (and optional target mod keywords). Always falls back to
 * `profit-crafting-scan` when no specific slot manual matches.
 */
export function matchCraftingWebsiteGuides(
  baseOrClass: string,
  targets?: readonly string[],
  limit = 1,
): WebsiteGuideRef[] {
  const maxResults = clampLimit(limit, 1);
  const rawBase = String(baseOrClass ?? "").trim();
  const baseNorm = normalize(rawBase);
  const targetsNorm = normalize((targets ?? []).join(" "));
  const fallback = CRAFTING_BY_SLUG.get("profit-crafting-scan")!;

  const directSlug = CRAFTING_BY_SLUG.get(rawBase.toLowerCase());
  if (directSlug && maxResults === 1) {
    return [toRef("crafting", directSlug)];
  }

  const scored: Array<{ entry: WebsiteGuideCatalogEntry; score: number }> = [];
  for (const entry of CRAFTING_WEBSITE_GUIDES) {
    let score = 0;

    if (rawBase.toLowerCase() === entry.slug || (baseNorm && baseNorm === normalize(entry.slug))) {
      score += 100;
    }

    for (const rule of CRAFTING_CLASS_RULES) {
      if (rule.slug === entry.slug && rawBase && rule.test.test(rawBase)) {
        score += 80;
        break;
      }
    }

    if (baseNorm) {
      for (const kw of entry.keywords) {
        if (hasPhrase(baseNorm, kw)) {
          score += kw.includes(" ") ? 20 : 12;
        }
      }
    }

    if (targetsNorm && entry.slug !== "profit-crafting-scan") {
      for (const kw of entry.keywords) {
        if (hasPhrase(targetsNorm, kw)) {
          score += kw.includes(" ") ? 6 : 3;
        }
      }
    }

    // Quarterstaff caster crafts only boost caster-wands-staves when spell/caster mods are targeted
    if (
      entry.slug === "caster-wands-staves" &&
      /\bquarterstaff\b/i.test(rawBase) &&
      /\b(spell|caster)\b/i.test(targetsNorm)
    ) {
      score += 25;
    }

    if (score > 0) scored.push({ entry, score });
  }

  if (scored.length === 0) {
    return [toRef("crafting", fallback)];
  }

  scored.sort((a, b) => b.score - a.score || a.entry.slug.localeCompare(b.entry.slug));
  return scored.slice(0, maxResults).map((s) => toRef("crafting", s.entry));
}
