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
  'check',
  'craft',
  'filter',
  'regex',
  'spectres',
  'spirit',
  'war',
]);

const SECTION_LABELS = {
  anoint: 'Tools',
  armour: 'Tools',
  bench: 'Tools',
  check: 'Tools',
  craft: 'Tools',
  filter: 'Tools',
  regex: 'Tools',
  spectres: 'Tools',
  spirit: 'Tools',
  war: 'Tools',
  farming: 'Farming Manuals',
  crafting: 'Crafting Manuals',
  builds: 'Build Manuals',
  docs: 'Docs & Wiki',
  blog: 'Blog',
};

const EXPLICIT_DESCRIPTIONS = {
  '/crafting/profit-crafting-scan/':
    'Live-catalog audited Path of Exile 2 (1.0.1) profit crafting playbook covering currencies, omens, essences, alloys, forgemarks, and EV scans.',
  '/farming/delirium-farming/':
    'Complete Path of Exile 2 (1.0.1) Delirium and Liquid Emotion farming guide: Atlas fog clusters, Simulacrum Splinters, Grand Mirrors, and EV tables.',
  '/farming/juiced-breach/':
    'High-yield Path of Exile 2 (1.0.1) Breach farming guide featuring Faridun City rare stacking, Lavish Wombgifts, Atlas setups, and tablet rolls.',
  '/farming/juiced-expedition/':
    'Path of Exile 2 (1.0.1) Grand Expedition farming manual: Verisium Remnants, Expedition Precursor Tablets, Uncharted Waters Rumours, and Flux jackpots.',
  '/farming/expedition-tablet-farming/':
    'Path of Exile 2 (1.0.1) Expedition Tablet Farming & Crafting Guide: 3x Irradiated Tablet setup, Waystone Drop Chance scaling, Mountain Mastery + Cultivate the Sea, Jado Partial Translations, 4-step craft/flip loop, mod evaluator, ROI calculator, and verified 0-FP stash regexes.',
  '/farming/city-expedition/':
    'Path of Exile 2 (1.0.1) City Expedition field manual based on UncoveringExile: Vaal and Ezomyte Cities, Grand Mirror Delirium fog, Hilda 3+1 vs Doryani, Surpassing remnant tablets, and Gaining Traction ordering.',
  '/farming/nuke-zone-expedition/':
    'Path of Exile 2 (1.0.1) Nuke Zone Expedition field manual adapted from Fubgun: 100% more Effectiveness multiplier, Cleansed Nexus synergy, 3-tablet Expedition setup, Jado Partial Translations vs Doryani, and ×2 ROI calculator.',
  '/farming/nuke-zone-abyss/':
    'Path of Exile 2 (1.0.1) Nuke Zone Abyss field manual adapted from Fubgun: Doryani 8-mod Corrupted scaling, Ulaman + Agitation + Armaments of Evil, Transcendental Incitement trap warning, and interactive tablet roll evaluator.',
  '/farming/sanguar-hunting-grounds/':
    'Path of Exile 2 (1.0.1) Sanguar Hunting Grounds field manual: Bloodbound Feeder, Sanguar\'s Touch, Bat Idol target farming, Anoint in Blood Strongbox setups, Essence of the Sanguar, Bloodbound Essence, and ROI calculator.',
  '/farming/corrupted-nexus-cleansed/':
    'Path of Exile 2 (1.0.1) Corrupted Nexus & Cleansed Atlas field manual: 4-mod Rare Waystone gate, Source of Corruption bosses, Doryani T6/T11/T14 unlocks, Fracturing Orb farming, and cluster EV calculator.',
  '/crafting/runeforged-crafting-runes/':
    'Complete Path of Exile 2 (1.0.1) Runeforged Influence & Crafting Runes manual covering all 15 live-catalog runes, exact mod-pool weights & ilvl sweetspots, Aldur 3x/4x weapon math, and socket-bound lock warnings.',
  '/builds/radiance-shaman/':
    'Interactive Path of Exile 2 (1.0.1) Radiance Shaman build manual covering Wisdom of the Maji Bonded: runes, Radiant Grief Light Radius scaling, Spirit solver, and 0-FP waystone regex.',
  '/builds/doom-toads-bloodmage/':
    'Interactive Path of Exile 2 (1.0.1) Doom Toads Blood Mage build manual: Doedre\'s Undoing, Imminent Doom, Spell Cascade overwrite loop, Archmage Spirit solver, and 0-FP waystone regex.',
  '/builds/poisonburst-pathfinder/':
    'Interactive Path of Exile 2 (1.0.1) Poisonburst & Gas Arrow Pathfinder build manual featuring new Toxic Residue support, Herald of Plague 3-5 spread, Quiver +1 cap, and 0-FP waystone regex.',
  '/farming/juiced-tablets/':
    'Path of Exile 2 (1.0.1) Precursor Tablet farming playbook: drop scaling, Rare and Unique tablet flips, 4-tablet map juicing, and trade links.',
  '/farming/splinter-farming/':
    'Path of Exile 2 (1.0.1) Simulacrum Splinter farming guide with unlock prerequisites, Atlas boss scaling, Run-vs-Sell EV math, and Liquid Emotion tips.',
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
  conquerorsBlog: {
    href: '/blog/conquerors-of-wraeclast-1-0-1-guide.html',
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
    href: '/blog/conquerors-of-wraeclast-1-0-1-guide.html',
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
  check: [MANUAL_LINKS.runeforgedRunes, MANUAL_LINKS.profitScan, MANUAL_LINKS.swordCraft, MANUAL_LINKS.docsCrafting],
  craft: [MANUAL_LINKS.profitScan, MANUAL_LINKS.runeforgedRunes, MANUAL_LINKS.swordCraft, MANUAL_LINKS.jewelleryCraft],
  filter: [MANUAL_LINKS.juicedBreach, MANUAL_LINKS.delirium, MANUAL_LINKS.juicedTablets, MANUAL_LINKS.expeditionTabletFarming],
  regex: [MANUAL_LINKS.nukeZoneExpedition, MANUAL_LINKS.expeditionTabletFarming, MANUAL_LINKS.juicedTablets, MANUAL_LINKS.sekhemas, MANUAL_LINKS.juicedExpedition],
  spectres: [MANUAL_LINKS.minionCraft, MANUAL_LINKS.pinnacleBosser, MANUAL_LINKS.ritual],
  spirit: [MANUAL_LINKS.pinnacleBosser, MANUAL_LINKS.radianceShaman, MANUAL_LINKS.metaMapper, MANUAL_LINKS.minionCraft],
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
        items = [TOOL_LINKS.war, TOOL_LINKS.conquerorsBlog, TOOL_LINKS.regex];
      } else if (slug === 'delirium-farming' || slug === 'splinter-farming') {
        items = [TOOL_LINKS.anoint, TOOL_LINKS.regex, TOOL_LINKS.filter];
      } else if (slug === 'sekhemas-farming' || slug === 'trial-of-chaos') {
        items = [TOOL_LINKS.regex, TOOL_LINKS.armour, TOOL_LINKS.spirit];
      } else {
        items = [TOOL_LINKS.regex, TOOL_LINKS.war, TOOL_LINKS.filter];
      }
    } else if (section === 'crafting') {
      if (slug === 'jewellery-profit-craft') {
        items = [TOOL_LINKS.anoint, TOOL_LINKS.craft, TOOL_LINKS.check];
      } else if (slug === 'minion-sceptres-helms') {
        items = [TOOL_LINKS.craft, TOOL_LINKS.spirit, TOOL_LINKS.spectres];
      } else {
        items = [TOOL_LINKS.craft, TOOL_LINKS.check, TOOL_LINKS.anoint];
      }
    } else {
      // builds
      if (slug === 'shield-wall-titan') {
        items = [TOOL_LINKS.armour, TOOL_LINKS.spirit, TOOL_LINKS.anoint];
      } else if (slug === 'pinnacle-bosser') {
        items = [TOOL_LINKS.spirit, TOOL_LINKS.spectres, TOOL_LINKS.armour];
      } else {
        items = [TOOL_LINKS.spirit, TOOL_LINKS.armour, TOOL_LINKS.anoint, TOOL_LINKS.spectres];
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
  return `/${relPosix}`;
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

function buildJsonLd(urlPath, title, h1, description, mtimeIso) {
  const segments = urlPath.split('/').filter(Boolean);
  if (segments.length === 0) return [];

  const first = segments[0];
  const shortName = (h1 || title.replace(/\s*[—|–-]\s*exile-mcp\s*$/i, '')).trim();
  const canonicalUrl = `${SITE_URL}${urlPath}`;
  const breadcrumb = buildBreadcrumbList(urlPath, shortName);
  const schemas = [];

  if (TOOL_SLUGS.has(first) && segments.length === 1) {
    schemas.push({
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: shortName,
      url: canonicalUrl,
      description,
      applicationCategory: 'UtilitiesApplication',
      operatingSystem: 'Any (Web Browser)',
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
    });
    if (first === 'filter') {
      schemas.push(FILTER_FAQ_SCHEMA);
    }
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
  crosslinksInjected: 0,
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

  const title = extractTitle(head);
  const h1 = extractH1(body);
  const firstP = extractFirstParagraph(body);
  let description = extractMetaContent(head, 'name', 'description');

  const additions = [];

  if (!description) {
    description = buildFallbackDescription(urlPath, title, h1, firstP);
    additions.push(`  <meta name="description" content="${escapeAttr(description)}" />`);
    stats.descriptionsAdded++;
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
    }
    if (schemas.length > 0) stats.jsonLdAdded++;
  } else {
    let addedSchema = false;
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
      segments.length >= 2 &&
      !isSectionIndex(segments) &&
      !/"@type"\s*:\s*"TechArticle"/i.test(fullDocNow)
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
    `canonical+=${stats.canonicalsAdded} description+=${stats.descriptionsAdded} ` +
    `og+=${stats.ogBlocksAdded} twitter+=${stats.twitterBlocksAdded} twitterUp=${stats.twitterUpgraded} ` +
    `jsonLd+=${stats.jsonLdAdded} jsonLdUp=${stats.jsonLdUpgraded} crosslinks+=${stats.crosslinksInjected}`
);
