import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../dist');
const SITE_URL = (process.env.SITE_URL || 'https://exilemcp.com').replace(/\/+$/, '');
const OG_IMAGE_URL = `${SITE_URL}/og-card.png`;
const REPO_URL = 'https://github.com/grayslawson/exile-mcp';

const TOOL_SLUGS = new Set([
  'anoint',
  'armour',
  'bench',
  'bosses',
  'check',
  'commanders',
  'craft',
  'filter',
  'pob',
  'prices',
  'regex',
  'spectres',
  'spirit',
  'timeless',
  'war',
]);

const SECTION_LABELS = {
  anoint: 'Tools',
  armour: 'Tools',
  bench: 'Tools',
  bosses: 'Tools',
  check: 'Tools',
  commanders: 'Tools',
  craft: 'Tools',
  filter: 'Tools',
  pob: 'Tools',
  prices: 'Tools',
  regex: 'Tools',
  spectres: 'Tools',
  spirit: 'Tools',
  timeless: 'Tools',
  war: 'Tools',
  farming: 'Farming Manuals',
  crafting: 'Crafting Manuals',
  builds: 'Build Manuals',
  docs: 'Docs & Wiki',
  blog: 'Blog',
};

const EXPLICIT_TITLES = {
  '/': 'PoE 2 1.0.1 Tools, Live War Map & Regex | exile-mcp',
  '/war/': 'PoE 2 Live War Map & Castle Tracker (1.0.1) | exile-mcp',
  '/prices/': 'PoE 2 1.0.1 Live Currency, Omen & Essence Prices | exile-mcp',
  '/spectres/': 'PoE 2 1.0.1 Bind Spectre List (642 Spectres) | exile-mcp',
  '/craft/': 'PoE 2 1.0.1 Crafting EV Coach & ilvl Check | exile-mcp',
  '/filter/': 'Fix PoE 2 1.0.1 Filter Errors (Loot Healer) | exile-mcp',
  '/regex/': 'PoE 2 1.0.1 Waystone & Tablet Regex Builder | exile-mcp',
  '/anoint/': 'PoE 2 1.0.1 Amulet Anoint List (959 Notables) | exile-mcp',
  '/armour/': 'PoE 2 Armour Formula & DR Calculator (1.0.1) | exile-mcp',
  '/check/': 'PoE 2 1.0.1 Item Legality Checker | exile-mcp',
  '/spirit/': 'PoE 2 1.0.1 Spirit & Rune Solver (0/1 DP) | exile-mcp',
  '/bench/': 'PoE 2 1.0.1 Benchmarks & Live H2H | exile-mcp',
  '/timeless/': 'PoE 2 1.0.1 Timeless Jewel Seed Solver & Trade2 | exile-mcp',
  '/commanders/': 'PoE 2 1.0.1 Conquerors Army & Commander Planner | exile-mcp',
  '/pob/': 'PoE 2 1.0.1 PoB2 Paste Auditor & DPS Dewaterer | exile-mcp',
  '/bosses/': 'PoE 2 1.0.1 Pinnacle Boss Run vs Sell EV Matrix | exile-mcp',
  '/blog/conquerors-of-wraeclast-1-0-1-guide':
    'PoE 2 1.0.1 Immortal Army, Best Troops & Conquerors',
  '/blog/forgemarks-bloodvials-1-0-1-cheat-sheet':
    'PoE 2 1.0.1 Forgemark List, Mods & 4 Bloodvials',
  '/blog/deterministic-poe2-mcp':
    'Deterministic PoE 2 MCP Server & Exact MDPs | exile-mcp',
  '/docs/desktop-installer/':
    'PoE 2 Desktop Installer (GeForce NOW) — exile-mcp',
  '/docs/mcp-clients/':
    'MCP Client Setup (Claude, Cursor, Codex) — exile-mcp',
  '/docs/overlay-and-gfn/':
    'PoE 2 GeForce NOW (GFN) Overlay Setup | exile-mcp',
  '/docs/players/':
    'PoE 2 Player Quickstart & Install Guide — exile-mcp',
  '/docs/pob2-setup/':
    'PoB2 Headless LuaJIT Setup Guide — exile-mcp',
  '/docs/acknowledgements/':
    'Open-Source Acknowledgements & Credits — exile-mcp',
  '/crafting/tablet-rolling/':
    'PoE 2 1.0.1 Tablet Rolling Regex (55, 0-FP) | exile-mcp',
  '/crafting/precursor-tablets/':
    'PoE 2 1.0.1 Precursor Tablet Crafting & 0-FP Regex',
  '/crafting/boots-body-armour/':
    'PoE 2 1.0.1 35% MS Boots & ES/EV Chest Craft Guide',
  '/crafting/bows-crossbows-quivers/':
    'PoE 2 1.0.1 Bow, Crossbow & +1 Quiver Craft Guide',
  '/crafting/minion-sceptres-helms/':
    'PoE 2 1.0.1 Minion Sceptre & +2 Helm Craft Guide',
  '/crafting/mod-pools/':
    'PoE 2 1.0.1 Crafting Mod Pools (29 Slots) | exile-mcp',
  '/crafting/mod-pools/amulets/':
    'PoE 2 Amulet Mods List: T1 ilvl & Weights (1.0.1)',
  '/crafting/mod-pools/boots-dex/':
    'PoE 2 Boots (DEX) Mods, T1 ilvl & Weights (1.0.1)',
  '/farming/juiced-breach/':
    'PoE 2 1.0.1 Breach Farm: Atlas Tree & Tablet Guide',
  '/farming/juiced-expedition/':
    'How to Juice Grand Expedition | PoE 2 1.0.1 Guide',
  '/farming/delirium-farming/':
    'PoE 2 1.0.1 Delirium Guide: Atlas Tree & Mirrors',
  '/farming/juiced-tablets/':
    'PoE 2 1.0.1 Juiced Precursor Tablet Farming Guide',
  '/farming/tablet-farming/':
    'PoE 2 1.0.1 Precursor Tablet Farming & Sustain Guide',
  '/farming/expedition-tablet-farming/':
    'PoE 2 1.0.1 Expedition Tablet Farming & 0-FP Regex',
  '/farming/nuke-zone-expedition/':
    'PoE 2 1.0.1 Nuke Zone Expedition Guide (100% More)',
  '/farming/splinter-farming/':
    'PoE 2 1.0.1 Simulacrum Splinters: Unlock & EV Guide',
  '/farming/sekhemas-farming/':
    'PoE 2 1.0.1 Trial of the Sekhemas: Relics & Regex',
  '/farming/abyss-farming/':
    'PoE 2 1.0.1 Abyss Farming Guide & 75-pt Atlas Tree',
  '/farming/ritual-farming/':
    'PoE 2 1.0.1 Ritual Farming Guide & Omen Deferrals',
  '/farming/vaal-temple-atziri/':
    'PoE 2 1.0.1 Vaal Temple & Atziri Boss Rush Guide',
  '/farming/offline-commanders-gold-roi/':
    'PoE 2 1.0.1 Offline Commanders & Faction Supplies',
  '/farming/pinnacle-boss-farming/':
    'PoE 2 1.0.1 Pinnacle Boss Farming: Run vs Sell EV',
  '/builds/eviscerate-duelist/':
    'PoE 2 1.0.1 Eviscerate Duelist Build (<5 div Start)',
  '/builds/acolyte-of-decay-chayula/':
    'PoE 2 1.0.1 Chayula Decay Build (<6 div Start)',
  '/builds/permafrost-bolt-witchhunter/':
    'PoE 2 1.0.1 Permafrost Bolt Witchhunter Build',
  '/anoint/emotion/':
    'PoE 2 1.0.1 Liquid Emotion Anoint Hubs | exile-mcp',
  '/spectres/spirit/':
    'PoE 2 1.0.1 Bind Spectre Spirit Brackets | exile-mcp',
};

const EXPLICIT_DESCRIPTIONS = {
  '/':
    '15 free PoE 2 (1.0.1) browser tools: Live War Map, Boss EV, PoB2 Auditor, Timeless Solver, Army Planner, Regex, Filter Fixer & MCP server.',
  '/timeless/':
    'Solve Heroic Tragedy & Undying Hate Timeless Jewel seeds in PoE 2 (1.0.1): exact TinyMT32 math, Sinister socket checks & chunked Trade2 links.',
  '/commanders/':
    'Plan 2-row Front/Back Conquerors armies in PoE 2 (1.0.1): enemy de-scaling, Map Power cap breakpoints & Offline Commander Waystone ROI math.',
  '/pob/':
    'Audit PoB2 Base64 codes or XML locally in your browser: catch inflated Pinnacle Boss DPS, Block desync, 10× Armour traps & Lineage cap errors.',
  '/bosses/':
    'Compare live entry key prices vs expected drop EV for every PoE 2 (1.0.1) Pinnacle Boss, with div/hr profit & Armour/Chaos Max-Hit checks.',
  '/war/':
    'Live PoE 2 Conquerors of Wraeclast war map & castle tracker: real-time Maraketh, Ezomyte & Karui castles, frontlines & captures across all 4 leagues.',
  '/prices/':
    'Live PoE 2 (1.0.1) currency, omen, essence, liquid emotion, rune & precursor tablet prices updated every 15 minutes from poe2scout across leagues.',
  '/spectres/':
    'Search all 642 PoE 2 (1.0.1) Bind Spectre monsters sorted by Spirit cost (16–127), skills & damage types, plus an instant Spirit Pool calculator.',
  '/craft/':
    'Paste PoE 2 (1.0.1) Ctrl+C items for instant ilvl dilution checks, Fracturing Orb 4-mod legality, Omen of Whittling traps & craft-vs-bailout EV math.',
  '/crafting/tablet-rolling/':
    'Roll mixed Precursor Tablet tabs faster with 55 live-priced, poe2.re-verified ≤50-char 0-FP tablet rolling regexes across all 8 PoE 2 (1.0.1) types.',
  '/crafting/precursor-tablets/':
    'Craft, price & regex-filter all 8 PoE 2 (1.0.1) Precursor Tablet types: 2P/2S mod rules, bulk rolling, synergy estimator & custom combo regex builder.',
  '/crafting/boots-body-armour/':
    'Craft 35% MS 2-socket boots & ES/EV body armour in PoE 2 (1.0.1): Omen vs Essence of Horror math, ilvl 65 vs 82+ mod tables & copyable stash regexes.',
  '/crafting/bows-crossbows-quivers/':
    'Craft endgame PoE 2 (1.0.1) bows, crossbows & +1 projectile quivers: EV breakpoint calc, Essence of Hysteria routes, decision tree & stash regexes.',
  '/crafting/minion-sceptres-helms/':
    'Craft PoE 2 (1.0.1) minion sceptres, +2 minion helmets & high-ES foci: ilvl 65 vs 82+ breakpoints, Spirit planner, step order & copyable regexes.',
  '/crafting/mod-pools/amulets/':
    'Complete PoE 2 (1.0.1) amulet mods table: all 23 prefix & 42 suffix groups, T1 ilvl unlocks (max ilvl 82), exact weights & crafting sweetspots.',
  '/crafting/mod-pools/boots-dex/':
    'Complete PoE 2 (1.0.1) DEX boots mods table: 9 prefix & 32 suffix groups, T1 ilvl unlocks (max ilvl 82), exact mod weights & Bloodvial slot context.',
  '/docs/acknowledgements/':
    'Open-source PoE 2 community projects, game-data sources (PoB2, RePoE, NeverSink, poe2.re, poe2scout), and lightweight JS libraries powering exile-mcp.',
  '/docs/overlay-and-gfn/':
    'Run a passive, ToS-safe PoE 2 overlay on desktop or GeForce NOW via Steam Overlay browser: Client.txt log tailing, GFN-safe filters & setup steps.',
  '/filter/':
    'Fix PoE 2 1.0.1 "Failed to load Item Filter" errors in seconds: rename Distilled to Liquid emotions, strip Expert bases & clamp sound IDs 1–16.',
  '/regex/':
    'Compile 0-FP PoE 2 (1.0.1) waystone regex, tablet rolling regex, relic & vendor strings under 50/250 chars. Test pasted items offline with instant checks.',
  '/anoint/':
    'Search all 959 PoE 2 (1.0.1) amulet anoint recipes by notable, stat, or Liquid Emotion, ranked by cheapest exalted orb and divine orb cost.',
  '/armour/':
    'Exact PoE 2 (1.0.1) armour formula A / (A + 10·Hit) with 90% DR cap, live mitigation curves & Pinnacle slam survival verdicts for every hit size.',
  '/spirit/':
    'Exact 0/1 knapsack DP solver for PoE 2 (1.0.1) Spirit reservations plus live-catalog Rune & Soul Core socket optimization for resist & attribute gaps.',
  '/check/':
    'Verify whether any PoE 2 (1.0.1) crafting currency, omen, essence, or bench is LIVE or REMOVED, with official GGG patch-note citations.',
  '/bench/':
    'Verified PoE 2 1.0.1 benchmarks for exile-mcp: 113/113 Universal, 65/65 Player, 20/20 anonymized live H2H, tradeoffs, and 30/30 honesty evals.',
  '/blog/conquerors-of-wraeclast-1-0-1-guide':
    'How the PoE 2 (1.0.1) Immortal Army de-scaling trick works: best troops table, enemy power calculator, Gold vs Supplies, Castle Hopping & Forgemarks.',
  '/blog/forgemarks-bloodvials-1-0-1-cheat-sheet':
    'Complete PoE 2 (1.0.1) Forgemark & Bloodvial cheat sheet: all 13 Forgemarks (1.0.0c names), 4 suffix Bloodvials, stacking rules & blocking traps.',
  '/blog/deterministic-poe2-mcp':
    'Engineering deep dive into exile-mcp: why LLMs brick PoE 2 crafts, Bellman SSP MDPs, pure-JS Node 24+ design, LuaJIT PoB2 & refusal-gated evals.',
  '/crafting/profit-crafting-scan/':
    'Live-catalog audited PoE 2 (1.0.1) profit crafting playbook covering currencies, omens, essences, alloys, forgemarks, and EV scans.',
  '/farming/delirium-farming/':
    'Complete PoE 2 (1.0.1) Delirium guide: Atlas tree fog clusters, Mirror vs Grand Mirror, 3-emotion upgrade calculator, Simulacrum Splinters & EV math.',
  '/farming/juiced-breach/':
    'High-yield PoE 2 (1.0.1) Breach farm guide: Faridun City rare stacking, best Genesis & Atlas trees, Lavish Wombgift strategies, tablets & ROI calc.',
  '/farming/juiced-expedition/':
    'Learn how to juice Grand Expedition in PoE 2 (1.0.1): Verisium Remnant chains, best tablet affixes, Uncharted Waters Rumours, ROI calc & Flux drops.',
  '/farming/tablet-farming/':
    'Farm, roll & sustain Precursor Tablets in PoE 2 (1.0.1): EV calculator, mod tier matrix, 75-pt Atlas tree, 0-FP stash regexes & Trade2 quick-buys.',
  '/farming/expedition-tablet-farming/':
    'Run the PoE 2 (1.0.1) 3x Irradiated Expedition Tablet loop: Mountain Mastery, Jado Partial Translations, 4-step flip playbook & 0-FP rolling regexes.',
  '/farming/city-expedition/':
    'PoE 2 (1.0.1) City Expedition manual: Vaal and Ezomyte Cities, Grand Mirror Delirium fog, Hilda 3+1 vs Doryani, and Surpassing remnant tablets.',
  '/farming/nuke-zone-expedition/':
    'Stack 100% more Effectiveness in PoE 2 (1.0.1) Nuke Zone Expeditions: Cleansed Nexus synergy, 3-tablet setups, Jado vs Doryani & 2x ROI calculator.',
  '/farming/nuke-zone-abyss/':
    'PoE 2 (1.0.1) Nuke Zone Abyss manual: Doryani 8-mod Corrupted scaling, Ulaman + Agitation, Transcendental Incitement warning & roll evaluator.',
  '/farming/abyss-farming/':
    'High-profit PoE 2 (1.0.1) Abyss farming guide: interactive div/hr calculator, 75-pt Core + Abyss Boss Atlas tree, 3-tablet setups & stash regexes.',
  '/farming/ritual-farming/':
    'PoE 2 (1.0.1) Ritual farm guide: Tribute & profit/hr calculator, Altar Deferral matrix, live 1.0 Ritual Omens, 75-pt Atlas tree & tablet roll targets.',
  '/farming/sekhemas-farming/':
    '4-floor PoE 2 (1.0.1) Trial of the Sekhemas guide: Relic Quantity breakpoint & risk-EV calc, boon/affliction tiers, unique relics & 0-FP stash regex.',
  '/farming/vaal-temple-atziri/':
    'Run PoE 2 (1.0.1) Vaal Temple & Atziri boss rushes: Straight Sausage grid visualizer, per-cycle EV calc, 8-pt Atlas tree, Lineage drops & regex cards.',
  '/farming/sanguar-hunting-grounds/':
    'PoE 2 (1.0.1) Sanguar Hunting Grounds manual: Bloodbound Feeder, Bat Idol target farming, Strongbox setups, Sanguar Essences & ROI calculator.',
  '/farming/corrupted-nexus-cleansed/':
    'PoE 2 (1.0.1) Corrupted Nexus & Cleansed Atlas guide: 4-mod Rare gate, Source of Corruption bosses, Doryani T6/T11/T14 & Fracturing Orbs.',
  '/crafting/runeforged-crafting-runes/':
    'PoE 2 (1.0.1) Runeforged & Crafting Runes manual: all 15 live-catalog runes, exact weights, ilvl sweetspots, Aldur math & lock warnings.',
  '/builds/eviscerate-duelist/':
    'PoE 2 (1.0.1) Eviscerate Duelist (Master at Arms) build guide: Crit Sandblast 3-weapon-set tech, <5 div starter tier, Spirit calc & legal supports.',
  '/builds/acolyte-of-decay-chayula/':
    'PoE 2 (1.0.1) Acolyte of Chayula Decay Monk guide: Whirling Blades + Dreamer\'s Wrath scaling, <6 div starter, Spirit calc, passives & legal supports.',
  '/builds/permafrost-bolt-witchhunter/':
    'PoE 2 (1.0.1) Permafrost Bolt Witchhunter crossbow guide: freeze/shatter budget tiers, 6-charm loadout, Spirit 0/1 calc, passives & 0-FP map regexes.',
  '/builds/radiance-shaman/':
    'PoE 2 (1.0.1) Radiance Shaman build manual: Wisdom of the Maji Bonded runes, Radiant Grief Light Radius scaling, Spirit solver & 0-FP regex.',
  '/builds/doom-toads-bloodmage/':
    'PoE 2 (1.0.1) Doom Toads Blood Mage guide: Doedre\'s Undoing, Imminent Doom, Spell Cascade overwrite loop, Spirit solver & 0-FP regex.',
  '/builds/poisonburst-pathfinder/':
    'PoE 2 (1.0.1) Poisonburst & Gas Arrow Pathfinder guide: Toxic Residue support, Herald of Plague spread, Quiver +1 cap & 0-FP waystone regex.',
  '/farming/juiced-tablets/':
    'Scale Precursor Tablet drops in PoE 2 (1.0.1): Tablet Printer vs 4-slot juicer, all 8 unique tablets, chase mod pools, ROI calculator & trade links.',
  '/farming/splinter-farming/':
    'Unlock & farm Simulacrum Splinters (300/run) in PoE 2 (1.0.1): Atlas boss notables, Delirium tablet configs, Run-vs-Sell EV calc & pack-size matrix.',
  '/farming/offline-commanders-gold-roi/':
    'Compare PoE 2 (1.0.1) Offline Commanders vs active farming: gold ROI, Faction Supplies scaling, Waystone dispatch tiers & live break-even math.',
  '/farming/pinnacle-boss-farming/':
    'PoE 2 (1.0.1) Pinnacle Boss farming guide: live entry key costs vs drop EV, run-vs-sell break-even math, Max-Hit checks & fastest boss rush routes.',
};

const FILTER_FAQ_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: [
    {
      '@type': 'Question',
      name: 'Why does PoE 2 1.0.1 show "Failed to load Item Filter"?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Path of Exile 2 validates every BaseType, Class, and PlayAlertSound argument on load. Filters exported during Early Access or adapted from PoE 1 fail when they still reference renamed Liquid Emotions (formerly Distilled), removed Expert or Advanced base prefixes, deleted currencies, or out-of-range sound IDs.',
      },
    },
    {
      '@type': 'Question',
      name: 'What were Distilled Emotions renamed to in 1.0.1?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Every legacy Distilled emotion was renamed to its 1.0 Liquid counterpart: Diluted Liquid (Greed, Guilt, Ire), Liquid (Paranoia, Envy, Disgust, Despair), Concentrated Liquid (Fear, Suffering, Isolation), and Potent Liquid (Contempt, Ferocity, Melancholy).',
      },
    },
    {
      '@type': 'Question',
      name: 'Why do Expert and Advanced base names break filters?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Early Access used tier prefixes like Expert and Advanced in base item names, which were removed in 1.0. Leaving those prefixes inside a BaseType rule prevents matching drops or triggers strict filter errors.',
      },
    },
    {
      '@type': 'Question',
      name: 'What PlayAlertSound IDs and volumes are valid in PoE 2 1.0.1?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Built-in alert sound IDs must be integers from 1 to 16 and volumes from 0 to 300. Values outside those ranges are automatically clamped to valid defaults.',
      },
    },
  ],
};

function makeFaqSchema(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map(([name, text]) => ({
      '@type': 'Question',
      name,
      acceptedAnswer: {
        '@type': 'Answer',
        text,
      },
    })),
  };
}

// High-value FAQPage rich snippets for top 10 tool & hub pages (injected only if page lacks FAQPage)
const FAQ_SCHEMAS_BY_PATH = {
  '/regex/': makeFaqSchema([
    [
      'What character limits apply to PoE 2 1.0.1 stash and vendor regexes?',
      'Path of Exile 2 caps standard in-game stash and vendor search bars at 50 characters, while extended filters support up to 250 characters. Regex Studio displays both limits live and compiles inside-quotes negation syntax so copied strings paste directly without truncation.',
    ],
    [
      'How does PoE 2 Regex Studio guarantee 0 false positives?',
      'Every compiled pattern is checked against live 1.0.1 mod wording for Waystones, Vendors, Precursor Tablets, Sekhemas Relics, and Expedition tabs. You can paste any Ctrl+C item tooltip below the builder to test matches offline before rolling a tab.',
    ],
    [
      'What is the difference between Match Any (OR) and Match All (AND) modes?',
      'Match Any highlights items containing at least one selected mod, which is ideal for jackpot screening across dump tabs. Match All requires every selected group to appear together when filtering finished high-tier Waystones or Precursor Tablets.',
    ],
  ]),
  '/craft/': makeFaqSchema([
    [
      'How does the Mid-Craft Coach check Fracturing Orb legality in PoE 2 1.0.1?',
      'A Fracturing Orb requires a Rare item with at least four non-Desecrated explicit modifiers. When you paste a Ctrl+C tooltip, the coach counts Desecrated mods separately and blocks invalid Fracture calls before you spend currency.',
    ],
    [
      'Why does item level (ilvl) dilution matter when crafting?',
      'Higher item levels unlock top-tier rolls, but they also add extra mod groups and lower tiers to the pool. Pasting your item shows which ilvl sweetspots open your target T1 affix without diluting hit odds unnecessarily.',
    ],
    [
      'What Omen of Whittling traps does the tool flag?',
      'Omen of Whittling removes the lowest-level modifier on the item rather than the weakest stat for your build. The coach lists each mod ilvl tier from your pasted tooltip so you do not accidentally whittle a key affix or lock yourself out with a Desecrated line.',
    ],
  ]),
  '/filter/': FILTER_FAQ_SCHEMA,
  '/anoint/': makeFaqSchema([
    [
      'How many PoE 2 1.0.1 amulet anoint recipes are searchable?',
      'All 959 amulet anoint notables are indexed with their exact three-emotion recipes, passive stats, and estimated exalted orb and divine orb cost using live market ratios.',
    ],
    [
      'Why do anoint recipes use Liquid Emotions instead of Distilled Emotions?',
      'Patch 1.0 renamed Distilled Emotions to Liquid Emotions across four tiers: Diluted Liquid, Liquid, Concentrated Liquid, and Potent Liquid. Old recipe guides and loot filters using Distilled names are outdated.',
    ],
    [
      'How do I find the cheapest stat-equivalent anoint?',
      'Filter by stat keywords such as spirit, crit, armour, or minion, then sort by live estimated cost to compare budget early-league picks against endgame notables.',
    ],
  ]),
  '/spectres/': makeFaqSchema([
    [
      'How many Bind Spectre monsters are in the PoE 2 1.0.1 database?',
      'The database covers 642 Bind Spectre monsters with exact Spirit reservation costs, attack and spell skills, damage types, and an interactive Spirit Pool count calculator.',
    ],
    [
      'How does Spirit cost affect my maximum Spectre count?',
      'Each summoned Spectre reserves a fixed amount of Spirit before multipliers. Divide your available Spirit by the Spectre cost, adjusted for any reservation efficiency on gear or passives, to see how many copies fit alongside buffs.',
    ],
    [
      'Can I filter Spectres by elemental or chaos damage type?',
      'Yes. Search by monster name, skill tag, damage type, or Spirit bracket to match Spectres to your exposure, curse, and minion support setup.',
    ],
  ]),
  '/war/': makeFaqSchema([
    [
      'Where does the Live Conquerors War Map get its castle data?',
      'The map reads GGG official endgame-castles CDN feed directly in the browser, showing real-time Maraketh, Ezomyte, and Karui territory control, commander deployments, and recent captures.',
    ],
    [
      'Which PoE 2 leagues are tracked on the war map?',
      'You can toggle between Standard Trade, Hardcore, SSF, and Hardcore SSF Conquerors of Wraeclast feeds and hit Refresh at any time to pull updated castle health and frontline borders.',
    ],
    [
      'What is a contested frontline castle?',
      'Any castle adjacent to an enemy faction is flagged as a contested frontline, with health bars highlighting weak or destroyed castles below 50% integrity that are prime targets for siege rotations.',
    ],
  ]),
  '/spirit/': makeFaqSchema([
    [
      'How does the Spirit 0/1 Knapsack Solver optimize reservations?',
      'It runs an exact 0/1 dynamic programming pass over your candidate persistent buffs and skills to maximize DPS, EHP, or balanced value without exceeding your total Spirit budget.',
    ],
    [
      'How is reservation efficiency factored into total Spirit cost?',
      'Enter your campaign base, amulet, body armour, sceptre, and tree Spirit totals plus reservation efficiency percentage. The solver adjusts each gem effective reservation before picking the optimal combination.',
    ],
    [
      'What does the Rune and Resist Gap Solver do?',
      'Enter your current elemental resistances, attribute deficits, and open gear sockets. It recommends live 1.0.1 Runes and Soul Cores to close gaps with the fewest wasted socket slots.',
    ],
  ]),
  '/forgemark/': makeFaqSchema([
    [
      'What items does the PoE 2 1.0.1 Forgemark and Bloodvial planner cover?',
      'It catalogs all 13 live Forgemarks using their current 1.0 naming, the 4 suffix Bloodvials, Alloys, and Crafting Runes with slot eligibility and blocking rules.',
    ],
    [
      'Can Forgemarks and Bloodvials stack on the same item?',
      'Slot limits and suffix blocking determine which Forgemarks and Bloodvials can coexist. Check each modifier type and conflict notes in the planner before applying expensive currency.',
    ],
    [
      'Are all listed runes and marks verified against the 1.0.1 live catalog?',
      'Yes. Entries are audited against the active PoE 2 1.0.1 catalog so removed Early Access items are excluded from recommendations.',
    ],
  ]),
  '/supports/': makeFaqSchema([
    [
      'What are the support gem legality rules in PoE 2 1.0.1?',
      'Support gems enforce per-skill uniqueness across links plus a 1-copy Lineage cap. The auditor flags duplicate supports, renamed 1.0 gems, and incompatible link tags before you invest.',
    ],
    [
      'How do I check if an Early Access support gem was renamed?',
      'Paste the old gem name into the lookup box to map legacy names to their current 1.0.1 equivalent with updated reservation multipliers and tag compatibility.',
    ],
    [
      'Does the link legality auditor check Spirit reservation?',
      'Yes. For persistent skills, support multipliers scale Spirit reservation just like active buffs, so verify your final total inside the Spirit 0/1 Knapsack Solver.',
    ],
  ]),
  '/crafting/tablet-rolling/': makeFaqSchema([
    [
      'How does the 4-stage mixed-tab Precursor Tablet rolling loop work?',
      'Dump all unrolled tablets of one type into a quad tab, then step through the stages in order: Transmute and Augment Normal tablets, Regal and Exalt Magic keepers that hit an anchor mod, price Rare jackpots, and recycle misses via 3-to-1.',
    ],
    [
      'Are the tablet rolling regexes safe under the 50-character stash limit?',
      'Yes. Every regex on the page is strictly 50 characters or fewer, uses PoE 2 inside-quotes negation syntax, and is 0-FP verified against all 86 live tablet modifiers across all 8 Precursor Tablet types.',
    ],
    [
      'When should you Chaos Orb a Precursor Tablet instead of using 3-to-1?',
      'Save Chaos Orbs for high-demand bases with strong locked setups where preserving the base outweighs vendor cost; bulk junk bases with dead mods are usually faster and cheaper to cycle through the 3-to-1 recipe.',
    ],
  ]),
};

// Contextual cross-links: manuals -> interactive tools
const TOOL_LINKS = {
  regex: {
    href: '/regex/',
    tag: '0-FP Regex',
    title: 'Waystone Regex Studio',
    desc: 'Build 50/250-char Waystone, Tablet, Relic & Vendor regexes.',
  },
  war: {
    href: '/war/',
    tag: 'Live CDN',
    title: 'Live Conquerors War Map',
    desc: 'Track Maraketh, Ezomyte & Karui castles and frontlines live.',
  },
  filter: {
    href: '/filter/',
    tag: '1.0.1 Fixer',
    title: 'Loot Filter Healer',
    desc: 'Fix broken .filter rules, Liquid Emotion renames & sound IDs.',
  },
  craft: {
    href: '/craft/',
    tag: 'EV & ilvl',
    title: 'Mid-Craft EV Coach',
    desc: 'Paste Ctrl+C items for dilution, Fracture & Whittling checks.',
  },
  check: {
    href: '/check/',
    tag: 'Allowlist',
    title: '1.0.1 Item Legality Checker',
    desc: 'Verify LIVE vs. REMOVED currencies, omens & essences.',
  },
  prices: {
    href: '/prices/',
    tag: '15m Live',
    title: 'Live Prices & Ratios',
    desc: 'Track poe2scout currency, omen, essence & tablet rates.',
  },
  anoint: {
    href: '/anoint/',
    tag: '959 Recipes',
    title: 'Anoint Recipe Finder',
    desc: 'Search Liquid Emotion combos ranked by estimated orb cost.',
  },
  spirit: {
    href: '/spirit/',
    tag: '0/1 DP',
    title: 'Spirit & Rune Solver',
    desc: 'Optimize persistent reservations & close resist/stat gaps.',
  },
  armour: {
    href: '/armour/',
    tag: '10× Hit Math',
    title: 'Armour DR Calculator',
    desc: 'Plot A / (A + 10·Hit) curves against Pinnacle slams.',
  },
  spectres: {
    href: '/spectres/',
    tag: '642 Spectres',
    title: 'Bind Spectre Database',
    desc: 'Filter Spectres by Spirit cost, damage type & skills.',
  },
  bench: {
    href: '/bench/',
    tag: '20/20 H2H',
    title: '1.0.1 Benchmarks & H2H',
    desc: 'Explore Universal, Player & Live H2H evaluation suites.',
  },
  timeless: {
    href: '/timeless/',
    tag: 'TinyMT32',
    title: 'Timeless Jewel Solver',
    desc: 'Solve Heroic Tragedy & Undying Hate seeds with Trade2 links.',
  },
  commanders: {
    href: '/commanders/',
    tag: '2-Row Grid',
    title: 'Army & Commander Planner',
    desc: 'Optimize Front/Back squads, de-scaling & offline ROI.',
  },
  pob: {
    href: '/pob/',
    tag: 'Local Audit',
    title: 'PoB2 Paste Auditor',
    desc: 'Catch inflated Pinnacle DPS, Block desync & Lineage caps.',
  },
  bosses: {
    href: '/bosses/',
    tag: 'Live EV',
    title: 'Pinnacle Boss EV Matrix',
    desc: 'Compare key costs vs drop EV & Max-Hit slam readiness.',
  },
  conquerorsBlog: {
    href: '/blog/conquerors-of-wraeclast-1-0-1-guide',
    tag: '1.0.1 Guide',
    title: 'Conquerors 1.0.1 Deep Dive',
    desc: 'Immortals, factions, castle siege rules & patch mechanics.',
  },
};

// Contextual cross-links: tools -> field manuals
const MANUAL_LINKS = {
  castleHopping: {
    href: '/farming/conquerors-castle-hopping/',
    tag: 'Farming',
    title: 'Conquerors Castle Hopping',
    desc: 'Siege rotations, frontline targets & faction reward loops.',
  },
  conquerorsBlog: {
    href: '/blog/conquerors-of-wraeclast-1-0-1-guide',
    tag: '1.0.1 Guide',
    title: 'Conquerors of Wraeclast Guide',
    desc: 'Full breakdown of the 1.0.1 faction war & Atlas changes.',
  },
  citadelRush: {
    href: '/farming/citadel-halls-rush/',
    tag: 'Farming',
    title: 'Citadel, Halls & Anomaly Rush',
    desc: 'Fastest Atlas pathing to high-value boss fragments.',
  },
  juicedTablets: {
    href: '/farming/juiced-tablets/',
    tag: 'Farming',
    title: 'Juiced Precursor Tablets',
    desc: 'Roll thresholds, 4-tablet setups & tablet flip profits.',
  },
  sekhemas: {
    href: '/farming/sekhemas-farming/',
    tag: 'Farming',
    title: 'Trial of the Sekhemas',
    desc: 'Relic regex picks, Honour survival & Zarokh loot tables.',
  },
  juicedExpedition: {
    href: '/farming/juiced-expedition/',
    tag: 'Farming',
    title: 'Juiced Grand Expedition',
    desc: 'Verisium Remnants, tablet stacks & Perfect Flux hunts.',
  },
  expeditionTabletFarming: {
    href: '/farming/expedition-tablet-farming/',
    tag: 'Farming',
    title: 'Expedition Tablet Farming',
    desc: '3× Irradiated printer, Mountain Mastery & 4-step flip loop.',
  },
  cityExpedition: {
    href: '/farming/city-expedition/',
    tag: 'Farming',
    title: 'City Expedition Manual',
    desc: 'Vaal/Ezomyte Cities, Grand Mirror Deli & Hilda 3+1 setups.',
  },
  nukeZoneExpedition: {
    href: '/farming/nuke-zone-expedition/',
    tag: 'Farming',
    title: 'Nuke Zone Expedition',
    desc: '100% more Effectiveness, Cleansed Nexus & ×2 ROI calc.',
  },
  nukeZoneAbyss: {
    href: '/farming/nuke-zone-abyss/',
    tag: 'Farming',
    title: 'Nuke Zone Abyss',
    desc: 'Doryani 8-mod Corrupted, Ulaman & Agitation scaling.',
  },
  sanguarHuntingGrounds: {
    href: '/farming/sanguar-hunting-grounds/',
    tag: 'Farming',
    title: 'Sanguar Hunting Grounds',
    desc: 'Bloodbound Feeder, Bat Idol target farming & Sanguar Essences.',
  },
  corruptedNexus: {
    href: '/farming/corrupted-nexus-cleansed/',
    tag: 'Farming',
    title: 'Corrupted Nexus & Cleansed',
    desc: '4-mod Rare gate, Doryani T6/T11/T14 & Fracturing Orbs.',
  },
  runeforgedRunes: {
    href: '/crafting/runeforged-crafting-runes/',
    tag: 'Crafting',
    title: 'Runeforged Crafting Runes',
    desc: 'All 15 live-catalog influence, Aldur & meta crafting runes.',
  },
  radianceShaman: {
    href: '/builds/radiance-shaman/',
    tag: 'Build',
    title: 'Radiance Shaman',
    desc: 'Wisdom of the Maji Bonded: runes & Radiant Grief aura.',
  },
  doomToads: {
    href: '/builds/doom-toads-bloodmage/',
    tag: 'Build',
    title: 'Doom Toads Blood Mage',
    desc: 'Doedre\'s Undoing + Imminent Doom Spell Cascade overwrite.',
  },
  poisonburstPathfinder: {
    href: '/builds/poisonburst-pathfinder/',
    tag: 'Build',
    title: 'Poisonburst Pathfinder',
    desc: '1.0.1 Toxic Residue + buffed Herald of Plague spread.',
  },
  juicedBreach: {
    href: '/farming/juiced-breach/',
    tag: 'Farming',
    title: 'Juiced Breach Farming',
    desc: 'Faridun City rare stacking & Lavish Wombgift tables.',
  },
  delirium: {
    href: '/farming/delirium-farming/',
    tag: 'Farming',
    title: 'Delirium & Liquid Emotions',
    desc: 'Fog scaling, Simulacrum Splinters & Grand Mirror returns.',
  },
  splinterFarming: {
    href: '/farming/splinter-farming/',
    tag: 'Farming',
    title: 'Simulacrum Splinter Farming',
    desc: 'Unlock rules, Run-vs-Sell EV math & Atlas boss scaling.',
  },
  ritual: {
    href: '/farming/ritual-farming/',
    tag: 'Farming',
    title: 'Ritual Farming Manual',
    desc: 'Omen hunting, favour thresholds & deferral priority.',
  },
  profitScan: {
    href: '/crafting/profit-crafting-scan/',
    tag: 'Crafting',
    title: 'Profit Crafting Playbook',
    desc: 'Live-catalog audited crafts, omens & expected value scans.',
  },
  swordCraft: {
    href: '/crafting/2h-sword-profit-craft/',
    tag: 'Crafting',
    title: '2H Sword Profit Craft',
    desc: 'Phys base selection, Fracture spots & slam breakpoints.',
  },
  jewelleryCraft: {
    href: '/crafting/jewellery-profit-craft/',
    tag: 'Crafting',
    title: 'Breach Rings & Amulets',
    desc: 'Spirit/+Skill amulet routes & Breach Ring EV math.',
  },
  minionCraft: {
    href: '/crafting/minion-sceptres-helms/',
    tag: 'Crafting',
    title: 'Minion Sceptres & Helms',
    desc: '+2 Minion helmets, Spirit sceptres & high-ES bases.',
  },
  bootsArmour: {
    href: '/crafting/boots-body-armour/',
    tag: 'Crafting',
    title: '35% MS Boots & Body Armour',
    desc: '2-socket boot routes and endgame ES/EV chest crafting.',
  },
  shields: {
    href: '/crafting/block-shields-targes/',
    tag: 'Crafting',
    title: '50% Block Shields & Targes',
    desc: 'Unified block-cap defence crafting for 1.0.1 builds.',
  },
  shieldTitan: {
    href: '/builds/shield-wall-titan/',
    tag: 'Build',
    title: 'Shield Wall Titan',
    desc: 'HC Juggernaut gearing, Armour DR thresholds & skill setup.',
  },
  pinnacleBosser: {
    href: '/builds/pinnacle-bosser/',
    tag: 'Build',
    title: 'Pinnacle Bosser Manual',
    desc: 'All-rounder Spirit budgeting, minion scaling & boss tech.',
  },
  metaMapper: {
    href: '/builds/meta-mapper/',
    tag: 'Build',
    title: 'Lightning Arrow Deadeye',
    desc: 'High-speed mapping setup, Spirit picks & gear priorities.',
  },
  docsReference: {
    href: '/docs/reference/',
    tag: 'Docs',
    title: 'CLI & MCP Reference',
    desc: 'Complete 68-tool surface, schemas & offline architecture.',
  },
  docsCrafting: {
    href: '/docs/crafting-and-pricing/',
    tag: 'Docs',
    title: 'Crafting & Pricing Engine',
    desc: 'Bellman SSP MDP solver & live Trade2 comp receipts.',
  },
};

const TOOL_TO_MANUALS = {
  anoint: [MANUAL_LINKS.jewelleryCraft, MANUAL_LINKS.delirium, MANUAL_LINKS.splinterFarming],
  armour: [MANUAL_LINKS.shieldTitan, MANUAL_LINKS.shields, MANUAL_LINKS.bootsArmour],
  bench: [MANUAL_LINKS.docsReference, MANUAL_LINKS.profitScan, MANUAL_LINKS.castleHopping],
  bosses: [MANUAL_LINKS.citadelRush, MANUAL_LINKS.pinnacleBosser, MANUAL_LINKS.sekhemas, MANUAL_LINKS.juicedTablets],
  check: [MANUAL_LINKS.runeforgedRunes, MANUAL_LINKS.profitScan, MANUAL_LINKS.swordCraft, MANUAL_LINKS.docsCrafting],
  commanders: [MANUAL_LINKS.castleHopping, MANUAL_LINKS.conquerorsBlog, MANUAL_LINKS.corruptedNexus, MANUAL_LINKS.citadelRush],
  craft: [MANUAL_LINKS.profitScan, MANUAL_LINKS.runeforgedRunes, MANUAL_LINKS.swordCraft, MANUAL_LINKS.jewelleryCraft],
  filter: [MANUAL_LINKS.juicedBreach, MANUAL_LINKS.delirium, MANUAL_LINKS.juicedTablets, MANUAL_LINKS.expeditionTabletFarming],
  pob: [MANUAL_LINKS.pinnacleBosser, MANUAL_LINKS.shieldTitan, MANUAL_LINKS.metaMapper, MANUAL_LINKS.docsReference],
  prices: [MANUAL_LINKS.profitScan, MANUAL_LINKS.juicedTablets, MANUAL_LINKS.delirium, MANUAL_LINKS.docsCrafting],
  regex: [MANUAL_LINKS.nukeZoneExpedition, MANUAL_LINKS.expeditionTabletFarming, MANUAL_LINKS.juicedTablets, MANUAL_LINKS.sekhemas, MANUAL_LINKS.juicedExpedition],
  spectres: [MANUAL_LINKS.minionCraft, MANUAL_LINKS.pinnacleBosser, MANUAL_LINKS.ritual],
  spirit: [MANUAL_LINKS.pinnacleBosser, MANUAL_LINKS.radianceShaman, MANUAL_LINKS.metaMapper, MANUAL_LINKS.minionCraft],
  timeless: [MANUAL_LINKS.pinnacleBosser, MANUAL_LINKS.metaMapper, MANUAL_LINKS.radianceShaman, MANUAL_LINKS.sekhemas],
  war: [MANUAL_LINKS.castleHopping, MANUAL_LINKS.conquerorsBlog, MANUAL_LINKS.corruptedNexus, MANUAL_LINKS.citadelRush],
};

function getCrosslinkSpec(urlPath) {
  const segments = urlPath.split('/').filter(Boolean);
  if (segments.length === 0) return null;

  // Browser tools -> Related Field Manuals
  if (segments.length === 1 && TOOL_SLUGS.has(segments[0])) {
    const items = TOOL_TO_MANUALS[segments[0]];
    if (!items) return null;
    return {
      eyebrow: 'Related Field Manuals',
      heading: 'Read the Strategy Behind the Math',
      items,
    };
  }

  // Field manuals -> Open in Interactive Tool
  if (segments.length >= 2 && (segments[0] === 'farming' || segments[0] === 'crafting' || segments[0] === 'builds')) {
    const section = segments[0];
    const slug = segments[1].replace(/\.html$/i, '');
    let items;

    if (section === 'farming') {
      if (slug === 'conquerors-castle-hopping') {
        items = [TOOL_LINKS.war, TOOL_LINKS.commanders, TOOL_LINKS.conquerorsBlog, TOOL_LINKS.regex];
      } else if (slug === 'delirium-farming' || slug === 'splinter-farming') {
        items = [TOOL_LINKS.bosses, TOOL_LINKS.anoint, TOOL_LINKS.prices, TOOL_LINKS.regex];
      } else if (slug === 'sekhemas-farming' || slug === 'trial-of-chaos') {
        items = [TOOL_LINKS.bosses, TOOL_LINKS.regex, TOOL_LINKS.prices, TOOL_LINKS.armour];
      } else if (slug === 'citadel-halls-rush' || slug === 'vaal-temple-atziri') {
        items = [TOOL_LINKS.bosses, TOOL_LINKS.regex, TOOL_LINKS.prices, TOOL_LINKS.war];
      } else {
        items = [TOOL_LINKS.regex, TOOL_LINKS.prices, TOOL_LINKS.bosses, TOOL_LINKS.war];
      }
    } else if (section === 'crafting') {
      if (slug === 'jewellery-profit-craft') {
        items = [TOOL_LINKS.anoint, TOOL_LINKS.timeless, TOOL_LINKS.craft, TOOL_LINKS.prices];
      } else if (slug === 'minion-sceptres-helms') {
        items = [TOOL_LINKS.craft, TOOL_LINKS.spirit, TOOL_LINKS.spectres, TOOL_LINKS.pob];
      } else {
        items = [TOOL_LINKS.craft, TOOL_LINKS.prices, TOOL_LINKS.check, TOOL_LINKS.pob];
      }
    } else {
      // builds
      if (slug === 'shield-wall-titan') {
        items = [TOOL_LINKS.pob, TOOL_LINKS.armour, TOOL_LINKS.spirit, TOOL_LINKS.bosses];
      } else if (slug === 'pinnacle-bosser') {
        items = [TOOL_LINKS.pob, TOOL_LINKS.bosses, TOOL_LINKS.timeless, TOOL_LINKS.spirit];
      } else {
        items = [TOOL_LINKS.pob, TOOL_LINKS.timeless, TOOL_LINKS.spirit, TOOL_LINKS.armour];
      }
    }

    return {
      eyebrow: 'Open in Interactive Tool',
      heading: 'Run This Guide in the Browser',
      items,
    };
  }

  return null;
}

function buildCrosslinkHtml(spec) {
  const cards = spec.items
    .map(
      (item) => `      <a class="exile-xl-card" href="${escapeAttr(item.href)}">
        <span class="exile-xl-tag">${escapeAttr(item.tag)}</span>
        <strong class="exile-xl-title">${escapeAttr(item.title)}</strong>
        <span class="exile-xl-desc">${escapeAttr(item.desc)}</span>
      </a>`
    )
    .join('\n');

  return `
<section class="exile-crosslinks" data-exile-crosslinks="1" data-pagefind-ignore aria-label="${escapeAttr(spec.eyebrow)}">
  <style>
    .exile-crosslinks {
      box-sizing: border-box;
      width: min(100% - 2rem, 1200px);
      margin: 2rem auto 1.5rem;
      padding: 1.15rem 1.25rem;
      border-radius: 14px;
      border: 1px solid rgba(214, 173, 96, 0.28);
      background: linear-gradient(180deg, rgba(20, 21, 33, 0.92), rgba(11, 12, 20, 0.95));
      font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif;
    }
    .exile-crosslinks *, .exile-crosslinks *::before, .exile-crosslinks *::after {
      box-sizing: border-box;
    }
    .exile-xl-head {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      justify-content: space-between;
      gap: 0.4rem 1rem;
      margin-bottom: 0.85rem;
    }
    .exile-xl-eyebrow {
      font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, monospace;
      font-size: 0.7rem;
      font-weight: 700;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: #f2c977;
    }
    .exile-xl-heading {
      margin: 0;
      font-family: "Cinzel", Georgia, serif;
      font-size: 1.04rem;
      font-weight: 700;
      color: #f3ecdd;
    }
    .exile-xl-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 0.65rem;
    }
    .exile-xl-card {
      display: flex;
      flex-direction: column;
      gap: 0.22rem;
      padding: 0.78rem 0.9rem;
      border-radius: 10px;
      border: 1px solid rgba(243, 236, 221, 0.12);
      background: rgba(8, 8, 14, 0.72);
      color: #f3ecdd;
      text-decoration: none;
      transition: border-color 0.16s ease, transform 0.16s ease, background 0.16s ease;
    }
    .exile-xl-card:hover {
      border-color: rgba(242, 201, 119, 0.58);
      background: rgba(214, 173, 96, 0.08);
      transform: translateY(-1px);
    }
    .exile-xl-tag {
      font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, monospace;
      font-size: 0.66rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #5ad2c5;
    }
    .exile-xl-title {
      font-size: 0.9rem;
      font-weight: 700;
      color: #fbf5e9;
      line-height: 1.25;
    }
    .exile-xl-desc {
      font-size: 0.78rem;
      color: #9f9ab2;
      line-height: 1.4;
    }
    @media (max-width: 640px) {
      .exile-crosslinks {
        width: min(100% - 1.5rem, 1200px);
        padding: 0.95rem;
        margin: 1.5rem auto 1.15rem;
      }
      .exile-xl-grid {
        grid-template-columns: 1fr;
      }
    }
  </style>
  <div class="exile-xl-head">
    <span class="exile-xl-eyebrow">${escapeAttr(spec.eyebrow)}</span>
    <p class="exile-xl-heading">${escapeAttr(spec.heading)}</p>
  </div>
  <div class="exile-xl-grid">
${cards}
  </div>
</section>
`;
}

const COMPANION_SECTIONS = new Set(['farming', 'crafting', 'builds', 'blog']);

const CONQUERORS_GUIDE_PATHS = new Set([
  '/blog/conquerors-of-wraeclast-1-0-1-guide/',
  '/farming/conquerors-castle-hopping/',
  '/farming/offline-commanders-gold-roi/',
]);

const BOSS_GUIDE_PATHS = new Set([
  '/farming/pinnacle-boss-farming/',
  '/farming/empowered-kulemak/',
  '/farming/citadel-halls-rush/',
  '/farming/sekhemas-farming/',
  '/farming/trial-of-chaos/',
]);

const COMPANION_TOOLS = {
  commanders: { href: '/commanders/', label: '2-Row Army & Commander Planner' },
  war: { href: '/war/', label: 'Live War Map' },
  prices: { href: '/prices/', label: 'Live 15m Prices' },
  bosses: { href: '/bosses/', label: 'Pinnacle Boss Run-vs-Sell EV' },
  pobSurvival: { href: '/pob/', label: 'PoB2 Survival Auditor' },
  tabletRolling: { href: '/crafting/tablet-rolling/', label: '55 0-FP Tablet Regexes' },
  waystoneRegex: { href: '/regex/', label: 'Waystone Regex Builder' },
  craft: { href: '/craft/', label: 'Crafting EV Coach' },
  stashRegex: { href: '/regex/', label: 'Stash Regex Builder' },
  pobPaste: { href: '/pob/', label: 'PoB2 Paste Auditor' },
  timeless: { href: '/timeless/', label: 'Timeless Jewel Solver' },
  supports: { href: '/supports/', label: 'Support & Lineage Cap' },
  filter: { href: '/filter/', label: '1.0.1 Filter Healer' },
};

const COMPANION_BAR_STYLE = `  <style data-exile-companion-style="1">
    .exile-companion-bar {
      box-sizing: border-box;
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.45rem 0.65rem;
      max-width: 100%;
      margin: 0.75rem 0 0.9rem;
      padding: 0.42rem 0.6rem 0.42rem 0.75rem;
      border-radius: 10px;
      border: 1px solid rgba(214, 173, 96, 0.34);
      background: linear-gradient(180deg, rgba(20, 21, 33, 0.94), rgba(11, 12, 20, 0.96));
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.28);
      font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif;
      text-align: left;
    }
    .exile-companion-bar *, .exile-companion-bar *::before, .exile-companion-bar *::after {
      box-sizing: border-box;
    }
    .exile-cb-label {
      font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, monospace;
      font-size: 0.64rem;
      font-weight: 700;
      letter-spacing: 0.09em;
      text-transform: uppercase;
      color: #f2c977;
      white-space: nowrap;
      padding-right: 0.2rem;
    }
    .exile-cb-links {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.38rem;
    }
    .exile-cb-link {
      display: inline-flex;
      align-items: center;
      gap: 0.3rem;
      padding: 0.26rem 0.6rem;
      border-radius: 999px;
      border: 1px solid rgba(242, 201, 119, 0.28);
      background: rgba(8, 8, 14, 0.78);
      color: #f3ecdd;
      font-size: 0.76rem;
      font-weight: 600;
      line-height: 1.25;
      text-decoration: none;
      white-space: nowrap;
      transition: border-color 0.15s ease, background 0.15s ease, color 0.15s ease;
    }
    .exile-cb-link:hover {
      border-color: rgba(242, 201, 119, 0.72);
      background: rgba(214, 173, 96, 0.14);
      color: #fff8eb;
    }
    .exile-cb-arrow {
      color: #f2c977;
      font-size: 0.78rem;
      line-height: 1;
    }
    @media (max-width: 640px) {
      .exile-companion-bar {
        display: flex;
        width: 100%;
        padding: 0.48rem 0.6rem;
      }
      .exile-cb-link {
        white-space: normal;
        font-size: 0.74rem;
      }
    }
  </style>`;

function getCompanionTools(urlPath) {
  const segments = urlPath.split('/').filter(Boolean);
  if (segments.length < 2 || !COMPANION_SECTIONS.has(segments[0])) return null;

  const normalized = urlPath.endsWith('/') ? urlPath : `${urlPath}/`;
  if (CONQUERORS_GUIDE_PATHS.has(normalized)) {
    return [COMPANION_TOOLS.commanders, COMPANION_TOOLS.war, COMPANION_TOOLS.prices];
  }
  if (BOSS_GUIDE_PATHS.has(normalized)) {
    return [COMPANION_TOOLS.bosses, COMPANION_TOOLS.prices, COMPANION_TOOLS.pobSurvival];
  }
  if (segments[0] === 'farming') {
    return [COMPANION_TOOLS.tabletRolling, COMPANION_TOOLS.waystoneRegex, COMPANION_TOOLS.prices];
  }
  if (segments[0] === 'crafting') {
    return [COMPANION_TOOLS.craft, COMPANION_TOOLS.prices, COMPANION_TOOLS.stashRegex];
  }
  if (segments[0] === 'builds') {
    return [COMPANION_TOOLS.pobPaste, COMPANION_TOOLS.timeless, COMPANION_TOOLS.supports];
  }
  return [COMPANION_TOOLS.prices, COMPANION_TOOLS.pobPaste, COMPANION_TOOLS.filter];
}

function buildCompanionBarHtml(tools, urlPath) {
  const fromAttr = escapeAttr(urlPath);
  const links = tools
    .map(
      (tool) =>
        `    <a class="exile-cb-link" href="${escapeAttr(tool.href)}" data-umami-event="companion_tool_click" data-umami-event-target="${escapeAttr(tool.href)}" data-umami-event-from="${fromAttr}">${escapeAttr(tool.label)} <span class="exile-cb-arrow" aria-hidden="true">&rarr;</span></a>`
    )
    .join('\n');

  return `\n<aside class="exile-companion-bar" data-pagefind-ignore aria-label="Companion interactive tools">\n  <span class="exile-cb-label">Companion Tools</span>\n  <div class="exile-cb-links">\n${links}\n  </div>\n</aside>`;
}

function injectCompanionBar(body, urlPath) {
  if (/class\s*=\s*["'][^"']*\bexile-companion-bar\b/i.test(body)) {
    return { html: body, injected: false };
  }
  const tools = getCompanionTools(urlPath);
  if (!tools) return { html: body, injected: false };

  const h1CloseMatch = body.match(/<\/h1\s*>/i);
  if (!h1CloseMatch || h1CloseMatch.index === undefined) {
    return { html: body, injected: false };
  }
  const insertAt = h1CloseMatch.index + h1CloseMatch[0].length;
  const bar = buildCompanionBarHtml(tools, urlPath);
  return {
    html: `${body.slice(0, insertAt)}${bar}${body.slice(insertAt)}`,
    injected: true,
  };
}

function injectCrosslinks(html, urlPath) {
  if (/data-exile-crosslinks/i.test(html)) return { html, injected: false };
  const spec = getCrosslinkSpec(urlPath);
  if (!spec) return { html, injected: false };

  const block = buildCrosslinkHtml(spec);
  const mainCloseIdx = html.search(/<\/main>/i);
  if (mainCloseIdx !== -1) {
    return {
      html: `${html.slice(0, mainCloseIdx)}${block}${html.slice(mainCloseIdx)}`,
      injected: true,
    };
  }
  const footerIdx = html.search(/<footer\b/i);
  if (footerIdx !== -1) {
    return {
      html: `${html.slice(0, footerIdx)}${block}${html.slice(footerIdx)}`,
      injected: true,
    };
  }
  const bodyCloseIdx = html.search(/<\/body>/i);
  if (bodyCloseIdx !== -1) {
    return {
      html: `${html.slice(0, bodyCloseIdx)}${block}${html.slice(bodyCloseIdx)}`,
      injected: true,
    };
  }
  return { html, injected: false };
}

function decodeEntities(str) {
  return str
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&middot;/gi, '·')
    .replace(/&lsquo;/gi, '‘')
    .replace(/&rsquo;/gi, '’')
    .replace(/&ldquo;/gi, '“')
    .replace(/&rdquo;/gi, '”')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function stripTags(html) {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?%)\]])/g, '$1')
    .replace(/([(\[])\s+/g, '$1')
    .trim();
}

function escapeAttr(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function truncateText(text, maxLen = 158) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen - 1);
  const lastSentence = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (lastSentence >= 95) {
    return slice.slice(0, lastSentence + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(' ');
  let cut = (lastSpace > 90 ? slice.slice(0, lastSpace) : slice).replace(/[.,;:\-–—(&+]+$/, '').trim();
  const openIdx = cut.lastIndexOf('(');
  if (openIdx > cut.lastIndexOf(')') && openIdx >= 90) {
    cut = cut.slice(0, openIdx).replace(/[.,;:\-–—]+$/, '').trim();
  }
  return `${cut}…`;
}

function toUrlPath(relPosix) {
  if (relPosix === 'index.html') return '/';
  if (relPosix.endsWith('/index.html')) {
    return `/${relPosix.slice(0, -'index.html'.length)}`;
  }
  if (relPosix.endsWith('.html')) {
    return `/${relPosix.slice(0, -'.html'.length)}`;
  }
  return `/${relPosix}`;
}

function optimizeTitle(urlPath, rawTitle) {
  if (EXPLICIT_TITLES[urlPath]) return EXPLICIT_TITLES[urlPath];
  if (rawTitle.length <= 60) return rawTitle;

  let t = rawTitle
    .replace(/\s*\|\s*exile-mcp\s*$/i, '')
    .replace(/\s*[—–]\s*exile-mcp\s*$/i, '')
    .replace(/\bMod Pool, T1 ilvl & Weight Table\b/i, 'Mod Pool & T1 ilvl')
    .replace(/\bWaystones \(T11–T16 High\)/i, 'Waystones (T11–T16)')
    .replace(/\bAnoint Recipes \((\d+) Notables\)/i, 'Anoints ($1)')
    .replace(/\bBind Spectres \((\d+[–+]\d* Spirit)\) — (\d+) Spectres\b/i, 'Spectres ($1) · $2')
    .replace(/\s*—\s*PoE\s*2\s*1\.0(?:\s*\/\s*1\.0\.1)?(?:\s+Conquerors of Wraeclast)?(?:\s+Build)?\s+(?:Field Manual|Guide)\b/i, ' | PoE 2 1.0.1')
    .replace(/\s*—\s*PoE\s*2\s*\(1\.0\s*\/\s*1\.0\.1\)/i, ' | PoE 2 1.0.1')
    .replace(/\s*—\s*PoE2\s*1\.0\.1(?:\s+Conquerors of Wraeclast)?/i, ' | PoE 2 1.0.1')
    .replace(/\s*—\s*PoE\s*2\s*1\.0\.1(?:\s+Conquerors of Wraeclast)?/i, ' | PoE 2 1.0.1')
    .replace(/\bField Manual\b/gi, 'Guide')
    .replace(/\s+\(PoE2\s*1\.0(?:\s*\/\s*1\.0\.1)?\s+Guide\)\s*$/i, ' | PoE 2')
    .replace(/^PoE\s*2\s+1\.0\.1\s+/i, 'PoE 2 ')
    .replace(/\s*\|\s*/g, ' | ')
    .replace(/\s+/g, ' ')
    .trim();

  if (t.length <= 60) {
    if (t.length < 34 && /Mod Pool & T1 ilvl$/i.test(t)) {
      return t.replace(/Mod Pool & T1 ilvl$/i, 'Mod Pool, T1 ilvl & Weights');
    }
    return t;
  }

  // Strip parenthetical subtitle details before cutting hard
  const shorter = t
    .replace(/\s*\((?:Master at Arms|Monk|Shadow|Sorceress|Doedre's Undoing|Toxic Residue|Wisdom of the Maji|Doryani 8-Mod & Ulaman|100% More Effectiveness|All 15 PoE 2 1\.0\.1 Runes|1\.0 Crit Rework \+ Essence of Horror)\)/gi, '')
    .replace(/\s*—\s*[^|]+(?=\s*\|\s*PoE 2)/i, '')
    .replace(/\s+Conquerors of Wraeclast:?/gi, '')
    .replace(/\s+Guide\s*\|\s*PoE 2 1\.0\.1$/i, ' | PoE 2 1.0.1')
    .replace(/\s+1\.0\.1$/i, '')
    .replace(/\s*\|\s*/g, ' | ')
    .replace(/\s+/g, ' ')
    .trim();

  if (shorter.length <= 60) {
    if (shorter.length < 32 && urlPath.startsWith('/builds/')) {
      return shorter.replace(/\s*\|\s*PoE 2$/i, ' Build Guide | PoE 2 1.0.1');
    }
    if (shorter.length < 32 && urlPath.startsWith('/farming/')) {
      return shorter.replace(/\s*\|\s*PoE 2$/i, ' Guide | PoE 2 1.0.1');
    }
    return shorter;
  }

  // Hard word-boundary trim keeping room for brand/game suffix if absent
  const suffix = /\bPoE\s*2\b/i.test(shorter) ? '' : ' | PoE 2';
  const maxBase = 60 - suffix.length;
  const slice = shorter.slice(0, maxBase);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = (lastSpace > 25 ? slice.slice(0, lastSpace) : slice).replace(/[.,;:\-–—|(&+]+$/, '').trim();
  const finalTitle = `${cut}${suffix}`.replace(/\s*\|\s*/g, ' | ').replace(/\s+/g, ' ').trim();
  return finalTitle;
}

function replaceMetaContent(head, attr, value, newContent) {
  const escaped = escapeAttr(newContent);
  const re = new RegExp(
    `(<meta\\b[^>]*\\b${attr}\\s*=\\s*["']${value}["'][^>]*\\bcontent\\s*=\\s*)(?:"[^"]*"|'[^']*')`,
    'i'
  );
  if (re.test(head)) return head.replace(re, `$1"${escaped}"`);
  // Handle reversed attribute order: content="..." name="..."
  const reRev = new RegExp(
    `(<meta\\b[^>]*\\bcontent\\s*=\\s*)(?:"[^"]*"|'[^']*')([^>]*\\b${attr}\\s*=\\s*["']${value}["'][^>]*>)`,
    'i'
  );
  if (reRev.test(head)) return head.replace(reRev, `$1"${escaped}"$2`);
  return head;
}

function extractMetaContent(head, attr, value) {
  const pattern = new RegExp(
    `<meta\\b[^>]*\\b${attr}\\s*=\\s*["']${value}["'][^>]*>`,
    'i'
  );
  const tag = head.match(pattern)?.[0];
  if (!tag) return null;
  const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  if (!contentMatch) return null;
  return decodeEntities(contentMatch[1] ?? contentMatch[2] ?? '').trim();
}

function hasMeta(head, attr, value) {
  const pattern = new RegExp(
    `<meta\\b[^>]*\\b${attr}\\s*=\\s*["']${value}["'][^>]*>`,
    'i'
  );
  return pattern.test(head);
}

function extractTitle(head) {
  const match = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? stripTags(match[1]) : 'exile-mcp';
}

function extractH1(body) {
  const match = body.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  return match ? stripTags(match[1]) : '';
}

function extractFirstParagraph(body) {
  const cleaned = body
    .replace(/<header\b[^>]*class="[^"]*nav-dock[^"]*"[^>]*>[\s\S]*?<\/header>/gi, ' ')
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ');

  const leadRegex = /<p\b[^>]*class="[^"]*(?:lead|subtitle|deck|hero-sub|eyebrow-sub)[^"]*"[^>]*>([\s\S]*?)<\/p>/gi;
  for (const m of cleaned.matchAll(leadRegex)) {
    const text = stripTags(m[1]);
    if (text.length >= 45) return text;
  }

  const pRegex = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  for (const m of cleaned.matchAll(pRegex)) {
    const text = stripTags(m[1]);
    if (text.length >= 45) return text;
  }
  return '';
}

function buildFallbackDescription(urlPath, title, h1, firstP) {
  if (EXPLICIT_DESCRIPTIONS[urlPath]) {
    return EXPLICIT_DESCRIPTIONS[urlPath];
  }
  const cleanTitle = title.replace(/\s*[—|–-]\s*exile-mcp\s*$/i, '').trim();
  if (h1 && firstP) {
    const lead = firstP.toLowerCase().startsWith(h1.toLowerCase().slice(0, 20))
      ? firstP
      : `${h1}: ${firstP}`;
    return truncateText(lead, 158);
  }
  if (firstP) return truncateText(firstP, 158);
  if (h1) return truncateText(`${h1} — Path of Exile 2 (1.0.1) guide and interactive reference from exile-mcp.`, 158);
  return truncateText(`${cleanTitle} — Path of Exile 2 (1.0.1) tool and reference from exile-mcp.`, 158);
}

function titleCaseSlug(slug) {
  return slug
    .replace(/\.html$/i, '')
    .split('-')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function buildBreadcrumbList(urlPath, pageName) {
  const items = [
    {
      '@type': 'ListItem',
      position: 1,
      name: 'Home',
      item: `${SITE_URL}/`,
    },
  ];

  const segments = urlPath.split('/').filter(Boolean);
  if (segments.length === 0) return null;

  if (segments.length >= 2) {
    const section = segments[0];
    const sectionName = SECTION_LABELS[section] || titleCaseSlug(section);
    items.push({
      '@type': 'ListItem',
      position: 2,
      name: sectionName,
      item: `${SITE_URL}/${section}/`,
    });
    items.push({
      '@type': 'ListItem',
      position: 3,
      name: pageName,
      item: `${SITE_URL}${urlPath}`,
    });
  } else {
    items.push({
      '@type': 'ListItem',
      position: 2,
      name: pageName,
      item: `${SITE_URL}${urlPath}`,
    });
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items,
  };
}

function isSectionIndex(segments) {
  return (
    segments.length === 1 &&
    !TOOL_SLUGS.has(segments[0]) &&
    (segments[0] === 'farming' ||
      segments[0] === 'crafting' ||
      segments[0] === 'builds' ||
      segments[0] === 'docs' ||
      segments[0] === 'blog')
  );
}

function buildToolAppSchema(name, url, description) {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name,
    url,
    description,
    applicationCategory: 'GameApplication',
    operatingSystem: 'Any',
    browserRequirements: 'Requires JavaScript',
    isAccessibleForFree: true,
    license: 'https://opensource.org/licenses/MIT',
    image: OG_IMAGE_URL,
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
    publisher: {
      '@type': 'Organization',
      name: 'exile-mcp',
      url: SITE_URL,
    },
  };
}

function buildJsonLd(urlPath, title, h1, description, mtimeIso) {
  const segments = urlPath.split('/').filter(Boolean);
  if (segments.length === 0) return [];

  const first = segments[0];
  const shortName = (h1 || title.replace(/\s*[—|–-]\s*exile-mcp\s*$/i, '')).trim();
  const canonicalUrl = `${SITE_URL}${urlPath}`;
  const breadcrumb = buildBreadcrumbList(urlPath, shortName);
  const schemas = [];

  if (TOOL_SLUGS.has(first) && segments.length === 1) {
    schemas.push(buildToolAppSchema(shortName, canonicalUrl, description));
  } else if (isSectionIndex(segments)) {
    schemas.push({
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: shortName,
      url: canonicalUrl,
      description,
      isPartOf: {
        '@type': 'WebSite',
        name: 'exile-mcp',
        url: `${SITE_URL}/`,
      },
    });
  } else {
    // All manuals, docs articles, blog posts, and generated SEO hub pages
    schemas.push({
      '@context': 'https://schema.org',
      '@type': 'TechArticle',
      headline: shortName,
      description,
      url: canonicalUrl,
      mainEntityOfPage: canonicalUrl,
      dateModified: mtimeIso.slice(0, 10),
      image: OG_IMAGE_URL,
      inLanguage: 'en',
      license: 'https://opensource.org/licenses/MIT',
      codeRepository: REPO_URL,
      author: {
        '@type': 'Organization',
        name: 'exile-mcp',
        url: SITE_URL,
      },
      publisher: {
        '@type': 'Organization',
        name: 'exile-mcp',
        url: SITE_URL,
      },
      about: {
        '@type': 'VideoGame',
        name: 'Path of Exile 2',
      },
    });
  }

  if (breadcrumb) schemas.push(breadcrumb);
  if (FAQ_SCHEMAS_BY_PATH[urlPath]) {
    schemas.push(FAQ_SCHEMAS_BY_PATH[urlPath]);
  }
  return schemas;
}

function walkHtml(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkHtml(full));
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      files.push(full);
    }
  }
  return files;
}

if (!fs.existsSync(distDir)) {
  console.error(`[enhance-static-seo] dist directory not found: ${distDir}`);
  process.exit(1);
}

const files = walkHtml(distDir);
const stats = {
  scanned: 0,
  skipped: 0,
  modified: 0,
  canonicalsAdded: 0,
  descriptionsAdded: 0,
  ogBlocksAdded: 0,
  twitterBlocksAdded: 0,
  twitterUpgraded: 0,
  jsonLdAdded: 0,
  jsonLdUpgraded: 0,
  faqAdded: 0,
  rssAdded: 0,
  titlesOptimized: 0,
  descriptionsOptimized: 0,
  blogLinksNormalized: 0,
  crosslinksInjected: 0,
  companionBarsInjected: 0,
};

for (const file of files) {
  const name = path.basename(file);
  if (/^(404|google[a-z0-9_-]*)\.html$/i.test(name)) {
    stats.skipped++;
    continue;
  }

  stats.scanned++;
  const relPosix = path.relative(distDir, file).split(path.sep).join('/');
  const urlPath = toUrlPath(relPosix);
  const canonicalUrl = `${SITE_URL}${urlPath}`;
  let html = fs.readFileSync(file, 'utf8');
  let changed = false;

  const headCloseIdx = html.search(/<\/head>/i);
  const headOpenMatch = html.match(/<head\b[^>]*>/i);
  if (headCloseIdx === -1 || !headOpenMatch) continue;

  const headStartIdx = headOpenMatch.index + headOpenMatch[0].length;
  let head = html.slice(headStartIdx, headCloseIdx);
  let body = html.slice(headCloseIdx);

  const segments = urlPath.split('/').filter(Boolean);
  const isToolPage = segments.length === 1 && TOOL_SLUGS.has(segments[0]);

  // Upgrade existing twitter:card="summary" -> "summary_large_image" (e.g. /armour/)
  const twCardRe = /(<meta\b[^>]*\bname\s*=\s*["']twitter:card["'][^>]*\bcontent\s*=\s*["'])(?!summary_large_image["'])([^"']*)(["'][^>]*>)/i;
  if (twCardRe.test(head)) {
    head = head.replace(twCardRe, '$1summary_large_image$3');
    stats.twitterUpgraded++;
    changed = true;
  }

  // Upgrade inline JSON-LD "WebApplication" -> "SoftwareApplication" on tool pages
  if (isToolPage && /"@type"\s*:\s*"WebApplication"/.test(head)) {
    head = head.replace(/"@type"\s*:\s*"WebApplication"/g, '"@type": "SoftwareApplication"');
    stats.jsonLdUpgraded++;
    changed = true;
  }

  let title = extractTitle(head);
  const h1 = extractH1(body);
  const firstP = extractFirstParagraph(body);
  let description = extractMetaContent(head, 'name', 'description');

  // Optimize overly long or CTR-weak titles (keeping og:title & twitter:title aligned)
  const optimizedTitle = optimizeTitle(urlPath, title);
  if (optimizedTitle && optimizedTitle !== title) {
    head = head.replace(/<title[^>]*>[\s\S]*?<\/title>/i, `<title>${escapeAttr(optimizedTitle)}</title>`);
    if (hasMeta(head, 'property', 'og:title')) {
      head = replaceMetaContent(head, 'property', 'og:title', optimizedTitle);
    }
    if (hasMeta(head, 'name', 'twitter:title')) {
      head = replaceMetaContent(head, 'name', 'twitter:title', optimizedTitle);
    }
    title = optimizedTitle;
    stats.titlesOptimized++;
    changed = true;
  }

  const additions = [];

  if (!description) {
    description = buildFallbackDescription(urlPath, title, h1, firstP);
    additions.push(`  <meta name="description" content="${escapeAttr(description)}" />`);
    stats.descriptionsAdded++;
  } else {
    const targetDesc = EXPLICIT_DESCRIPTIONS[urlPath]
      ? EXPLICIT_DESCRIPTIONS[urlPath]
      : description.length > 160
        ? truncateText(description, 158)
        : description;
    if (targetDesc !== description) {
      head = replaceMetaContent(head, 'name', 'description', targetDesc);
      if (hasMeta(head, 'property', 'og:description')) {
        head = replaceMetaContent(head, 'property', 'og:description', targetDesc);
      }
      if (hasMeta(head, 'name', 'twitter:description')) {
        head = replaceMetaContent(head, 'name', 'twitter:description', targetDesc);
      }
      description = targetDesc;
      stats.descriptionsOptimized++;
      changed = true;
    }
  }

  if (!/<link\b[^>]*\brel\s*=\s*["']canonical["'][^>]*>/i.test(head)) {
    additions.push(`  <link rel="canonical" href="${escapeAttr(canonicalUrl)}" />`);
    stats.canonicalsAdded++;
  }

  if (!/<link\b[^>]*\bhref\s*=\s*["'][^"']*favicon\.ico["'][^>]*>/i.test(head)) {
    additions.push(`  <link rel="icon" href="/favicon.ico" sizes="48x48" />`);
    additions.push(`  <link rel="icon" href="/favicon-48x48.png" type="image/png" sizes="48x48" />`);
    additions.push(`  <link rel="icon" href="/favicon-32x32.png" type="image/png" sizes="32x32" />`);
    additions.push(`  <link rel="icon" href="/favicon-16x16.png" type="image/png" sizes="16x16" />`);
  }
  if (!/<link\b[^>]*\brel\s*=\s*["']apple-touch-icon["'][^>]*>/i.test(head)) {
    additions.push(`  <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" />`);
  }
  if (!/<link\b[^>]*\brel\s*=\s*["']manifest["'][^>]*>/i.test(head)) {
    additions.push(`  <link rel="manifest" href="/site.webmanifest" />`);
  }
  if (!/<link\b[^>]*\btype\s*=\s*["']application\/rss\+xml["'][^>]*>/i.test(head)) {
    additions.push(
      `  <link rel="alternate" type="application/rss+xml" title="exile-mcp PoE 2 Guides &amp; Meta Pulse" href="${SITE_URL}/rss.xml" />`
    );
    stats.rssAdded++;
  }

  const isArticle =
    /^\/(blog|farming|crafting|builds|docs)\//.test(urlPath) && segments.length >= 2;
  let addedOg = false;
  if (!hasMeta(head, 'property', 'og:type')) {
    additions.push(`  <meta property="og:type" content="${isArticle ? 'article' : 'website'}" />`);
    addedOg = true;
  }
  if (!hasMeta(head, 'property', 'og:site_name')) {
    additions.push(`  <meta property="og:site_name" content="exile-mcp" />`);
    addedOg = true;
  }
  if (!hasMeta(head, 'property', 'og:title')) {
    additions.push(`  <meta property="og:title" content="${escapeAttr(title)}" />`);
    addedOg = true;
  }
  if (!hasMeta(head, 'property', 'og:description')) {
    additions.push(`  <meta property="og:description" content="${escapeAttr(description)}" />`);
    addedOg = true;
  }
  if (!hasMeta(head, 'property', 'og:url')) {
    additions.push(`  <meta property="og:url" content="${escapeAttr(canonicalUrl)}" />`);
    addedOg = true;
  }
  if (!hasMeta(head, 'property', 'og:image')) {
    additions.push(`  <meta property="og:image" content="${escapeAttr(OG_IMAGE_URL)}" />`);
    addedOg = true;
  }
  if (!hasMeta(head, 'property', 'og:image:width')) {
    additions.push(`  <meta property="og:image:width" content="1200" />`);
    addedOg = true;
  }
  if (!hasMeta(head, 'property', 'og:image:height')) {
    additions.push(`  <meta property="og:image:height" content="630" />`);
    addedOg = true;
  }
  if (!hasMeta(head, 'property', 'og:image:alt')) {
    additions.push(`  <meta property="og:image:alt" content="${escapeAttr(title)}" />`);
    addedOg = true;
  }
  if (addedOg) stats.ogBlocksAdded++;

  let addedTw = false;
  if (!hasMeta(head, 'name', 'twitter:card')) {
    additions.push(`  <meta name="twitter:card" content="summary_large_image" />`);
    addedTw = true;
  }
  if (!hasMeta(head, 'name', 'twitter:title')) {
    additions.push(`  <meta name="twitter:title" content="${escapeAttr(title)}" />`);
    addedTw = true;
  }
  if (!hasMeta(head, 'name', 'twitter:description')) {
    additions.push(`  <meta name="twitter:description" content="${escapeAttr(description)}" />`);
    addedTw = true;
  }
  if (!hasMeta(head, 'name', 'twitter:image')) {
    additions.push(`  <meta name="twitter:image" content="${escapeAttr(OG_IMAGE_URL)}" />`);
    addedTw = true;
  }
  if (addedTw) stats.twitterBlocksAdded++;

  const fullDocNow = html.slice(0, headStartIdx) + head + body;
  const mtimeIso = fs.statSync(file).mtime.toISOString();
  if (!/application\/ld\+json/i.test(fullDocNow)) {
    const schemas = buildJsonLd(urlPath, title, h1, description, mtimeIso);
    for (const schema of schemas) {
      const json = JSON.stringify(schema).replace(/</g, '\\u003c');
      additions.push(`  <script type="application/ld+json">${json}</script>`);
      if (schema['@type'] === 'FAQPage') stats.faqAdded++;
    }
    if (schemas.length > 0) stats.jsonLdAdded++;
  } else {
    let addedSchema = false;
    if (
      isToolPage &&
      !/"@type"\s*:\s*"(?:SoftwareApplication|WebApplication)"/i.test(fullDocNow)
    ) {
      const shortName = (h1 || title.replace(/\s*[—|–-]\s*exile-mcp\s*$/i, '')).trim();
      const appSchema = buildToolAppSchema(shortName, canonicalUrl, description);
      const json = JSON.stringify(appSchema).replace(/</g, '\\u003c');
      additions.push(`  <script type="application/ld+json">${json}</script>`);
      addedSchema = true;
    }
    if (!/"@type"\s*:\s*"BreadcrumbList"/i.test(fullDocNow) && segments.length >= 1) {
      const shortName = (h1 || title.replace(/\s*[—|–-]\s*exile-mcp\s*$/i, '')).trim();
      const breadcrumb = buildBreadcrumbList(urlPath, shortName);
      if (breadcrumb) {
        const json = JSON.stringify(breadcrumb).replace(/</g, '\\u003c');
        additions.push(`  <script type="application/ld+json">${json}</script>`);
        addedSchema = true;
      }
    }
    if (
      FAQ_SCHEMAS_BY_PATH[urlPath] &&
      !/"@type"\s*:\s*"FAQPage"/i.test(fullDocNow)
    ) {
      const json = JSON.stringify(FAQ_SCHEMAS_BY_PATH[urlPath]).replace(/</g, '\\u003c');
      additions.push(`  <script type="application/ld+json">${json}</script>`);
      stats.faqAdded++;
      addedSchema = true;
    }
    if (
      segments.length >= 2 &&
      !isSectionIndex(segments) &&
      !/"@type"\s*:\s*"(?:TechArticle|Article|BlogPosting)"/i.test(fullDocNow)
    ) {
      const shortName = (h1 || title.replace(/\s*[—|–-]\s*exile-mcp\s*$/i, '')).trim();
      const techArticle = {
        '@context': 'https://schema.org',
        '@type': 'TechArticle',
        headline: shortName,
        description,
        url: canonicalUrl,
        mainEntityOfPage: canonicalUrl,
        dateModified: mtimeIso.slice(0, 10),
        image: OG_IMAGE_URL,
        inLanguage: 'en',
        license: 'https://opensource.org/licenses/MIT',
        codeRepository: REPO_URL,
        author: {
          '@type': 'Organization',
          name: 'exile-mcp',
          url: SITE_URL,
        },
        publisher: {
          '@type': 'Organization',
          name: 'exile-mcp',
          url: SITE_URL,
        },
        about: {
          '@type': 'VideoGame',
          name: 'Path of Exile 2',
        },
      };
      const json = JSON.stringify(techArticle).replace(/</g, '\\u003c');
      additions.push(`  <script type="application/ld+json">${json}</script>`);
      addedSchema = true;
    }
    if (addedSchema) stats.jsonLdAdded++;
  }

  // Inject cookieless Umami analytics (stats.pridewebdev.com) idempotently on every page
  if (!/stats\.pridewebdev\.com\/script\.js/i.test(head)) {
    additions.push(
      '  <script defer src="https://stats.pridewebdev.com/script.js" data-website-id="11767e47-1c83-4fdf-bbe4-bae690a21f33" data-domains="exilemcp.com,www.exilemcp.com" data-do-not-track="true" data-exclude-search="true" data-exclude-hash="true" data-performance="true"></script>'
    );
  }
  if (!/stats\.pridewebdev\.com\/recorder\.js/i.test(head)) {
    additions.push(
      '  <script defer src="https://stats.pridewebdev.com/recorder.js" data-website-id="11767e47-1c83-4fdf-bbe4-bae690a21f33" data-domains="exilemcp.com,www.exilemcp.com" data-sample-rate="0.15" data-mask-level="moderate" data-max-duration="300000"></script>'
    );
  }

  // Normalize legacy /blog/<slug>.html internal links to extensionless 200 OK URLs
  const normBody = body.replace(
    /(\bhref\s*=\s*["'])(?:https:\/\/exilemcp\.com)?(\/blog\/[a-z0-9_-]+)\.html([#?][^"']*)?(["'])/gi,
    (_, pre, base, suffix = '', post) => {
      stats.blogLinksNormalized++;
      changed = true;
      return `${pre}${base}${suffix}${post}`;
    }
  );
  body = normBody;

  // Inject above-the-fold Companion Tool Bar immediately after first </h1> (idempotent)
  const companion = injectCompanionBar(body, urlPath);
  if (companion.injected) {
    body = companion.html;
    if (!/data-exile-companion-style/i.test(head)) {
      additions.push(COMPANION_BAR_STYLE);
    }
    stats.companionBarsInjected++;
    changed = true;
  }

  // Inject bidirectional contextual cross-links in body (idempotent)
  const cross = injectCrosslinks(body, urlPath);
  if (cross.injected) {
    body = cross.html;
    stats.crosslinksInjected++;
    changed = true;
  }

  if (additions.length === 0 && !changed) continue;

  const updated = `${html.slice(0, headStartIdx)}${head}${additions.length ? `${additions.join('\n')}\n` : ''}${body}`;
  fs.writeFileSync(file, updated, 'utf8');
  stats.modified++;
}

console.log(
  `[enhance-static-seo] scanned=${stats.scanned} skipped=${stats.skipped} modified=${stats.modified} ` +
    `titleOpt=${stats.titlesOptimized} descOpt=${stats.descriptionsOptimized} blogLinks=${stats.blogLinksNormalized} ` +
    `canonical+=${stats.canonicalsAdded} description+=${stats.descriptionsAdded} ` +
    `og+=${stats.ogBlocksAdded} twitter+=${stats.twitterBlocksAdded} twitterUp=${stats.twitterUpgraded} ` +
    `jsonLd+=${stats.jsonLdAdded} jsonLdUp=${stats.jsonLdUpgraded} faq+=${stats.faqAdded} rss+=${stats.rssAdded} crosslinks+=${stats.crosslinksInjected} companion+=${stats.companionBarsInjected}`
);
