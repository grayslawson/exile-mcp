import type { BossStats } from "../data/boss-stats-1.0.js";
import { loadEntitiesPack10 } from "../data/entities.js";

export type DamageType = "physical" | "fire" | "cold" | "lightning" | "chaos";
export type ProvenanceTag = "confirmed_game_data" | "community_estimate";

export interface BossResistances {
  fire: number;
  cold: number;
  lightning: number;
  chaos: number;
}

export interface BossProvenance {
  hp: ProvenanceTag;
  resistances: ProvenanceTag;
  damage_types: ProvenanceTag;
  notes: string;
}

export interface EnrichedBossStats extends BossStats {
  /** Monster type life multiplier (e.g. 9.9 for 990% on PoE2DB) applied to level_base_life. */
  monster_life_pct?: number;
  /** Unique boss rarity multiplier (29x in PoE2) applied on top of base_life + base_energy_shield. */
  resistances: BossResistances;
  provenance: BossProvenance;
}

interface BossProfileOverlay {
  level: number;
  /** Monster life multiplier as a fraction (e.g. 9.9 for 990% on PoE2DB). */
  monster_life_pct: number;
  /** Energy shield as a fraction of base_life (e.g. 0.1 for 10%). */
  es_fraction: number;
  /** Unique rarity multiplier from level_base_life * monster_life_pct to in-game base boss HP. */
  unique_life_mult: number;
  phase_threshold: number | null;
  phase_heal_fraction: number;
  resistances: BossResistances;
  damage_types: DamageType[];
  provenance: BossProvenance;
  sources: string[];
  caveat: string;
}

/**
 * Unique boss rarity multiplier in PoE2 (2900% / 29x), verified against PoE2DB
 * monster pages (e.g. The Aberration lv 79: 24,852 * 9.9 * 29 = 7,135,009;
 * Sevira lv 80: 31,065 * 4.0 * 29 = 3,603,540).
 */
export const POE2_UNIQUE_BOSS_LIFE_MULT = 29;

const POEDB_BASE = "https://poe2db.tw/us/";

const BOSS_PROFILE_OVERLAYS: Record<string, BossProfileOverlay> = {
  "arbiter-of-divinity": {
    level: 79,
    monster_life_pct: 9.9,
    es_fraction: 0.1,
    unique_life_mult: POE2_UNIQUE_BOSS_LIFE_MULT,
    phase_threshold: 0.4,
    phase_heal_fraction: 0,
    resistances: { fire: -15, cold: 0, lightning: 0, chaos: 0 },
    damage_types: ["lightning", "fire", "physical"],
    provenance: {
      hp: "confirmed_game_data",
      resistances: "community_estimate",
      damage_types: "community_estimate",
      notes:
        "Level 79 base life (24,852) from entities-1.0.json.gz; 990% monster life, 10% ES, and 29x unique scaling from PoE2DB. Fire-weak (-15% estimated) and lightning/fire/physical damage types from PoE2DB tags and guides; phase 2 heal % is unpublished and excluded.",
    },
    sources: [`${POEDB_BASE}The_Arbiter_of_Divinity`, "https://timesaver.gg/blog/poe2-arbiter-of-divinity-guide"],
    caveat:
      "Base boss HP (7.85M combined life+ES) reflects lv 79 base encounter before map/atlas/difficulty modifiers; phase 2 heal % is unpublished and not added.",
  },
  "arbiter-of-ash": {
    level: 74,
    monster_life_pct: 9.9,
    es_fraction: 0,
    unique_life_mult: POE2_UNIQUE_BOSS_LIFE_MULT,
    phase_threshold: 0.5,
    phase_heal_fraction: 0,
    resistances: { fire: 30, cold: 30, lightning: 30, chaos: 0 },
    damage_types: ["physical", "fire", "cold"],
    provenance: {
      hp: "confirmed_game_data",
      resistances: "community_estimate",
      damage_types: "community_estimate",
      notes:
        "Level 74 base life (14,887) from entities-1.0.json.gz; 990% monster life and 29x unique scaling from PoE2DB/DemonClawBoss. Elemental resistances (~30%) and physical/fire/cold phases from community guides.",
    },
    sources: [`${POEDB_BASE}Demon_Claw`, "https://gamertagmythras.com/blog/path-of-exile-2/path-of-exile-2-pinnacle-bosses"],
    caveat: "Level 74 Burning Monolith baseline; higher difficulty tiers scale boss HP and damage.",
  },
  phya: {
    level: 65,
    monster_life_pct: 6.08,
    es_fraction: 0.25,
    unique_life_mult: POE2_UNIQUE_BOSS_LIFE_MULT,
    phase_threshold: null,
    phase_heal_fraction: 0,
    resistances: { fire: -15, cold: 45, lightning: 0, chaos: 0 },
    damage_types: ["physical", "cold"],
    provenance: {
      hp: "confirmed_game_data",
      resistances: "confirmed_game_data",
      damage_types: "confirmed_game_data",
      notes:
        "Level 65 base life (6,555) from entities-1.0.json.gz; 608% monster life, 25% ES, 45% Cold / -15% Fire resistances, and physical/cold skills from PoE2DB (GeneticsScientistFemale).",
    },
    sources: [`${POEDB_BASE}Phya%2C_Sentinel_of_the_Cradle`],
    caveat: "Matriarch Halls baseline (area level 65); Halls cannot be retried after death in 1.0.",
  },
  phyx: {
    level: 65,
    monster_life_pct: 6.08,
    es_fraction: 0.25,
    unique_life_mult: POE2_UNIQUE_BOSS_LIFE_MULT,
    phase_threshold: null,
    phase_heal_fraction: 0,
    resistances: { fire: 45, cold: -15, lightning: 0, chaos: 0 },
    damage_types: ["lightning", "physical"],
    provenance: {
      hp: "confirmed_game_data",
      resistances: "confirmed_game_data",
      damage_types: "community_estimate",
      notes:
        "Level 65 base life (6,555) from entities-1.0.json.gz; 608% monster life, 25% ES, and 45% Fire / -15% Cold resistances from PoE2DB (GeneticsScientistMale). Lightning/physical damage profile from encounter guides.",
    },
    sources: [`${POEDB_BASE}Phyx%2C_Sentinel_of_the_Spark`],
    caveat: "Patriarch Halls baseline (area level 65); Halls cannot be retried after death in 1.0.",
  },
  sevira: {
    level: 80,
    monster_life_pct: 4.0,
    es_fraction: 0,
    unique_life_mult: POE2_UNIQUE_BOSS_LIFE_MULT,
    phase_threshold: null,
    phase_heal_fraction: 0,
    resistances: { fire: 0, cold: 0, lightning: 0, chaos: 0 },
    damage_types: ["physical", "fire"],
    provenance: {
      hp: "confirmed_game_data",
      resistances: "confirmed_game_data",
      damage_types: "community_estimate",
      notes:
        "Level 80 base life (31,065) from entities-1.0.json.gz; 400% monster life (3,603,540 unique HP) and 0% base resistances from PoE2DB (VampireQueenConquerorsBoss). Physical/fire damage profile from Conquerors guides.",
    },
    sources: [`${POEDB_BASE}Sevira%2C_Sovereign_of_Silas`],
    caveat: "Sanguar Sanctuary (area level 80) baseline.",
  },
  xesht: {
    level: 79,
    monster_life_pct: 14.4,
    es_fraction: 0,
    unique_life_mult: POE2_UNIQUE_BOSS_LIFE_MULT,
    phase_threshold: null,
    phase_heal_fraction: 0,
    resistances: { fire: 30, cold: 30, lightning: 30, chaos: 0 },
    damage_types: ["physical", "fire", "cold", "lightning"],
    provenance: {
      hp: "confirmed_game_data",
      resistances: "community_estimate",
      damage_types: "community_estimate",
      notes:
        "Level 79 base life (24,852) from entities-1.0.json.gz; 1440% monster life and 29x unique scaling from PoE2DB (ItThatReturned). Elemental resistances (~30%) and mixed physical/fire/cold/lightning attacks from Breach guides.",
    },
    sources: [`${POEDB_BASE}Xesht%2C_We_That_Are_One`],
    caveat: "Twisted Domain (area level 79) baseline; difficulty tiers scale HP further.",
  },
  "raven-trickster": {
    level: 79,
    monster_life_pct: 9.9,
    es_fraction: 0,
    unique_life_mult: POE2_UNIQUE_BOSS_LIFE_MULT,
    phase_threshold: null,
    phase_heal_fraction: 0,
    resistances: { fire: 0, cold: 0, lightning: 0, chaos: 0 },
    damage_types: ["physical", "fire", "cold", "lightning"],
    provenance: {
      hp: "confirmed_game_data",
      resistances: "confirmed_game_data",
      damage_types: "community_estimate",
      notes:
        "Level 79 base life (24,852) from entities-1.0.json.gz; 990% monster life and 0% base resistances from PoE2DB (TangmazuBoss). Multi-elemental projectile + physical damage profile from Delirium guides.",
    },
    sources: [`${POEDB_BASE}The_Raven_Trickster`],
    caveat: "Withered Willow (area level 79) baseline.",
  },
  bodach: {
    level: 79,
    monster_life_pct: 18.2,
    es_fraction: 0,
    unique_life_mult: POE2_UNIQUE_BOSS_LIFE_MULT,
    phase_threshold: 0.5,
    phase_heal_fraction: 0,
    resistances: { fire: 0, cold: 0, lightning: 0, chaos: 0 },
    damage_types: ["physical", "chaos"],
    provenance: {
      hp: "confirmed_game_data",
      resistances: "confirmed_game_data",
      damage_types: "community_estimate",
      notes:
        "Level 79 base life (24,852) from entities-1.0.json.gz; 1820% monster life and 0% base resistances from PoE2DB (RitualWendigoBoss). Physical and chaos/shadow damage profile from Ritual guides.",
    },
    sources: [`${POEDB_BASE}The_Bodach`],
    caveat: "Caer Tarth (area level 79) baseline.",
  },
  aberration: {
    level: 79,
    monster_life_pct: 9.9,
    es_fraction: 0,
    unique_life_mult: POE2_UNIQUE_BOSS_LIFE_MULT,
    phase_threshold: 0.5,
    phase_heal_fraction: 0,
    resistances: { fire: 30, cold: 0, lightning: 0, chaos: 0 },
    damage_types: ["physical", "cold"],
    provenance: {
      hp: "confirmed_game_data",
      resistances: "confirmed_game_data",
      damage_types: "community_estimate",
      notes:
        "Level 79 base life (24,852) from entities-1.0.json.gz; 990% monster life (7,135,009 unique HP) and 30% Fire / 0% Cold/Lightning/Chaos resistances from PoE2DB (CyclopsSpiderBoss). Physical + cold beam profile from Expedition guides.",
    },
    sources: [`${POEDB_BASE}The_Aberration`],
    caveat: "Ruins of Kingsmarch (area level 79) baseline.",
  },
  kulemak: {
    level: 79,
    monster_life_pct: 2.6,
    es_fraction: 0.1,
    unique_life_mult: POE2_UNIQUE_BOSS_LIFE_MULT,
    phase_threshold: null,
    phase_heal_fraction: 0,
    resistances: { fire: 0, cold: 0, lightning: 0, chaos: 0 },
    damage_types: ["physical", "fire", "cold", "lightning"],
    provenance: {
      hp: "confirmed_game_data",
      resistances: "confirmed_game_data",
      damage_types: "community_estimate",
      notes:
        "Level 79 base life (24,852) from entities-1.0.json.gz; 260% monster life, 10% ES, and 0% base resistances from PoE2DB (KulemakBoss). Mixed elemental + physical DoT damage profile from Abyss guides.",
    },
    sources: [`${POEDB_BASE}Vessel_of_Kulemak`],
    caveat: "Well of Souls (area level 79) baseline; empowerments scale HP and damage significantly.",
  },
  atziri: {
    level: 79,
    monster_life_pct: 7.42,
    es_fraction: 0.33,
    unique_life_mult: POE2_UNIQUE_BOSS_LIFE_MULT,
    phase_threshold: null,
    phase_heal_fraction: 0,
    resistances: { fire: 15, cold: 15, lightning: 15, chaos: 0 },
    damage_types: ["physical", "fire", "lightning", "chaos"],
    provenance: {
      hp: "community_estimate",
      resistances: "confirmed_game_data",
      damage_types: "community_estimate",
      notes:
        "Atziri's Temple scales to Temple level (endgame level 79 baseline estimated using entities-1.0.json.gz levelStats); 742% monster life, 33% ES, and 15% elemental resistances from PoE2DB. Physical/fire/lightning/chaos damage from guides.",
    },
    sources: [`${POEDB_BASE}Atziri%2C_the_Red_Queen`],
    caveat: "Atziri's Temple area level scales dynamically; level 79 endgame baseline used as estimate.",
  },
};

function loadLevelLifeMap(): Record<string, { life: number }> {
  try {
    return loadEntitiesPack10().levelStats;
  } catch {
    return {
      "65": { life: 6555 },
      "74": { life: 14887 },
      "79": { life: 24852 },
      "80": { life: 31065 },
    };
  }
}

/**
 * Merges PoE2DB + `entities-1.0.json.gz` boss profiles onto `POE2_BOSS_STATS_1_0`
 * without mutating `src/data/boss-stats-1.0.ts`.
 */
export function buildEnrichedBossProfiles(baseStats: readonly BossStats[]): EnrichedBossStats[] {
  const levelStats = loadLevelLifeMap();
  return baseStats.map((b) => {
    const overlay = BOSS_PROFILE_OVERLAYS[b.id];
    if (!overlay) {
      return {
        ...b,
        resistances: b.export?.resistances ?? { fire: 0, cold: 0, lightning: 0, chaos: 0 },
        provenance: {
          hp: b.base_life !== null ? "confirmed_game_data" : "community_estimate",
          resistances: "community_estimate",
          damage_types: "community_estimate",
          notes: "No profile overlay; using base stats.",
        },
      };
    }

    const levelLife = b.export?.level_base_life ?? levelStats[String(overlay.level)]?.life ?? 24852;
    const baseLife = Math.round(levelLife * overlay.monster_life_pct);
    const baseEs = Math.round(baseLife * overlay.es_fraction);
    const sources = [...new Set([...b.sources, ...overlay.sources])];

    return {
      ...b,
      level: overlay.level,
      monster_life_pct: overlay.monster_life_pct,
      base_life: baseLife,
      base_energy_shield: baseEs,
      life_multiplier: overlay.unique_life_mult,
      phase_threshold: overlay.phase_threshold,
      phase_heal_fraction: overlay.phase_heal_fraction,
      damage_types: overlay.damage_types,
      resistances: overlay.resistances,
      provenance: overlay.provenance,
      sources,
      caveat: overlay.caveat,
    };
  });
}
