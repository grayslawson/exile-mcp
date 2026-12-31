export interface GuideChecklistItem {
  label: string;
  detail: string;
}

export interface GuideChecklist {
  title: string;
  url?: string;
  urlLabel?: string;
  items: GuideChecklistItem[];
}

export interface FarmingGuide {
  slug: string;
  title: string;
  subtitle: string;
  mechanic: 'Breach' | 'Expedition' | 'Tablets' | 'Abyss' | 'Ritual' | 'Delirium' | 'Sekhemas' | 'Ultimatum' | 'Vaal Temple' | 'Boss Rush' | 'Conquerors' | 'Strongboxes';
  accent: 'crimson' | 'teal' | 'gold' | 'amethyst' | 'jade';
  patch: string;
  format: 'Interactive Field Manual';
  heroImage?: string;
  updated: string;
  highlights: string[];
  tags: string[];
  checklist?: GuideChecklist;
}

export const FARMING_GUIDES: FarmingGuide[] = [
  {
    slug: 'juiced-breach',
    title: 'Most Lucrative Breach Farming Guide',
    subtitle: 'Wombgift passive tree choices, Breachstone scaling, live ex/div ROI calculator, and verified stash regexes.',
    mechanic: 'Breach',
    accent: 'crimson',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    heroImage: 'farming/juiced-breach/assets/hero-breach.jpg',
    updated: '2026-12-26',
    highlights: ['Interactive Wombgift Tabs', 'Live ROI Calculator', '4 Annotated Tree PNGs'],
    tags: ['breach', 'wombgift', 'juiced', 'atlas', 'regex'],
  },
  {
    slug: 'juiced-expedition',
    title: 'Juiced Expedition Farming Guide',
    subtitle: 'Verisium remnants, Olroth boss routing, logbook juicing, live ex/div calculator, and optimal detonation order.',
    mechanic: 'Expedition',
    accent: 'teal',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    heroImage: 'farming/juiced-expedition/assets/hero-expedition.jpg',
    updated: '2026-12-26',
    highlights: ['Remnant Priority Matrix', 'Live ROI Calculator', 'Trade Links & Regex'],
    tags: ['expedition', 'logbooks', 'verisium', 'juiced'],
  },
  {
    slug: 'expedition-tablet-farming',
    title: 'Expedition Tablet Farming & Crafting Guide',
    subtitle: '3× Irradiated Tablet printer (avoiding same-league drop penalty), Waystone Drop Chance scaling, Mountain Mastery + Cultivate the Sea (+50–60% qty), Jado Partial Translations, 4-step crafting loop, mod evaluator, ROI calculator, and 0-FP regexes.',
    mechanic: 'Expedition',
    accent: 'jade',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-30',
    highlights: ['Live Mod Evaluator', 'Tablet Printer ROI Calc', '4-Step Craft & 0-FP Regexes'],
    tags: ['expedition', 'tablets', 'irradiated', 'mountain-mastery', 'cultivate-the-sea', 'jado', 'crafting', 'bawloch'],
  },
  {
    slug: 'nuke-zone-expedition',
    title: 'Nuke Zone Expedition Field Manual (100% More Effectiveness)',
    subtitle: 'Fubgun 1.0.1 #1 pick: permanent 100% more Effectiveness multiplier, Cleansed Nexus synergy, 3-tablet Expedition setup, Jado Partial Translations vs Doryani, and ×2 ROI calculator.',
    mechanic: 'Expedition',
    accent: 'gold',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-30',
    highlights: ['×2 Effectiveness & ROI Calc', 'Castle Fast-Travel Checklist', 'Verified 0-FP Regexes'],
    tags: ['expedition', 'nuke-zone', 'cleansed', 'jado', 'doryani', 'fubgun', 'verisium'],
  },
  {
    slug: 'nuke-zone-abyss',
    title: 'Nuke Zone Abyss Field Manual (Doryani 8-Mod & Ulaman)',
    subtitle: 'Fubgun 1.0.1 Strat #2: Doryani 8-mod Corrupted scaling, Ulaman + Agitation + max-socket T5 Abyssal rares, Transcendental Incitement trap callout, and tablet roll evaluator.',
    mechanic: 'Abyss',
    accent: 'jade',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-30',
    highlights: ['Doryani × Agitation Calc', 'Tablet Roll Evaluator', 'Verified 0-FP Regexes'],
    tags: ['abyss', 'nuke-zone', 'cleansed', 'doryani', 'ulaman', 'fubgun', 'agitation'],
  },
  {
    slug: 'sanguar-hunting-grounds',
    title: 'Sanguar Hunting Grounds, Bat Idol & Essences',
    subtitle: 'Patch 1.0.1 Bloodbound Feeder & Sanguar\'s Touch mechanics, Bat Idol drops (Boots & Sceptre), Anoint in Blood Strongbox setups, On the Wind keystone, and Sanguar Essences.',
    mechanic: 'Strongboxes',
    accent: 'crimson',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-30',
    highlights: ['Bat Idol ROI/Risk Calc', '1.0.1 Sanguar Essences', 'Verified 0-FP Regexes'],
    tags: ['sanguar', 'hunting-grounds', 'bat-idol', 'bloodbound-feeder', 'anoint-in-blood', 'crimson-wildwood', 'essences'],
  },
  {
    slug: 'corrupted-nexus-cleansed',
    title: 'Corrupted Nexus, Cleansed Atlas & Fracturing Orbs',
    subtitle: '4-mod Rare Waystone entry gate, Source of Corruption double bosses, Doryani T6/T11/T14 progression, Cleansed Fracturing Orb farming, and Essence Vaal Orb corruptions.',
    mechanic: 'Conquerors',
    accent: 'amethyst',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-30',
    highlights: ['Cluster EV Calculator', 'Doryani T6/T11/T14 Gate', 'Verified 0-FP Regexes'],
    tags: ['corrupted-nexus', 'cleansed', 'fracturing-orb', 'doryani', 'essences', 'ilvl-82'],
  },
  {
    slug: 'city-expedition',
    title: 'City Expedition Field Manual (Vaal & Ezomyte)',
    subtitle: 'UncoveringExile 1.0.1 breakdown: Grand Mirror Deli on Cities, Hilda 3+1 vs Doryani, Surpassing remnant tablets, Gaining Traction ordering, and Farrow Liquid Verisium rerolls.',
    mechanic: 'Expedition',
    accent: 'gold',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-29',
    highlights: ['Waystone/Tablet Balance Calc', 'Remnant Order Planner', 'Verified 0-FP Regexes'],
    tags: ['expedition', 'city-expedition', 'vaal-city', 'ezomyte-city', 'grand-mirror', 'hilda', 'doryani', 'uncoveringexile'],
  },
  {
    slug: 'juiced-tablets',
    title: 'Juiced Precursor Tablet Farming Guide',
    subtitle: 'Triple Irradiated Tablet stacking, Mountain & Sea Shrine layouts, and live waystone quantity ROI.',
    mechanic: 'Tablets',
    accent: 'gold',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    heroImage: 'farming/juiced-tablets/assets/hero-tablets.jpg',
    updated: '2026-12-26',
    highlights: ['Tablet Roll Weights', 'Live ROI Calculator', '0-FP Stash Regex'],
    tags: ['tablets', 'irradiated', 'waystones', 'juiced'],
  },
  {
    slug: 'conquerors-castle-hopping',
    title: 'Conquerors: Castle Hopping & Sevira',
    subtitle: 'Flagship 1.0 league mechanic — Rathmire/Lazarin/Morukoa Warlord reset tracker, ~100% IIR breakpoint, and Sevira routing.',
    mechanic: 'Conquerors',
    accent: 'gold',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-30',
    highlights: ['Castle Reset Tracker', 'IIR Sweep Calculator', 'Pale Sovereign EV'],
    tags: ['conquerors', 'sevira', 'castle-hopping', 'warlords'],
  },
  {
    slug: 'sekhemas-farming',
    title: 'Trial of the Sekhemas (Zarokh & Temporalis)',
    subtitle: '4-floor Djinn Barya relic farming, 100%+ Relic Quantity breakpoints, Desperate Alliance & Last Flame no-hit EV.',
    mechanic: 'Sekhemas',
    accent: 'teal',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-26',
    highlights: ['Relic Qty & Risk-EV Calc', 'Boon/Affliction Matrix', 'Temporalis Guide'],
    tags: ['sekhemas', 'zarokh', 'temporalis', 'relics'],
  },
  {
    slug: 'trial-of-chaos',
    title: 'Trial of Chaos (10-Room Ultimatum & Soul Cores)',
    subtitle: '30 live Soul Cores, Fate Fragment set EV, The Adorned Diamond jackpots, and color-coded Tribulation danger matrix.',
    mechanic: 'Ultimatum',
    accent: 'crimson',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-26',
    highlights: ['Tribulation Danger Matrix', 'Fate Set & Soul Core EV', 'Trialmaster Loot'],
    tags: ['ultimatum', 'trial-of-chaos', 'soul-cores', 'trialmaster'],
  },
  {
    slug: 'vaal-temple-atziri',
    title: 'Vaal Temple / Atziri Boss Rush ("Straight Sausage")',
    subtitle: 'Interactive 7×5 Vaal Temple grid pathing planner, Xipocado lv 75+ & Atziri spine cycling, and Crystallised Corruption EV.',
    mechanic: 'Vaal Temple',
    accent: 'amethyst',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-26',
    highlights: ['7×5 Grid Pathing Planner', 'Per-Cycle EV Calc', 'Atziri Lineage Drops'],
    tags: ['vaal-temple', 'atziri', 'incursion', 'architect'],
  },
  {
    slug: 'citadel-halls-rush',
    title: 'Citadel, Halls & Anomaly Map Rush',
    subtitle: 'Sub-2-min Crisis Fragment & Origin Core rushing, Sell-vs-Run Arbiter EV, and Waystone-native drop scaling regexes.',
    mechanic: 'Boss Rush',
    accent: 'teal',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-26',
    highlights: ['Sell vs Run Arbiter EV', '6 Fail-on-Death Checklist', 'Waystone-Native Regex'],
    tags: ['citadel', 'arbiter', 'origin-core', 'anomaly'],
  },
  {
    slug: 'empowered-kulemak',
    title: 'Empowered Vessel of Kulemak (Lv 82 Gauntlet)',
    subtitle: '3-cycle Lich Power Steal matrix, Ancient Bone floor EV calculator, Grip of Kulemak & Undying Hate farming.',
    mechanic: 'Abyss',
    accent: 'jade',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-26',
    highlights: ['3-Cycle Lich Matrix', 'Ancient Bone Floor EV', 'Grip of Kulemak', 'Undying Hate Checklist'],
    tags: ['kulemak', 'well-of-souls', 'abyss', 'bossing', 'undying-hate'],
    checklist: {
      title: 'Undying Hate Post-Solver Checklist',
      url: 'https://app.solvedexile.com',
      urlLabel: 'Browse seeds at app.solvedexile.com',
      items: [
        {
          label: 'Leader Line',
          detail: 'Match the Abyssal tribute leader (Amanamu, Kulemak, Kurgal, Tecrod, or Ulaman — Trade2 explicit.stat_3418580811|24..28) before checking seeds.',
        },
        {
          label: 'Tribute Count',
          detail: 'Verify the exact printed soul/Tribute count for your target passive socket — dead seeds price at floor while BIS seeds carry steep dispersion.',
        },
        {
          label: 'Desecration Instability Warning',
          detail: 'Undying Hate carries intrinsic instability: desecrating it can brick or destroy the jewel, and existing desecrated mods add heavy variance.',
        },
        {
          label: 'Trade2 Seed-Chunking Tip',
          detail: 'Respect Trade2\'s per-query stat-filter cap by chunking solved seed lists into any_stats batches with min_any_match: 1 (or K for K-of-N matching).',
        },
      ],
    },
  },
  {
    slug: 'buried-strongboxes',
    title: 'Buried Strongboxes + Azmeri Spirits + Cryptic Keys',
    subtitle: '"Should I Use a Cryptic Key?" EV matrix, Azmeri spirit possession stacking, and Corrupted Essence monolith cheat sheet.',
    mechanic: 'Strongboxes',
    accent: 'gold',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-30',
    highlights: ['Cryptic Key EV Matrix', 'Tablet Suffix Regex', 'Corrupted Essences'],
    tags: ['strongboxes', 'azmeri', 'cryptic-key', 'essences'],
  },
  {
    slug: 'abyss-farming',
    title: 'Abyss Farming Field Manual',
    subtitle: 'Abyssal Depths routing, Omen of Light & Abyssal Echoes profit/hr calculator, and interactive 32-mod regex builder.',
    mechanic: 'Abyss',
    accent: 'jade',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-26',
    highlights: ['Profit/hr Calculator', '32-Mod Regex Builder', 'Amanamu Black Fog Rule'],
    tags: ['abyss', 'omens', 'depths'],
  },
  {
    slug: 'ritual-farming',
    title: 'Ritual Farming Field Manual',
    subtitle: 'Tribute snowball & deferral calculator, 31/31 live 1.0 Omens reference, and King in the Mists Run-vs-Sell EV.',
    mechanic: 'Ritual',
    accent: 'amethyst',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-26',
    highlights: ['Tribute & Deferral Calc', '31 Live 1.0 Omens', 'Boss Run-vs-Sell EV'],
    tags: ['ritual', 'king-in-the-mists', 'omens'],
  },
  {
    slug: 'delirium-farming',
    title: 'Delirium Farming Field Manual',
    subtitle: 'Grand Mirror & Atlas fog cluster scaling, all 26/26 live Liquid Emotions, and interactive map cost-vs-return math.',
    mechanic: 'Delirium',
    accent: 'amethyst',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-26',
    highlights: ['26 Live Liquid Emotions', 'Cost-vs-Return Calc', 'Simulacrum & Tangmazu'],
    tags: ['delirium', 'liquid-emotions', 'simulacrum'],
  },
  {
    slug: 'splinter-farming',
    title: 'Simulacrum Splinter Farming Manual',
    subtitle: 'Simulacrum unlock prerequisite checklist, Run-vs-Sell EV calculator, and pack-size layout scaling matrix.',
    mechanic: 'Delirium',
    accent: 'teal',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-26',
    highlights: ['4-Step Unlock Gate', 'Run-vs-Sell EV Calc', '0-FP Waystone Regex'],
    tags: ['delirium', 'splinters', 'simulacrum'],
  },
  {
    slug: 'tablet-farming',
    title: 'Precursor Tablet Sustain & Rolling Manual',
    subtitle: 'Tablet rolling probability & sustain ratio simulator, 6-type mod priority tabs, and 10 verified stash/waystone regexes.',
    mechanic: 'Tablets',
    accent: 'gold',
    patch: '1.0.1',
    format: 'Interactive Field Manual',
    updated: '2026-12-26',
    highlights: ['Sustain EV Simulator', '6-Type Mod Matrix', '10 Verified Regexes'],
    tags: ['tablets', 'precursor', 'sustain'],
  },
];

export interface CraftingGuide {
  slug: string;
  title: string;
  subtitle: string;
  category: 'Weapon Craft' | 'Jewellery Craft' | 'Armour Craft' | 'Jewel Craft' | 'Market Playbook' | 'Endgame Craft';
  accent: 'gold' | 'crimson' | 'teal' | 'amethyst' | 'jade';
  patch: string;
  updated: string;
  highlights: string[];
}

export const CRAFTING_GUIDES: CraftingGuide[] = [
  {
    slug: '2h-sword-profit-craft',
    title: '2H Sword Profit Craft — Field Manual',
    subtitle: 'Exact ilvl sweetspots, Well of Souls & Bloodvial of Komaki sequencing, interactive hit-odds calculator, and mid-craft decision tree.',
    category: 'Weapon Craft',
    accent: 'gold',
    patch: '1.0.1',
    updated: '2026-12-26',
    highlights: ['Interactive EV Calculator', 'Mid-Craft Decision Tree', 'ilvl Dilution Table'],
  },
  {
    slug: 'jewellery-profit-craft',
    title: 'Breach Rings & +3/Spirit Amulets Craft Manual',
    subtitle: '48 live catalog levers, exact mod-pool weights (including T1 Spirit i54 Whittling trap), and 3P/3S Omen & Desecration simulator.',
    category: 'Jewellery Craft',
    accent: 'crimson',
    patch: '1.0.1',
    updated: '2026-12-26',
    highlights: ['3P/3S Omen Simulator', 'Breach Ring & Amulet EV', 'T1 Spirit Trap Guide'],
  },
  {
    slug: 'profit-crafting-scan',
    title: 'Live 1.0 Profit Crafting Market Playbook',
    subtitle: 'Filterable 12-slot profit opportunity matrix, bankroll risk-of-ruin calculator, and all 22 removed legacy traps blocked.',
    category: 'Market Playbook',
    accent: 'teal',
    patch: '1.0.1',
    updated: '2026-12-26',
    highlights: ['12-Slot Opportunity Matrix', 'Bankroll Risk Calc', '22 Legacy Traps Blocked'],
  },
  {
    slug: 'caster-wands-staves',
    title: '+4/+5 Caster Wands & Staves Craft Manual',
    subtitle: 'Spell Gem Levels as Prefixes, Perfect Essence of Sorcery, Transcendent Alloy, and 1-in-4 Fracturing Orb risk simulator.',
    category: 'Weapon Craft',
    accent: 'amethyst',
    patch: '1.0.1',
    updated: '2026-12-26',
    highlights: ['1-in-4 Fracture Simulator', 'Transcendent Alloy', 'Omen of Light Recovery'],
  },
  {
    slug: 'bows-crossbows-quivers',
    title: 'Endgame Bows, Crossbows & +1 Quivers',
    subtitle: 'Perfect Essence of Battle (+2/+3), Celestial Alloy Crit Chance, Essence of Hysteria Quivers (+1 cap), and Omen of the Liege unveils.',
    category: 'Weapon Craft',
    accent: 'gold',
    patch: '1.0.1',
    updated: '2026-12-26',
    highlights: ['Bow/Xbow EV Calculator', 'Quiver +1 Cap Rules', 'Sovereign Iron Forgemark'],
  },
  {
    slug: 'boots-body-armour',
    title: '35% MS 2-Socket Boots & ES/EV Body Armour',
    subtitle: '3-way EV comparator: Deterministic Omen Route vs. Essence of Horror (+60% Socketed Augment) vs. Omen of Putrefaction 18-choice.',
    category: 'Armour Craft',
    accent: 'teal',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['3-Way EV Comparator', 'Essence of Horror +60%', 'Putrefaction Pre-Flight'],
  },
  {
    slug: 'minion-sceptres-helms',
    title: 'Minion Sceptres, +2 Helmets & High-ES Foci',
    subtitle: 'Greater/Perfect Essence of Command + Dextral Crystallisation, ilvl 65 vs 82+ Helmet sweetspots, and Focus +1/+2 caps.',
    category: 'Weapon Craft',
    accent: 'jade',
    patch: '1.0.1',
    updated: '2026-12-26',
    highlights: ['Minion Spirit Planner', 'Essence of Command', 'Whittling Keeper Guard'],
  },
  {
    slug: 'timelost-jewels',
    title: '5-Mod & Very-Large-Radius Time-Lost Jewels',
    subtitle: 'Ancient Potent Liquid Contempt (50/50 +1 Suffix) state-machine simulator, Preserved Cranium, Ancient Liquid Melancholy & Raw Bloodstone.',
    category: 'Jewel Craft',
    accent: 'amethyst',
    patch: '1.0.1',
    updated: '2026-12-26',
    highlights: ['50/50 Contempt Simulator', 'Liquid Melancholy Radius', 'Raw Bloodstone'],
  },
  {
    slug: 'block-shields-targes',
    title: '50% Unified-Block Shields, Targes & Bucklers',
    subtitle: 'Essence of Hysteria (20–24% Block prefix) + interactive 50% Unified-Block Cap calculator debunking PoE 1 75% myths.',
    category: 'Armour Craft',
    accent: 'jade',
    patch: '1.0.1',
    updated: '2026-12-26',
    highlights: ['50% Block Cap Calc', 'Essence of Hysteria', 'Exact Mod-Pool Table'],
  },
  {
    slug: 'proj-crit-gloves',
    title: '+2 Skill / Crit-Chance Gloves (1.0 Rework)',
    subtitle: '1.0 Glove Crit Chance rework, 2-Socket Essence of Horror optimizer, 1-in-4 Fracturing Orb gate, and Whittling ilvl-danger visualizer.',
    category: 'Armour Craft',
    accent: 'crimson',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['Essence of Horror Opt', 'Whittling Trap Visualizer', '1.0 Crit Rework'],
  },
  {
    slug: 'runeforged-crafting-runes',
    title: 'Runeforged Influence & Crafting Runes (All 15 Runes)',
    subtitle: 'All 15 live-catalog PoE 2 1.0.1 crafting runes: 6 Runeforged influence pools, 4 Aldur 3x/4x element transforms, Serle’s Triumph, Astrid’s Creativity, Cadigan’s Epiphany, Masterwork Rune & Aldur’s Legacy.',
    category: 'Endgame Craft',
    accent: 'amethyst',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['Slot & Odds Advisor', '6 Influence Mod Pools', 'Aldur 3x/4x Math'],
  },
  {
    slug: 'precursor-tablets',
    title: 'Precursor Tablet Crafting, Pricing & Regex Manual',
    subtitle: 'All 8 tablet types (2P/2S architecture), live 1.0.1 rolling & Chaos vs 3-to-1 playbooks, interactive synergy pricer, 0-FP stash regex library, and combo regex builder.',
    category: 'Endgame Craft',
    accent: 'gold',
    patch: '1.0.1',
    updated: '2026-12-28',
    highlights: ['Synergy Price Estimator', '8-Type 0-FP Regexes', 'Combo Regex Builder'],
  },
  {
    slug: 'tablet-rolling',
    title: 'Precursor Tablet Rolling & Stash Regex Playbook (All 8 Types)',
    subtitle: 'Mixed Normal/Magic/Rare quad-tab rolling loop (Stage 1A Keepers → Regal+Exalt, Stage 1B Duds → Alch, Stage 2 ≥1 div Jackpots, Stage 3 Safe Trash) with 55 live-priced, poe2.re-verified ≤50c 0-FP regexes.',
    category: 'Endgame Craft',
    accent: 'teal',
    patch: '1.0.1',
    updated: '2026-12-31',
    highlights: ['55 poe2.re-Verified Regexes', 'All 8 Tablet Types', 'Mixed-Tab ≤50c 0-FP'],
  },
];

export interface BuildGuide {
  slug: string;
  title: string;
  ascendancy: string;
  role: 'Bossing & Ritual' | 'Speed Mapper' | 'Pinnacle Bosser' | 'League Starter' | 'All-Rounder';
  accent: 'crimson' | 'teal' | 'amethyst' | 'gold' | 'jade';
  subtitle: string;
  patch: string;
  updated: string;
  highlights: string[];
}

export const BUILD_GUIDES: BuildGuide[] = [
  {
    slug: 'eviscerate-duelist',
    title: 'Eviscerate Duelist (Bleed / Retaliation & Crit Sandblast)',
    ascendancy: 'Master at Arms (Duelist)',
    role: 'Bossing & Ritual',
    accent: 'crimson',
    subtitle: 'Engage → Parried → Frenzy → Eviscerate loop plus Crit Sandblast + Manifold Master WS3 (Sand of the Dunes, 30 WS pts), 50% unified Block cap, 3-tier budget switcher, and 0-FP danger regex.',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['Crit Sandblast + WS3', 'Spirit 0/1 Knapsack', '0-FP Danger Regex'],
  },
  {
    slug: 'radiance-shaman',
    title: 'Radiance Shaman (Wisdom of the Maji)',
    ascendancy: 'Shaman (Druid)',
    role: 'Speed Mapper',
    accent: 'gold',
    subtitle: 'Shaman-only Bonded: runes & idols (#42253), Radiant Grief Light Radius ignite aura, Perfect Desert Runes, and 0-FP waystone regex.',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['Shaman Bonded: Runes', 'Light Radius Estimator', '0-FP Danger Regex'],
  },
  {
    slug: 'doom-toads-bloodmage',
    title: 'Doom Toads Blood Mage (Doedre\'s Undoing)',
    ascendancy: 'Blood Mage (Witch)',
    role: 'All-Rounder',
    accent: 'amethyst',
    subtitle: 'Elemental Weakness + Doedre\'s Undoing + Imminent Doom + Spell Cascade overwrite loop paired with Archmage & Blood Mage Life sustain.',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['One-Button Overwrite', 'Spirit Knapsack Calc', '0-FP Danger Regex'],
  },
  {
    slug: 'poisonburst-pathfinder',
    title: 'Poisonburst & Gas Arrow Pathfinder',
    ascendancy: 'Pathfinder (Ranger)',
    role: 'League Starter',
    accent: 'jade',
    subtitle: 'Patch 1.0.1 Toxic Residue + buffed Herald of Plague (3–5 spread), Overwhelming Toxicity, Quiver +1 cap, and Rigwald\'s Ferocity WS II.',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['1.0.1 Toxic Residue', 'Herald of Plague 3–5x', '0-FP Danger Regex'],
  },
  {
    slug: 'meta-mapper',
    title: 'Lightning Arrow Deadeye (S-Tier Speed Mapper)',
    ascendancy: 'Deadeye (Ranger)',
    role: 'Speed Mapper',
    accent: 'teal',
    subtitle: 'Projected Mirage + Herald of Thunder / Ice chain clear, Quiver +1 cap & Mirage Deadeye anti-trap notes, and Headhunter scaling.',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['3-Tier Budget Switcher', 'Spirit Knapsack Calc', '1.0 Support Legality'],
  },
  {
    slug: 'pinnacle-bosser',
    title: 'Minion Army Infernalist (Pinnacle Bosser)',
    ascendancy: 'Infernalist (Witch)',
    role: 'Pinnacle Bosser',
    accent: 'amethyst',
    subtitle: 'Vaal Guard Spectres + Infernal Hound + Pain Offering with greedy Spirit knapsack solver and 6-boss survival matrix.',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['Auto-Solve Spirit Solver', '6-Boss Survival Matrix', 'PoB2 Dewatering Audit'],
  },
  {
    slug: 'freezing-trap-infiltrator',
    title: 'Freezing Trap Infiltrator',
    ascendancy: 'Infiltrator (Shadow)',
    role: 'League Starter',
    accent: 'teal',
    subtitle: '0-unique SSF/starter Freezing + Concussive Trap + Herald of Ice shatters transitioning into Cluster Trap & Coward\'s Legacy.',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['0 Mandatory Uniques', 'Spirit Knapsack Calc', '0-FP Danger Regex'],
  },
  {
    slug: 'acolyte-of-decay-chayula',
    title: 'Acolyte of Decay Chayula',
    ascendancy: 'Acolyte of Chayula (Monk)',
    role: 'Pinnacle Bosser',
    accent: 'amethyst',
    subtitle: '#2 overall ladder ascendancy — Whirling Blades Decay stacking detonated by Dreamer\'s Wrath, plus Blackflame Wildfire Crit chase.',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['#2 Ladder Ascendancy', 'Blackflame Chase Swap', '0-FP Danger Regex'],
  },
  {
    slug: 'falling-thunder-martial-artist',
    title: 'Falling Thunder Martial Artist',
    ascendancy: 'Martial Artist (Monk)',
    role: 'All-Rounder',
    accent: 'gold',
    subtitle: 'Power Charge + Combo Point Quarterstaff slams with Tempest Bell boss burst, Deflection, and Martial Adept ES recovery.',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['Combo → Power Charges', '3-Tier Budget Switcher', '0-FP Danger Regex'],
  },
  {
    slug: 'arc-stormweaver',
    title: 'Arc Stormweaver (CI Archmage)',
    ascendancy: 'Stormweaver (Sorceress)',
    role: 'League Starter',
    accent: 'teal',
    subtitle: 'Arc + Orb of Storms Lightning Infusions (200% more damage) scaling smoothly into Chaos Inoculation (Chaos + Bleed immunity) & Archmage.',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['CI + Archmage Scaling', 'Spirit Knapsack Calc', '0-FP Danger Regex'],
  },
  {
    slug: 'permafrost-bolt-witchhunter',
    title: 'Permafrost Bolt Witchhunter',
    ascendancy: 'Witchhunter (Mercenary)',
    role: 'League Starter',
    accent: 'teal',
    subtitle: 'Crossbow freeze → Fragmentation Rounds shatter loop with 1.0 5,000 Sorcery Ward cap, Deflection, and Yoke of Suffering scaling.',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['5,000 Sorcery Ward Cap', 'Freeze/Shatter Loop', '0-FP Danger Regex'],
  },
  {
    slug: 'shield-wall-titan',
    title: 'Shield Wall Titan (HC / Tank)',
    ascendancy: 'Titan (Warrior)',
    role: 'Pinnacle Bosser',
    accent: 'gold',
    subtitle: '~9.6% HC ladder share — Ahn\'s Citadel & Kaom\'s Madness branching fissures detonated with warcries, Armour-to-Ele & 50% Block cap.',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['9.6% HC Ladder Pick', 'Lineage 1-Copy Caps', '0-FP Danger Regex'],
  },
  {
    slug: 'lightning-spear-amazon',
    title: 'Lightning Spear Amazon',
    ascendancy: 'Amazon (Huntress)',
    role: 'Speed Mapper',
    accent: 'crimson',
    subtitle: 'Forked Lightning Spear clear + Storm Lance / Explosive Spear burst, scaling Crit directly from Spear Accuracy via Penetrate.',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['Accuracy → Crit Scaling', '50% Buckler Block Cap', '0-FP Danger Regex'],
  },
  {
    slug: 'plant-oracle-druid',
    title: 'Plant Oracle Druid',
    ascendancy: 'Oracle (Druid)',
    role: 'League Starter',
    accent: 'jade',
    subtitle: 'Entangle, Thrashing Vines & Unearth control-garden mapper completing all 10 PoE 2 classes with smooth SSF league-start scaling.',
    patch: '1.0.1',
    updated: '2026-12-30',
    highlights: ['All 10 Classes Covered', 'Forced Outcome Math', '0-FP Danger Regex'],
  },
];

export interface VideoDemo {
  id: string;
  title: string;
  kicker: string;
  tool: string;
  file: string;
  summary: string;
}

export const VIDEO_DEMOS: VideoDemo[] = [
  {
    id: 'midcraft-save',
    title: 'Mid-Craft Keeper Save',
    kicker: 'Bellman SSP MDP',
    tool: 'poe2_craft_coach',
    file: 'media/demo-midcraft-save.mp4',
    summary: 'Paste any Ctrl+C mid-craft item and get exact hit odds, expected divine cost, and bailout thresholds before you brick a 20 div base.',
  },
  {
    id: 'price-this-item',
    title: 'Zero-Fake-Prices Trade2 Comp Check',
    kicker: 'Live Trade2 Receipts',
    tool: 'poe2_price_item',
    file: 'media/demo-price-this-item.mp4',
    summary: 'Real live Trade2 comps with clickable search URLs, staleness timestamps, and honest fallback labeling when comps are empty.',
  },
  {
    id: 'waystone-regex',
    title: '0-False-Positive Waystone Regex',
    kicker: 'Deterministic Compiler',
    tool: 'poe2_module(regex)',
    file: 'media/demo-waystone-regex.mp4',
    summary: 'Compile stash & waystone regexes verified against the full PoE 2 1.0 mod table so lethal mods never slip past your filter.',
  },
  {
    id: 'lucrative-farming',
    title: 'Live Farming Strategy EV Ranking',
    kicker: 'Atlas 1.0 Economy',
    tool: 'poe2_module(farming)',
    file: 'media/demo-lucrative-farming.mp4',
    summary: 'Compare Breach, Expedition, Abyss, Ritual, and Precursor Tablet strategies backed by live poe2scout & currency exchange prices.',
  },
  {
    id: 'breach-ring-flux',
    title: 'Breach Ring & Flux Crafting Plan',
    kicker: '1.0 Live Catalog',
    tool: 'poe2_craft_plan',
    file: 'media/demo-breach-ring-flux.mp4',
    summary: 'Full step-by-step craft roadmap verified strictly against the live 1.0.1 currency, omen, essence, and flux allowlist.',
  },
  {
    id: 'upgrade-under-100div',
    title: 'PoB2 Upgrade Under 100 div',
    kicker: 'LuaJIT PoB2 Math',
    tool: 'poe2_pob_audit',
    file: 'media/demo-upgrade-under-100div.mp4',
    summary: 'Audit Pinnacle Boss DPS inflation, solve Spirit 0/1 knapsack breakpoints, and rank real DPS-per-divine upgrades via headless PoB2.',
  },
  {
    id: 'live-overlay',
    title: 'Passive Overlay & GeForce NOW Mode',
    kicker: 'ToS-Safe Read-Only',
    tool: 'exile-mcp overlay',
    file: 'media/demo-live-overlay.mp4',
    summary: 'Zero memory reading, zero DLL injection. Runs locally or inside Steam Overlay for GeForce NOW cloud gaming.',
  },
];

export interface BlogGuide {
  slug: string;
  title: string;
  subtitle: string;
  pill: string;
  accent: 'gold' | 'crimson' | 'teal' | 'amethyst' | 'jade';
  tag: string;
  updated: string;
  cta: string;
}

export const BLOG_GUIDES: BlogGuide[] = [
  {
    slug: 'forgemarks-bloodvials-1-0-1-cheat-sheet',
    title: 'PoE 2 1.0.1 Forgemarks & Bloodvials Cheat Sheet',
    subtitle: 'All 13 Forgemarks (with 1.0.0c Sanguar renames), 4 suffix-only Bloodvials, Varric\'s Reforging Bench stacking rules, Fractured blocking behavior, Runeforging warnings, and interactive slot picker.',
    pill: '1.0.1 Cheat Sheet',
    accent: 'gold',
    tag: 'Crafting',
    updated: '2026-12-28',
    cta: 'Open cheat sheet →',
  },
  {
    slug: 'conquerors-of-wraeclast-1-0-1-guide',
    title: 'PoE 2 1.0.1 Conquerors of Wraeclast Guide',
    subtitle: 'Last Bastion to Sevira progression, Gold vs Supplies split, enemy de-scaling & the immortal army myth, interactive power calculator, faction troop table, Castle Hopping, and all 13 Forgemarks + 4 Bloodvials.',
    pill: '1.0.1 Guide',
    accent: 'jade',
    tag: 'Conquerors',
    updated: '2026-12-28',
    cta: 'Read guide →',
  },
  {
    slug: 'deterministic-poe2-mcp',
    title: 'Building a Deterministic PoE 2 MCP Server',
    subtitle: 'Why LLMs hallucinate removed PoE 1 crafting benches and fake prices—and how Bellman SSP MDP, live allowlists, and verified 1.0.1 benchmarks (113/113 Universal, 65/65 Player, 20/20 H2H) eliminate them.',
    pill: 'Deep Dive',
    accent: 'teal',
    tag: 'Engineering',
    updated: '2026-12-24',
    cta: 'Read article →',
  },
];

export const DOC_META: Record<string, { title: string; section: string; order: number; summary: string }> = {
  players: {
    title: 'Player Quickstart',
    section: 'Getting Started',
    order: 1,
    summary: 'What exile-mcp does for PoE 2 players and how to ask your first crafting, pricing, and farming questions.',
  },
  'mcp-clients': {
    title: 'MCP Client Setup',
    section: 'Getting Started',
    order: 2,
    summary: 'One-command setup for Claude Code, Claude Desktop, Cursor, Codex, T3 Code, Cline, Windsurf, Zed, and more.',
  },
  'desktop-installer': {
    title: 'Desktop Installer',
    section: 'Getting Started',
    order: 3,
    summary: 'Standalone desktop bundles and zero-Node launcher setup for Windows, macOS, and Linux.',
  },
  'crafting-and-pricing': {
    title: 'Crafting & Pricing Engine',
    section: 'Core Systems',
    order: 4,
    summary: 'How the Bellman SSP MDP crafting planner, live 1.0 catalog allowlist, and Trade2 comp pricer work.',
  },
  'pob2-setup': {
    title: 'PoB2 LuaJIT Setup',
    section: 'Core Systems',
    order: 5,
    summary: 'One-command local auto-setup (exile-mcp setup-pob) for real Pinnacle Boss DPS/EHP audits and upgrade roadmaps.',
  },
  'overlay-and-gfn': {
    title: 'Overlay & GeForce NOW',
    section: 'Core Systems',
    order: 6,
    summary: 'Passive ToS-safe overlay, Client.txt log tailing, and Steam Overlay mode for GeForce NOW.',
  },
  reference: {
    title: '68-Tool MCP Reference',
    section: 'Reference',
    order: 7,
    summary: 'Complete surface map of the 10 core MCP tools and progressive-disclosure modules.',
  },
  acknowledgements: {
    title: 'Acknowledgements & Credits',
    section: 'Reference',
    order: 8,
    summary: 'Open-source PoE 2 community projects, game-data sources, and lightweight JS libraries powering exile-mcp.',
  },
};
