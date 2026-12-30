/**
 * Single source of truth for canonical PoE 2 1.0 item class sets used across
 * crafting validation, Artificer socket caps, quality currencies, Vaal corruption
 * socketability checks, and Verisium Alloy compatibility.
 */

export const TWO_SOCKET_CLASSES: ReadonlySet<string> = new Set([
  "Body Armours",
  "Two Hand Swords",
  "Two Hand Axes",
  "Two Hand Maces",
  "Bows",
  "Crossbows",
  "Quarterstaves",
  "Staves",
  "Traps",
  "Talismans",
]);

export const ONE_SOCKET_CLASSES: ReadonlySet<string> = new Set([
  "Helmets",
  "Gloves",
  "Boots",
  "Shields",
  "Tower Shields",
  "Crest Shields",
  "Targes",
  "Bucklers",
  "Foci",
  "One Hand Swords",
  "One Hand Axes",
  "One Hand Maces",
  "Spears",
  "Daggers",
  "Claws",
  "Flails",
  "Wands",
  "Sceptres",
]);

export const JEWEL_CLASSES: ReadonlySet<string> = new Set([
  "Jewels",
  "Ruby",
  "Emerald",
  "Sapphire",
  "Diamond",
  "Time-Lost Ruby",
  "Time-Lost Emerald",
  "Time-Lost Sapphire",
  "Time-Lost Diamond",
]);

export const ZERO_SOCKET_CLASSES: ReadonlySet<string> = new Set([
  "Rings",
  "Amulets",
  "Belts",
  "Quivers",
  "Flasks",
  "Charms",
  ...JEWEL_CLASSES,
]);

export const ARMOUR_QUALITY_CLASSES: ReadonlySet<string> = new Set([
  "Body Armours",
  "Helmets",
  "Gloves",
  "Boots",
  "Shields",
  "Tower Shields",
  "Crest Shields",
  "Targes",
  "Bucklers",
]);

export const CASTER_QUALITY_CLASSES: ReadonlySet<string> = new Set([
  "Wands",
  "Staves",
  "Sceptres",
  "Foci",
]);

export const MARTIAL_WEAPON_CLASSES: readonly string[] = [
  "One Hand Swords",
  "Two Hand Swords",
  "One Hand Axes",
  "Two Hand Axes",
  "One Hand Maces",
  "Two Hand Maces",
  "Spears",
  "Bows",
  "Quarterstaves",
  "Daggers",
  "Claws",
  "Crossbows",
  "Flails",
  "Talismans",
  "Traps",
];

export const WEAPON_QUALITY_CLASSES: ReadonlySet<string> = new Set(MARTIAL_WEAPON_CLASSES);
export const MARTIAL_WEAPON_CLASS_SET: ReadonlySet<string> = WEAPON_QUALITY_CLASSES;

export const EQUIPMENT_CLASSES: readonly string[] = [
  ...MARTIAL_WEAPON_CLASSES,
  "Wands",
  "Staves",
  "Sceptres",
  "Foci",
  "Quivers",
  "Helmets",
  "Body Armours",
  "Gloves",
  "Boots",
  "Tower Shields",
  "Crest Shields",
  "Targes",
  "Bucklers",
  "Rings",
  "Amulets",
  "Belts",
];

export const EQUIPMENT_CLASS_SET: ReadonlySet<string> = new Set(EQUIPMENT_CLASSES);

/**
 * Standard Artificer's Orb max Rune/Soul Core sockets for a canonical (and optional raw)
 * item class name. Returns `null` when the class is unrecognized.
 */
export function maxSocketsForClass(canonicalClass: string, rawClass?: string): number | null {
  const raw = rawClass?.trim();
  if (ZERO_SOCKET_CLASSES.has(canonicalClass) || (raw && ZERO_SOCKET_CLASSES.has(raw))) return 0;
  if (TWO_SOCKET_CLASSES.has(canonicalClass) || (raw && TWO_SOCKET_CLASSES.has(raw))) return 2;
  if (ONE_SOCKET_CLASSES.has(canonicalClass) || (raw && ONE_SOCKET_CLASSES.has(raw))) return 1;
  return null;
}

/**
 * Returns `false` for classes with zero Artificer Rune/Soul Core sockets (jewellery,
 * quivers, jewels, flasks, charms) and `true` for socketable or unknown classes.
 */
export function isSocketableClass(canonicalClass: string, rawClass?: string): boolean {
  return maxSocketsForClass(canonicalClass, rawClass) !== 0;
}

/** True when a canonical item class name is a jewel or time-lost jewel class. */
export function isJewelClassName(canonicalClass: string): boolean {
  return JEWEL_CLASSES.has(canonicalClass);
}
