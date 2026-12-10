import type { ParsedPobBuild } from "./parser.js";

export interface SupportGemCandidate {
  name: string;
  tier: 1 | 2 | 3 | 4 | 5 | "Lineage";
  tags: string[];
  moreDpsPct: number;
  manaCostMult: number;
  notes: string;
}

export const POE2_SUPPORT_CATALOG: readonly SupportGemCandidate[] = [
  { name: "Concentrated Effect", tier: 1, tags: ["aoe", "spell", "attack"], moreDpsPct: 30, manaCostMult: 1.3, notes: "+30% more AoE damage, -30% AoE radius" },
  { name: "Elemental Focus", tier: 2, tags: ["elemental", "spell", "attack"], moreDpsPct: 25, manaCostMult: 1.2, notes: "+25% more Elemental damage; cannot inflict elemental ailments" },
  { name: "Martial Tempo", tier: 1, tags: ["attack"], moreDpsPct: 25, manaCostMult: 1.0, notes: "+25% more Attack Speed (0 mana mult)" },
  { name: "Arcane Tempo", tier: 1, tags: ["spell"], moreDpsPct: 25, manaCostMult: 1.0, notes: "+25% more Cast Speed (0 mana mult)" },
  { name: "Primal Armament", tier: 1, tags: ["attack", "elemental"], moreDpsPct: 25, manaCostMult: 1.2, notes: "+25% more Weapon Elemental Damage" },
  { name: "Controlled Destruction", tier: 2, tags: ["spell"], moreDpsPct: 25, manaCostMult: 1.2, notes: "+25% more Spell Damage (non-crit)" },
  { name: "Supercritical", tier: 3, tags: ["crit", "spell", "attack"], moreDpsPct: 32, manaCostMult: 1.2, notes: "+100% Crit Damage Bonus, -20% Crit Chance" },
  { name: "Deadly Poison", tier: 2, tags: ["chaos", "poison", "attack", "spell"], moreDpsPct: 28, manaCostMult: 1.2, notes: "+75% more Poison magnitude, -25% hit damage" },
  { name: "Swift Affliction", tier: 2, tags: ["dot", "chaos", "poison", "bleed"], moreDpsPct: 30, manaCostMult: 1.2, notes: "+30% more Damage over Time, -20% duration" },
  { name: "Brutality", tier: 1, tags: ["physical", "attack"], moreDpsPct: 25, manaCostMult: 1.2, notes: "+25% more Physical damage; no chaos/ele damage" },
  { name: "Heft", tier: 2, tags: ["physical", "attack"], moreDpsPct: 22, manaCostMult: 1.2, notes: "+30% more Maximum Physical Damage" },
  { name: "Considerations (Lineage: Pinnacle)", tier: "Lineage", tags: ["spell", "attack", "endgame"], moreDpsPct: 36, manaCostMult: 1.35, notes: "Lineage Support — high endgame scaling multiplier" },
];

export interface SupportSweepResult {
  main_skill: string;
  ascendancy: string;
  duplicate_supports_allowed: boolean;
  already_used_elsewhere: string[];
  recommendations: Array<SupportGemCandidate & { legal: boolean; blocked_reason?: string }>;
}

/**
 * Ranks legal PoE2 support gems (Tiers 1–5 + Lineage) for a build's main skill,
 * strictly enforcing PoE2's 1-copy-per-character rule (except Gemling Legionnaire).
 */
export function rankSupportGems(build: ParsedPobBuild, opts: { tags?: string[]; top?: number } = {}): SupportSweepResult {
  const mainSkill = build.mainSkill ?? build.skillGroups[0]?.label ?? "Main Skill";
  const allowDuplicates = /gemling/i.test(build.ascendancy);

  const usedInMain = new Set<string>();
  const usedElsewhere = new Set<string>();
  for (const g of build.skillGroups) {
    const isMain = g.gems.some((gm) => gm.name === mainSkill);
    for (const gm of g.gems) {
      if (!gm.isSupport || !gm.enabled) continue;
      if (isMain) usedInMain.add(gm.name.toLowerCase());
      else usedElsewhere.add(gm.name.toLowerCase());
    }
  }

  const hintText = `${mainSkill} ${build.ascendancy} ${(opts.tags ?? []).join(" ")}`.toLowerCase();
  const inferredTags = new Set<string>(opts.tags ?? []);
  if (/bow|arrow|spear|dagger|slam|cyclone|strike|shot/i.test(hintText)) inferredTags.add("attack");
  if (/spark|arc|frost|fireball|essence drain|contagion|comet|spell|totem/i.test(hintText)) inferredTags.add("spell");
  if (/poison|chaos|assassin|chayula|lich/i.test(hintText)) inferredTags.add("chaos");
  if (/lightning|fire|cold|elemental|storm|deadeye/i.test(hintText)) inferredTags.add("elemental");
  if (/phys|bleed|titan|warbringer/i.test(hintText)) inferredTags.add("physical");

  const ranked = POE2_SUPPORT_CATALOG.map((cand) => {
    const lc = cand.name.toLowerCase();
    const inMain = usedInMain.has(lc);
    const elsewhere = !allowDuplicates && usedElsewhere.has(lc);
    const tagFit = inferredTags.size === 0 || cand.tags.some((t) => inferredTags.has(t));
    const legal = !inMain && !elsewhere && tagFit;
    return {
      ...cand,
      legal,
      ...(inMain ? { blocked_reason: "Already socketed in main skill" } : elsewhere ? { blocked_reason: "PoE2 1-copy rule: already used in another skill group" } : !tagFit ? { blocked_reason: "Tag mismatch" } : {}),
    };
  })
    .filter((r) => r.legal || r.blocked_reason?.startsWith("PoE2"))
    .sort((a, b) => (a.legal === b.legal ? b.moreDpsPct - a.moreDpsPct : a.legal ? -1 : 1))
    .slice(0, opts.top ?? 10);

  return {
    main_skill: mainSkill,
    ascendancy: build.ascendancy,
    duplicate_supports_allowed: allowDuplicates,
    already_used_elsewhere: [...usedElsewhere],
    recommendations: ranked,
  };
}
