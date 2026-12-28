import { loadEntitiesPack10, type EntitiesPack10 } from "./entities.js";

/**
 * Sourced boss stats for readiness estimates. Every non-null number carries a source URL;
 * unsourced fields stay null. `base_life` is the poe2db monster-page Life at the monster level,
 * which the page says excludes map, buff, altar and atlas bonuses - the in-game life multiplier
 * for boss tiers is NOT published there, so real HP is likely higher than `base_life`.
 */
export interface BossStats {
  id: string;
  name: string;
  aliases: string[];
  level: number | null;
  base_life: number | null;
  base_energy_shield: number | null;
  /** Multiplier from base_life to real in-game life; null when unsourced. */
  life_multiplier: number | null;
  /** Health fraction (0-1) at which phase 2 begins; null when unsourced. */
  phase_threshold: number | null;
  /** Fraction of max life restored at a phase change; null when unsourced. */
  phase_heal_fraction: number | null;
  damage_types: Array<"physical" | "fire" | "cold" | "lightning" | "chaos">;
  sources: string[];
  caveat?: string;
  /** Export fields (repoe-fork/poe2 world_areas + default_monster_stats; see `enrichFromExport`). */
  export?: {
    area_id: string;
    area_name: string;
    area_level: number;
    /** Boss monster metadata ids the export lists for the arena. */
    boss_monsters: string[];
    /** Default monster base life at area_level, BEFORE any boss/rarity multiplier (not the boss's real life). */
    level_base_life: number | null;
    /** Boss resistances: the export has no per-monster resist table, so this stays null. */
    resistances: { fire: number; cold: number; lightning: number; chaos: number } | null;
    commit: string;
  };
}

const POEDB_AOD = "https://poe2db.tw/us/The_Arbiter_of_Divinity";
const TIMESAVER_AOD = "https://timesaver.gg/blog/poe2-arbiter-of-divinity-guide";

const BASE_BOSS_STATS: readonly BossStats[] = [
  {
    id: "arbiter-of-divinity",
    name: "The Arbiter of Divinity",
    aliases: ["arbiter of divinity", "arbiter", "aod", "divinity"],
    level: 79,
    base_life: 246035,
    base_energy_shield: 24603,
    life_multiplier: null,
    phase_threshold: 0.4,
    phase_heal_fraction: null,
    damage_types: ["lightning"],
    sources: [POEDB_AOD, TIMESAVER_AOD],
    caveat:
      "base_life/ES are poe2db monster-page values (level 79, excluding map/buff/atlas bonuses); the boss life multiplier is unpublished, so treat base_life as a lower bound. Phase 2 start is 'roughly 40%' per one guide (another says 40-50%); the heal at the phase change is described as a restore with no percentage. Lightning is named as a main damage type by one guide only; fire/cold/physical hit types are unconfirmed.",
  },
  {
    id: "arbiter-of-ash",
    name: "The Arbiter of Ash",
    aliases: ["arbiter of ash", "ash", "burning monolith"],
    level: 74,
    base_life: null,
    base_energy_shield: null,
    life_multiplier: null,
    phase_threshold: null,
    phase_heal_fraction: null,
    damage_types: [],
    sources: ["https://gamertagmythras.com/blog/path-of-exile-2/path-of-exile-2-pinnacle-bosses"],
    caveat: "Area level 74 only; no sourced life or damage data.",
  },
  {
    id: "phya",
    name: "Phya, Sentinel of the Cradle",
    aliases: ["phya", "matriarch halls"],
    level: null,
    base_life: null,
    base_energy_shield: null,
    life_multiplier: null,
    phase_threshold: null,
    phase_heal_fraction: null,
    damage_types: [],
    sources: ["https://gamertagmythras.com/blog/path-of-exile-2/path-of-exile-2-pinnacle-bosses"],
  },
  {
    id: "phyx",
    name: "Phyx, Sentinel of the Spark",
    aliases: ["phyx", "patriarch halls"],
    level: null,
    base_life: null,
    base_energy_shield: null,
    life_multiplier: null,
    phase_threshold: null,
    phase_heal_fraction: null,
    damage_types: [],
    sources: ["https://gamertagmythras.com/blog/path-of-exile-2/path-of-exile-2-pinnacle-bosses"],
  },
  {
    id: "sevira",
    name: "Sevira, Sovereign of Silas",
    aliases: ["sevira", "sovereign of silas"],
    level: 80,
    base_life: null,
    base_energy_shield: null,
    life_multiplier: null,
    phase_threshold: null,
    phase_heal_fraction: null,
    damage_types: [],
    sources: ["https://gamertagmythras.com/blog/path-of-exile-2/path-of-exile-2-pinnacle-bosses"],
    caveat: "Area level 80 only; no sourced life or damage data.",
  },
  ...[
    ["xesht", "Xesht, We That Are One", ["xesht"]],
    ["raven-trickster", "The Raven Trickster", ["raven trickster"]],
    ["bodach", "The Bodach", ["bodach"]],
    ["aberration", "The Aberration", ["aberration"]],
    ["kulemak", "Vessel of Kulemak", ["kulemak"]],
    ["atziri", "Atziri, the Red Queen", ["atziri"]],
  ].map(([id, name, aliases]) => ({
    id: id as string,
    name: name as string,
    aliases: aliases as string[],
    level: id === "atziri" ? null : 79,
    base_life: null,
    base_energy_shield: null,
    life_multiplier: null,
    phase_threshold: null,
    phase_heal_fraction: null,
    damage_types: [] as BossStats["damage_types"],
    sources: ["https://gamertagmythras.com/blog/path-of-exile-2/path-of-exile-2-pinnacle-bosses"],
    caveat: "Arena area level only; no sourced life or damage data.",
  })),
];

/** Boss id -> arena area id in the export; arenas are matched by the arena names the hand-written boss entries give. */
const EXPORT_AREA: Record<string, string> = {
  "arbiter-of-divinity": "MapUberBoss_Divinity",
  "arbiter-of-ash": "MapUberBoss_Monolith",
  phya: "MapMothersoul_Female",
  phyx: "MapMothersoul_Male",
  sevira: "Conquerors_Castle_Vampire_Arena",
  xesht: "BreachDomain_01",
  "raven-trickster": "MapUberBoss_Delirium",
  bodach: "MapUberBoss_Ritual",
  aberration: "MapUberBoss_FallenStar",
  kulemak: "Abyss_Pinnacle",
};

/**
 * Adds arena level, boss monster ids and the default per-level base life from the bundled entity pack.
 * Fills `level` only when it was unsourced; never touches base_life or multipliers (the export has neither).
 */
export function enrichFromExport(stats: readonly BossStats[], pack: EntitiesPack10): BossStats[] {
  const areas = new Map(pack.areas.map((a) => [a.id, a]));
  const src = `${pack.source.repoe.url}/tree/${pack.source.repoe.commit}/data`;
  return stats.map((b) => {
    const area = areas.get(EXPORT_AREA[b.id] ?? "");
    if (!area) return b;
    return {
      ...b,
      level: b.level ?? area.lv,
      sources: b.sources.includes(src) ? b.sources : [...b.sources, src],
      export: {
        area_id: area.id,
        area_name: area.n,
        area_level: area.lv,
        boss_monsters: area.bm,
        level_base_life: pack.levelStats[String(area.lv)]?.life ?? null,
        resistances: null,
        commit: pack.source.repoe.commit,
      },
    };
  });
}

let cachedBossStats: readonly BossStats[] | null = null;

function loadBossStats(): readonly BossStats[] {
  if (cachedBossStats) return cachedBossStats;
  try {
    cachedBossStats = enrichFromExport(BASE_BOSS_STATS, loadEntitiesPack10());
  } catch {
    cachedBossStats = BASE_BOSS_STATS;
  }
  return cachedBossStats;
}

/** Lazily loads and caches boss stats enriched from `entities-1.0.json.gz`. */
export function getPoe2BossStats10(): readonly BossStats[] {
  return loadBossStats();
}

/**
 * Lazy proxy over the cached boss stats array so importing this module does not
 * synchronously decompress `entities-1.0.json.gz` until first access.
 */
export const POE2_BOSS_STATS_1_0: readonly BossStats[] = new Proxy([] as BossStats[], {
  get(_target, prop, receiver) {
    const data = loadBossStats();
    const val = Reflect.get(data, prop, receiver);
    return typeof val === "function" ? val.bind(data) : val;
  },
  has(_target, prop) {
    return Reflect.has(loadBossStats(), prop);
  },
  ownKeys() {
    return Reflect.ownKeys(loadBossStats());
  },
  getOwnPropertyDescriptor(_target, prop) {
    const desc = Reflect.getOwnPropertyDescriptor(loadBossStats(), prop);
    if (!desc) return undefined;
    // Array proxy invariants require `length` to remain non-configurable on the target,
    // so only expose configurable descriptors for numeric elements.
    return prop === "length" ? { ...desc, configurable: false } : desc;
  },
});
