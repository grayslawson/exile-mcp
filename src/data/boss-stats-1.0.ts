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
}

const POEDB_AOD = "https://poe2db.tw/us/The_Arbiter_of_Divinity";
const TIMESAVER_AOD = "https://timesaver.gg/blog/poe2-arbiter-of-divinity-guide";

export const POE2_BOSS_STATS_1_0: readonly BossStats[] = [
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
