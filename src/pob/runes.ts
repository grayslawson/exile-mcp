export interface RuneDef {
  name: string;
  slot: "armour" | "weapon";
  fireRes?: number;
  coldRes?: number;
  lightningRes?: number;
  chaosRes?: number;
  allEleRes?: number;
  str?: number;
  dex?: number;
  int?: number;
  life?: number;
  esPct?: number;
  rarity?: number;
}

export const POE2_RUNES_AND_CORES: readonly RuneDef[] = [
  { name: "Desert Rune", slot: "armour", fireRes: 12 },
  { name: "Glacial Rune", slot: "armour", coldRes: 12 },
  { name: "Storm Rune", slot: "armour", lightningRes: 12 },
  { name: "Soul Core of Tacati", slot: "armour", chaosRes: 7 },
  { name: "Soul Core of All-Res (Puhuarte/All)", slot: "armour", allEleRes: 10 },
  { name: "Body Rune", slot: "armour", life: 25 },
  { name: "Iron Rune", slot: "armour", esPct: 20 },
  { name: "Soul Core of Azcapa", slot: "armour", rarity: 10 },
  { name: "Soul Core of Jiquani (Str)", slot: "armour", str: 15 },
  { name: "Soul Core of Citaqualotl (Dex)", slot: "armour", dex: 15 },
  { name: "Soul Core of Zalatl (Int)", slot: "armour", int: 15 },
];

export interface GapSolverInput {
  fireRes: number;
  coldRes: number;
  lightningRes: number;
  chaosRes: number;
  targetEle?: number;
  targetChaos?: number;
  strDeficit?: number;
  dexDeficit?: number;
  intDeficit?: number;
  availableSockets?: number;
}

export interface GapSolverResult {
  initial_deficits: { fire: number; cold: number; lightning: number; chaos: number; str: number; dex: number; int: number };
  recommended_sockets: Array<{ rune: string; count: number; reason: string }>;
  sockets_used: number;
  sockets_available: number;
  remaining_deficits: { fire: number; cold: number; lightning: number; chaos: number; str: number; dex: number; int: number };
  all_capped: boolean;
}

/**
 * Greedy Rune & Soul Core socket Tetris solver: caps Elemental/Chaos resistances and attribute deficits
 * with the minimum number of PoE2 armour sockets.
 */
export function solveResistAndAttrGaps(input: GapSolverInput): GapSolverResult {
  const targetEle = input.targetEle ?? 75;
  const targetChaos = input.targetChaos ?? 75;
  const socketsAvailable = Math.max(0, input.availableSockets ?? 8);

  const rem = {
    fire: Math.max(0, targetEle - input.fireRes),
    cold: Math.max(0, targetEle - input.coldRes),
    lightning: Math.max(0, targetEle - input.lightningRes),
    chaos: Math.max(0, targetChaos - input.chaosRes),
    str: Math.max(0, input.strDeficit ?? 0),
    dex: Math.max(0, input.dexDeficit ?? 0),
    int: Math.max(0, input.intDeficit ?? 0),
  };
  const initial_deficits = { ...rem };
  const counts = new Map<string, { count: number; reason: string }>();
  let used = 0;

  const add = (rune: string, reason: string) => {
    used++;
    const cur = counts.get(rune) ?? { count: 0, reason };
    cur.count++;
    counts.set(rune, cur);
  };

  while (used < socketsAvailable) {
    const eleDeficitCount = (rem.fire > 0 ? 1 : 0) + (rem.cold > 0 ? 1 : 0) + (rem.lightning > 0 ? 1 : 0);
    if (eleDeficitCount >= 2) {
      rem.fire = Math.max(0, rem.fire - 10);
      rem.cold = Math.max(0, rem.cold - 10);
      rem.lightning = Math.max(0, rem.lightning - 10);
      add("All-Ele Resistance Soul Core (+10% all ele)", "Closes multiple elemental deficits in 1 socket");
      continue;
    }
    if (rem.fire > 0) { rem.fire = Math.max(0, rem.fire - 12); add("Desert Rune (+12% Fire Res)", "Caps Fire Resistance"); continue; }
    if (rem.cold > 0) { rem.cold = Math.max(0, rem.cold - 12); add("Glacial Rune (+12% Cold Res)", "Caps Cold Resistance"); continue; }
    if (rem.lightning > 0) { rem.lightning = Math.max(0, rem.lightning - 12); add("Storm Rune (+12% Lightning Res)", "Caps Lightning Resistance"); continue; }
    if (rem.chaos > 0) { rem.chaos = Math.max(0, rem.chaos - 7); add("Soul Core of Tacati (+7% Chaos Res)", "Closes Chaos Resistance gap"); continue; }
    if (rem.str > 0) { rem.str = Math.max(0, rem.str - 15); add("Strength Soul Core (+15 Str)", "Fixes Strength requirement"); continue; }
    if (rem.dex > 0) { rem.dex = Math.max(0, rem.dex - 15); add("Dexterity Soul Core (+15 Dex)", "Fixes Dexterity requirement"); continue; }
    if (rem.int > 0) { rem.int = Math.max(0, rem.int - 15); add("Intelligence Soul Core (+15 Int)", "Fixes Intelligence requirement"); continue; }
    break;
  }

  const all_capped = Object.values(rem).every((v) => v === 0);
  return {
    initial_deficits,
    recommended_sockets: [...counts.entries()].map(([rune, v]) => ({ rune, count: v.count, reason: v.reason })),
    sockets_used: used,
    sockets_available: socketsAvailable,
    remaining_deficits: rem,
    all_capped,
  };
}
