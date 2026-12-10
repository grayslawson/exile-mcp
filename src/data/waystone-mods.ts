export type WaystoneArchetype =
  | "es_ci"
  | "mana_heavy"
  | "leech"
  | "crit"
  | "evasion"
  | "minion"
  | "bleed"
  | "melee";

export interface WaystoneMod {
  id: string;
  text: string;
  side: "prefix" | "suffix";
  archetypes: WaystoneArchetype[];
}

/**
 * Curated PoE2 Waystone explicit modifier pool (both brick hazards and benign mods)
 * used by the native regex compiler to guarantee 0 false positives and 0 false negatives.
 */
export const WAYSTONE_MODS: readonly WaystoneMod[] = [
  // --- Brick hazards ---
  { id: "less_recovery", text: "Players have 40% less Recovery Rate of Life and Energy Shield", side: "suffix", archetypes: ["es_ci", "mana_heavy", "leech", "minion", "bleed", "melee"] },
  { id: "ele_pen", text: "Monster Damage Penetrates 15% Elemental Resistances", side: "prefix", archetypes: ["es_ci", "evasion", "minion", "melee"] },
  { id: "ele_weakness", text: "Players are Cursed with Elemental Weakness", side: "suffix", archetypes: ["es_ci", "mana_heavy", "minion"] },
  { id: "minus_max_res", text: "-8% maximum Player Resistances", side: "suffix", archetypes: ["es_ci", "leech", "evasion", "minion", "bleed", "melee"] },
  { id: "extra_chaos", text: "Monsters deal 25% of Damage as Extra Chaos", side: "prefix", archetypes: ["es_ci"] },
  { id: "stun_buildup", text: "Monsters have 100% increased Stun Buildup", side: "suffix", archetypes: ["es_ci", "evasion", "melee"] },
  { id: "less_cooldown", text: "Players have 30% less Cooldown Recovery Rate", side: "suffix", archetypes: ["mana_heavy"] },
  { id: "reduced_crit", text: "Monsters take 40% reduced Extra Damage from Critical Hits", side: "suffix", archetypes: ["crit"] },
  { id: "monster_accuracy", text: "Monsters have 50% increased Accuracy Rating", side: "prefix", archetypes: ["evasion"] },
  { id: "less_armour_evasion", text: "Players have 25% less Armour and Evasion Rating", side: "suffix", archetypes: ["evasion", "bleed", "melee"] },
  { id: "cannot_leech", text: "Monsters cannot be Leeched from", side: "suffix", archetypes: ["leech", "bleed", "melee"] },
  { id: "no_mana_regen", text: "Players have 50% less Mana Regeneration Rate", side: "suffix", archetypes: ["mana_heavy"] },
  { id: "monster_crit", text: "Monsters have 200% increased Critical Hit Chance", side: "prefix", archetypes: ["es_ci", "evasion"] },
  { id: "extra_es_monsters", text: "Monsters gain 25% of Maximum Life as Extra Maximum Energy Shield", side: "prefix", archetypes: [] },
  { id: "temporal_chains", text: "Players are Cursed with Temporal Chains", side: "suffix", archetypes: ["minion", "melee"] },
  { id: "enfeeble", text: "Players are Cursed with Enfeeble", side: "suffix", archetypes: ["crit", "bleed", "melee"] },
  { id: "burning_ground", text: "Area has patches of Burning Ground", side: "prefix", archetypes: ["es_ci", "minion"] },
  { id: "shocked_ground", text: "Area has patches of Shocked Ground", side: "prefix", archetypes: ["minion", "melee"] },

  // --- Benign / juice mods (MUST NOT be matched by hazard exclusions!) ---
  { id: "more_magic", text: "40% more Magic Monsters", side: "prefix", archetypes: [] },
  { id: "more_rare", text: "35% increased number of Rare Monsters", side: "prefix", archetypes: [] },
  { id: "pack_size", text: "25% increased Monster Pack Size", side: "suffix", archetypes: [] },
  { id: "extra_fire", text: "Monsters deal 25% of Damage as Extra Fire", side: "prefix", archetypes: [] },
  { id: "extra_cold", text: "Monsters deal 25% of Damage as Extra Cold", side: "prefix", archetypes: [] },
  { id: "extra_lightning", text: "Monsters deal 25% of Damage as Extra Lightning", side: "prefix", archetypes: [] },
  { id: "monster_life", text: "Monsters have 40% more Life", side: "prefix", archetypes: [] },
  { id: "monster_speed", text: "Monsters have 20% increased Attack and Cast Speed", side: "suffix", archetypes: [] },
  { id: "monster_res", text: "+30% Monster Elemental Resistances", side: "prefix", archetypes: [] },
  { id: "monster_armour", text: "Monsters have 40% increased Armour", side: "prefix", archetypes: [] },
  { id: "extra_projectiles", text: "Monsters fire 2 additional Projectiles", side: "suffix", archetypes: [] },
  { id: "increased_aoe", text: "Monsters have 50% increased Area of Effect", side: "suffix", archetypes: [] },
  { id: "item_rarity", text: "60% increased Rarity of Items found in this Area", side: "suffix", archetypes: [] },
  { id: "waystone_drop", text: "150% increased Waystones found in this Area", side: "suffix", archetypes: [] },
];
