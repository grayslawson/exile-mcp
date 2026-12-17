import type { AffixSide } from "../types.js";

export interface AlloySpec {
  id: string;
  name: string;
  slug: string;
  mode: "rare_replace";
  isCraftedMod: true;
  supportsCrystallisation: true;
  verifiedSide?: AffixSide;
  verifiedModText?: string;
  provisional: boolean;
  aliases: readonly string[];
  note: string;
}

/**
 * PoE2 1.0 (Conquerors of Wraeclast / Kalguuran Remnants) 13 Verisium Remnant Alloys.
 * Alloys act as `rare_replace` crafted modifiers (counting toward the 1-Crafted-Modifier cap,
 * or 2 with socket-bound Astrid's Creativity) and support Omen of Sinistral/Dextral Crystallisation.
 */
export const ALLOY_CATALOG_1_0: readonly AlloySpec[] = [
  {
    id: "adaptive-alloy",
    name: "Adaptive Alloy",
    slug: "adaptive-alloy",
    mode: "rare_replace",
    isCraftedMod: true,
    supportsCrystallisation: true,
    provisional: true,
    aliases: ["adaptive", "adaptive alloy", "adaptive-alloy"],
    note: "Verisium Remnant Alloy (rare_replace, crafted mod, supports Sinistral/Dextral Crystallisation). Individual item-class outcomes and roll ranges are provisional.",
  },
  {
    id: "celestial-alloy",
    name: "Celestial Alloy",
    slug: "celestial-alloy",
    mode: "rare_replace",
    isCraftedMod: true,
    supportsCrystallisation: true,
    verifiedModText: "(5-8)% increased Critical Hit Chance (Martial Weapons)",
    provisional: true,
    aliases: ["celestial", "celestial alloy", "celestial-alloy"],
    note: "Verisium Remnant Alloy (rare_replace, crafted mod, supports Sinistral/Dextral Crystallisation). Confirmed 1.0.0 patch note change: grants 5–8% increased Critical Hit Chance on Martial Weapons (previously 5–8% increased Attack Speed); other item-class outcomes and roll ranges remain provisional.",
  },
  {
    id: "cyclonic-alloy",
    name: "Cyclonic Alloy",
    slug: "cyclonic-alloy",
    mode: "rare_replace",
    isCraftedMod: true,
    supportsCrystallisation: true,
    provisional: true,
    aliases: ["cyclonic", "cyclonic alloy", "cyclonic-alloy"],
    note: "Verisium Remnant Alloy (rare_replace, crafted mod, supports Sinistral/Dextral Crystallisation). Individual item-class outcomes and roll ranges are provisional.",
  },
  {
    id: "expansive-alloy",
    name: "Expansive Alloy",
    slug: "expansive-alloy",
    mode: "rare_replace",
    isCraftedMod: true,
    supportsCrystallisation: true,
    provisional: true,
    aliases: ["expansive", "expansive alloy", "expansive-alloy"],
    note: "Verisium Remnant Alloy (rare_replace, crafted mod, supports Sinistral/Dextral Crystallisation). Individual item-class outcomes and roll ranges are provisional.",
  },
  {
    id: "mystic-alloy",
    name: "Mystic Alloy",
    slug: "mystic-alloy",
    mode: "rare_replace",
    isCraftedMod: true,
    supportsCrystallisation: true,
    provisional: true,
    aliases: ["mystic", "mystic alloy", "mystic-alloy"],
    note: "Verisium Remnant Alloy (rare_replace, crafted mod, supports Sinistral/Dextral Crystallisation). Individual item-class outcomes and roll ranges are provisional.",
  },
  {
    id: "prismatic-alloy",
    name: "Prismatic Alloy",
    slug: "prismatic-alloy",
    mode: "rare_replace",
    isCraftedMod: true,
    supportsCrystallisation: true,
    provisional: true,
    aliases: ["prismatic", "prismatic alloy", "prismatic-alloy"],
    note: "Verisium Remnant Alloy (rare_replace, crafted mod, supports Sinistral/Dextral Crystallisation). Individual item-class outcomes and roll ranges are provisional.",
  },
  {
    id: "protective-alloy",
    name: "Protective Alloy",
    slug: "protective-alloy",
    mode: "rare_replace",
    isCraftedMod: true,
    supportsCrystallisation: true,
    provisional: true,
    aliases: ["protective", "protective alloy", "protective-alloy"],
    note: "Verisium Remnant Alloy (rare_replace, crafted mod, supports Sinistral/Dextral Crystallisation). Individual item-class outcomes and roll ranges are provisional.",
  },
  {
    id: "runic-alloy",
    name: "Runic Alloy",
    slug: "runic-alloy",
    mode: "rare_replace",
    isCraftedMod: true,
    supportsCrystallisation: true,
    provisional: true,
    aliases: ["runic", "runic alloy", "runic-alloy"],
    note: "Verisium Remnant Alloy (rare_replace, crafted mod, supports Sinistral/Dextral Crystallisation). Individual item-class outcomes and roll ranges are provisional.",
  },
  {
    id: "sovereign-alloy",
    name: "Sovereign Alloy",
    slug: "sovereign-alloy",
    mode: "rare_replace",
    isCraftedMod: true,
    supportsCrystallisation: true,
    provisional: true,
    aliases: ["sovereign", "sovereign alloy", "sovereign-alloy"],
    note: "Verisium Remnant Alloy (rare_replace, crafted mod, supports Sinistral/Dextral Crystallisation). Individual item-class outcomes and roll ranges are provisional.",
  },
  {
    id: "swift-alloy",
    name: "Swift Alloy",
    slug: "swift-alloy",
    mode: "rare_replace",
    isCraftedMod: true,
    supportsCrystallisation: true,
    provisional: true,
    aliases: ["swift", "swift alloy", "swift-alloy"],
    note: "Verisium Remnant Alloy (rare_replace, crafted mod, supports Sinistral/Dextral Crystallisation). Confirmed 1.0.0 patch note change: no longer grants Flasks Gain 0.75–1 Charges per Second on Belts; exact 1.0.0 item-class outcomes and roll ranges are provisional.",
  },
  {
    id: "the-runebinders-alloy",
    name: "The Runebinder's Alloy",
    slug: "the-runebinders-alloy",
    mode: "rare_replace",
    isCraftedMod: true,
    supportsCrystallisation: true,
    provisional: true,
    aliases: ["the runebinders", "the runebinder's", "the runebinders alloy", "the runebinder's alloy", "runebinders alloy", "the-runebinders-alloy"],
    note: "Verisium Remnant Alloy (rare_replace, crafted mod, supports Sinistral/Dextral Crystallisation). Individual item-class outcomes and roll ranges are provisional.",
  },
  {
    id: "the-runefathers-alloy",
    name: "The Runefather's Alloy",
    slug: "the-runefathers-alloy",
    mode: "rare_replace",
    isCraftedMod: true,
    supportsCrystallisation: true,
    provisional: true,
    aliases: ["the runefathers", "the runefather's", "the runefathers alloy", "the runefather's alloy", "runefathers alloy", "the-runefathers-alloy"],
    note: "Verisium Remnant Alloy (rare_replace, crafted mod, supports Sinistral/Dextral Crystallisation). Individual item-class outcomes and roll ranges are provisional.",
  },
  {
    id: "transcendent-alloy",
    name: "Transcendent Alloy",
    slug: "transcendent-alloy",
    mode: "rare_replace",
    isCraftedMod: true,
    supportsCrystallisation: true,
    verifiedSide: "suffix",
    verifiedModText: "(39-47)% increased Cast Speed / Gain (11-16)% of Elemental Damage as Extra Cold Damage",
    provisional: false,
    aliases: ["transcendent", "transcendent alloy", "transcendent-alloy"],
    note: "Verisium Remnant Alloy (rare_replace, crafted mod, supports Omen of Dextral Crystallisation). Verified on PoE2 1.0 Caster Staves/Weapons: Suffix 39–47% increased Cast Speed / Gain 11–16% of Elemental Damage as Extra Cold Damage (other item-class outcomes provisional).",
  },
];

function normAlloyName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function findAlloyByName(name: string): AlloySpec | null {
  const norm = normAlloyName(name);
  if (!norm) return null;
  const rawSlug = name.trim().toLowerCase();
  for (const alloy of ALLOY_CATALOG_1_0) {
    if (normAlloyName(alloy.name) === norm || alloy.id === rawSlug || alloy.slug === rawSlug) {
      return alloy;
    }
    if (alloy.aliases.some((alias) => normAlloyName(alias) === norm)) {
      return alloy;
    }
  }
  return null;
}
