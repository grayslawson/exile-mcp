import type { MechanicEntry } from "../types.js";

const PINNACLE_SRC = "https://gamertagmythras.com/blog/path-of-exile-2/path-of-exile-2-pinnacle-bosses";
const AOD_SRC = "https://expcarry.com/poe-2-arbiter-of-divinity-origin-tower-mechanics-drops-guide";
const MAXROLL_SRC = "https://maxroll.gg/poe2/resources/pinnacle-bosses";
const SEVIRA_SRC = "https://wikily.gg/path-of-exile-2/quests/the-sovereign-of-silas";

/**
 * PoE2 1.0 pinnacle / endgame boss entries. GGG has not published its own 1.0 pinnacle list, so
 * facts come from community guides and PoE2DB/repoe exports (see `sources`). Use `poe2_boss_readiness`
 * for character-specific TTK, resistance, and defence checks.
 */
export const POE2_BOSSES_1_0: readonly MechanicEntry[] = [
  {
    id: "arbiter-of-divinity-origin-tower",
    topic: "Arbiter of Divinity, Origin Core & the Origin Tower",
    category: "bosses",
    patch: "1.0.0",
    summary: "The Arbiter of Divinity is the final Atlas boss, fought at the top of the Origin Tower with an Origin Core made from one Origin Spark and one Origin Cradle.",
    rules: [
      "Unlock path: complete your first Atlas Tower so the Precursor Fortress rises, defeat the Arbiter of Ash at the Burning Monolith, clear the Patriarch and Matriarch Halls, then combine their rewards at the Precursor Reactor in the Origin Tower to make an Origin Core.",
      "Origin Core = Origin Spark + Origin Cradle. Carry the Core to the Origin Tower summit to face the Arbiter (arena area level 79 per PoE2DB-derived data).",
      "Origin Spark drops from Phyx, Sentinel of the Spark (Patriarch Halls); Origin Cradle drops from Phya, Sentinel of the Cradle (Matriarch Halls).",
      "Plan around Tier 15-ready mapping before farming Hall bosses.",
      "Fight: the Arbiter returns to the centre and restores his health at the phase transition (no exact heal percentage is published by the sources used). Phase two spawns Divinity Clones that cannot be hurt without the Divinity buff; standing at an available pedestal briefly grants Divine Power, during which you take no damage and can hit clones.",
      "Named drops: The Ordained (Grand Spear), Decree of Acuity (Ancient Visor), Decree of Flight (Ancient Leggings), Decree of Loyalty (Ancient Mail), Opportunity (Ultimate Life Flask) and the Lineage Supports Prototype Seventeen, Arbiter's Reach and Seraph's Heart. Drop rates are not published.",
      "Patch 1.0.0 / 1.0.1: Defeating the Arbiter of Divinity with a non-quest / repeat Origin Core does NOT automatically complete the entire Precursor Fortress — automatic fortress completion was removed in 1.0.0; Atlas Passive Skill Points are earned incrementally from Precursor Towers, fortress nodes, and Arbiter kills.",
    ],
    poe1Traps: [
      "Do NOT treat this as a PoE1 Atlas boss; the key is a crafted Origin Core, not a fragment set.",
      "Do NOT claim that defeating the Arbiter with a non-quest Origin Core automatically completes the whole Precursor Fortress (that shortcut was removed in PoE2 1.0.0).",
      "Do NOT invent phase-heal percentages; PoE2DB gives base life/ES (990% monster life, 10% ES at lv 79), but the phase-2 restore percentage is unpublished.",
    ],
    keywords: ["arbiter of divinity", "origin tower", "precursor reactor", "final boss", "pinnacle boss", "uber pinnacle", "atlas boss"],
    aliases: [
      "arbiter",
      "origin core",
      "origin spark",
      "origin cradle",
      "aspects of divinity",
      "divinity clones",
      "divine power",
      "prototype seventeen",
      "arbiters reach",
      "seraph's heart",
      "the ordained",
    ],
    related: [
      { id: "matriarch-patriarch-halls-phya-phyx", via: "Hall bosses drop the Origin Spark and Origin Cradle used to craft the Origin Core." },
      { id: "arbiter-of-ash-burning-monolith", via: "The Burning Monolith must be completed before the Origin Tower opens." },
    ],
    sources: [AOD_SRC, PINNACLE_SRC],
  },
  {
    id: "matriarch-patriarch-halls-phya-phyx",
    topic: "Matriarch & Patriarch Halls: Phya, Phyx, Origin Spark & Origin Cradle",
    category: "bosses",
    patch: "1.0.0",
    summary: "Phyx, Sentinel of the Spark (Patriarch Halls) drops the Origin Spark and Phya, Sentinel of the Cradle (Matriarch Halls) drops the Origin Cradle; you need one of each to craft an Origin Core for the Arbiter of Divinity.",
    rules: [
      "Phyx, Sentinel of the Spark: boss of the Patriarch Halls, drops the Origin Spark.",
      "Phya, Sentinel of the Cradle: boss of the Matriarch Halls, drops the Origin Cradle.",
      "Both Halls open after the Burning Monolith (Arbiter of Ash) is cleared and can be failed in 1.0, so they cannot be repeated after a death.",
      "Origin Spark and Origin Cradle scale with Waystone-chance mods on the Waystone itself; the Tablet 'increased Waystones' modifier no longer increases them in 1.0.",
    ],
    poe1Traps: [
      "Do NOT assume the Halls can be retried after dying; 1.0 made them fail-able.",
    ],
    keywords: ["matriarch halls", "patriarch halls", "hall boss", "sentinel of the cradle", "sentinel of the spark", "pinnacle boss"],
    aliases: ["phya", "phyx", "origin spark", "origin cradle", "the matriarch halls", "the patriarch halls", "hall bosses"],
    related: [
      { id: "arbiter-of-divinity-origin-tower", via: "Spark + Cradle combine into the Origin Core that opens the Arbiter of Divinity fight." },
    ],
    sources: [PINNACLE_SRC, AOD_SRC, MAXROLL_SRC],
    caveat: "Most current sources (gamertagmythras, expcarry, PoE2DB-derived data) say Phyx/Patriarch drops the Spark and Phya/Matriarch drops the Cradle; timesaver.gg reverses the two. The majority assignment is used here. Either way you need one of each item.",
  },
  {
    id: "arbiter-of-ash-burning-monolith",
    topic: "Arbiter of Ash & the Burning Monolith (Crisis Fragments)",
    category: "bosses",
    patch: "1.0.0",
    summary: "The Arbiter of Ash is fought in the Burning Monolith (area level 74) using one Ancient, one Faded and one Weathered Crisis Fragment; beating it unlocks the Halls and the Origin Tower.",
    rules: [
      "Keys: Ancient Crisis Fragment (Doryani, Stone Citadel), Faded Crisis Fragment (Jamanra, Copper Citadel), Weathered Crisis Fragment (Count Geonor, Iron Citadel), dropped by the Uber Act Bosses in the Citadels.",
      "Quest versions of the fragments sit in two Enigma Chambers in the Fortress; repeatable copies are placed in the Monolith door, one of each.",
      "Fragment drop count scales with the Waystone Drop Chance on the Waystone itself.",
      "Higher difficulty adds enhanced boss abilities; one extra difficulty level unlocks after the first kill.",
      "Named drops: Morior Invictus (Grand Regalia), Sine Aequo (Grand Manchettes), Ab Aeterno (Grand Cuisses), Solus Ipse (Grand Visage), Prism of Belief (Diamond Jewel) and Sacred Flame (Shrine Sceptre).",
    ],
    poe1Traps: [
      "Do NOT confuse this with PoE1 Maven or Uber Elder keys.",
    ],
    keywords: ["arbiter of ash", "burning monolith", "crisis fragment", "pinnacle boss", "citadel", "doryani", "jamanra", "count geonor"],
    aliases: ["ancient crisis fragment", "faded crisis fragment", "weathered crisis fragment", "boss fragments", "monolith boss"],
    related: [
      { id: "arbiter-of-divinity-origin-tower", via: "Clearing the Burning Monolith opens the Origin Tower and Halls leading to the Arbiter of Divinity." },
    ],
    sources: [MAXROLL_SRC, PINNACLE_SRC],
  },
  {
    id: "sevira-sovereign-of-silas",
    topic: "Sevira, Sovereign of Silas & Sevira's Signets (Conquerors of Wraeclast)",
    category: "bosses",
    patch: "1.0.0",
    summary: "Sevira, Sovereign of Silas is the Conquerors of Wraeclast pinnacle boss, fought in the Sanguar Sanctuary (area level 80) after giving Sevira's First, Second and Third Signet to the Bloodbound Guardians.",
    rules: [
      "Quest 'The Sovereign of Silas': defeat the lords and Castle Warlords of the Rathmire, Lazarin and Morukoa castles (Laukoto, Rithva and Eldra), open the Vault, and take the three Signets.",
      "Give the Signets to the Bloodbound Guardians in the Sanguar Sanctuary; the Sanctuary requires defeating all three Castle Warlords.",
      "A non-quest (repeatable) Signet key exists, but sources do not say where repeat Signets drop.",
    ],
    poe1Traps: [
      "Do NOT assume Signets drop from ordinary map bosses; no source confirms a repeatable drop source.",
    ],
    keywords: ["sevira", "sovereign of silas", "sanguar sanctuary", "bloodbound guardians", "conquerors of wraeclast", "pinnacle boss"],
    aliases: ["sevira's signet", "sevira's signets", "sevira's first signet", "sevira's second signet", "sevira's third signet", "signet", "signets", "silas"],
    related: [
      { id: "pinnacle-boss-keys-1-0", via: "Overview of all other 1.0 pinnacle bosses and their keys." },
    ],
    sources: [PINNACLE_SRC, SEVIRA_SRC],
  },
  {
    id: "pinnacle-boss-keys-1-0",
    topic: "PoE2 1.0 Pinnacle Boss Keys Overview (Xesht, Raven Trickster, Bodach, Aberration, Kulemak, Atziri)",
    category: "bosses",
    patch: "1.0.0",
    summary: "Each 1.0 pinnacle boss has its own entry item; Arbiter of Ash, Arbiter of Divinity and Sevira are covered in their own entries.",
    rules: [
      "Xesht, We That Are One (Twisted Domain, level 79): Breachlord Sac, from defeating the Breachlords Tul and Esh in a Breach Domain.",
      "The Raven Trickster (The Withered Willow, level 79): Raven's Reflection, given by completing a Simulacrum.",
      "The Bodach (Caer Tarth, level 79): five effigy pieces (quest, via the Head of the King from the King in the Mists) or five Call of the Shadows (repeatable).",
      "The Aberration (Ruins of Kingsmarch, level 79): The Triskelion Reforged, made by Runeforging Olroth's Shattered Triskelion (Expedition Logbook islands).",
      "Vessel of Kulemak (Well of Souls, level 79): Kulemak's Invitation, dropped by Abyssal bosses.",
      "Atziri, the Red Queen: no key, reached through Atziri's Temple.",
      "Quest keys come from each questline; repeatable keys drop from content or can be traded.",
    ],
    poe1Traps: [
      "Do NOT apply PoE1 pinnacle keys (Sacrifice fragments, Maven invitations) to PoE2.",
    ],
    keywords: ["pinnacle boss", "pinnacle keys", "xesht", "raven trickster", "bodach", "aberration", "kulemak", "atziri", "breachlord sac", "boss keys"],
    aliases: ["raven's reflection", "kulemak's invitation", "triskelion reforged", "call of the shadows", "king in the mists", "red queen", "boss list"],
    related: [
      { id: "arbiter-of-ash-burning-monolith", via: "Arbiter of Ash keys (Crisis Fragments)." },
      { id: "arbiter-of-divinity-origin-tower", via: "Arbiter of Divinity key (Origin Core)." },
      { id: "sevira-sovereign-of-silas", via: "Sevira key (Signets)." },
    ],
    sources: [PINNACLE_SRC],
    caveat: "GGG has not published an official 1.0 pinnacle list; this table follows a community guide mirroring PoE2DB data and may shift with patches.",
  },
];
