import type { ParsedPobBuild, PobItemSlot } from "./parser.js";
import { analyzePobTree, type PobTreeAnalysis } from "./tree.js";

export interface MechanicFactCard {
  name: string;
  fact: string;
}

/** Maximum number of mechanic fact cards emitted per build to keep tool payloads compact. */
export const MAX_MECHANIC_FACT_CARDS = 12;

/** Verified PoE2 1.0 passive tree node IDs from data/tree-1.0.json.gz. */
const IRON_REFLEXES_NODE_ID = 28492;
const GIANTS_BLOOD_NODE_ID = 32349;
const KARUI_ARTEFACTS_NODE_ID = 49874;
const MANIFOLD_MASTER_NODE_ID = 50042;

const MAGEBLOOD_LEGACY_FACTS: ReadonlyArray<{
  name: string;
  re: RegExp;
  fact: string;
}> = [
  {
    name: "Legacy of Silver",
    re: /\blegacy of silver\b/i,
    fact: "30% increased Skill Speed (NOT Onslaught — stacks with Silver Charm)",
  },
  {
    name: "Legacy of Diamond",
    re: /\blegacy of diamond\b/i,
    fact: "75% increased Critical Hit Chance (duplicate Legacies scale effect)",
  },
  {
    name: "Legacy of Jade",
    re: /\blegacy of jade\b/i,
    fact: "+2,000 Evasion Rating",
  },
  {
    name: "Legacy of Granite",
    re: /\blegacy of granite\b/i,
    fact: "+2,000 Armour",
  },
  {
    name: "Legacy of Bismuth",
    re: /\blegacy of bismuth\b/i,
    fact: "+45% to all Elemental Resistances",
  },
  {
    name: "Legacy of Ruby",
    re: /\blegacy of ruby\b/i,
    fact: "+60% Fire Res and +5% Maximum Fire Res",
  },
  {
    name: "Legacy of Topaz",
    re: /\blegacy of topaz\b/i,
    fact: "+60% Lightning Res and +5% Maximum Lightning Res",
  },
  {
    name: "Legacy of Sapphire",
    re: /\blegacy of sapphire\b/i,
    fact: "+60% Cold Res and +5% Maximum Cold Res",
  },
  {
    name: "Legacy of Basalt",
    re: /\blegacy of basalt\b/i,
    fact: "150% increased Armour",
  },
  {
    name: "Legacy of Amethyst",
    re: /\blegacy of amethyst\b/i,
    fact: "+45% to Chaos Resistance",
  },
  {
    name: "Legacy of Quicksilver",
    re: /\blegacy of quicksilver\b/i,
    fact: "30% increased Movement Speed",
  },
  {
    name: "Legacy of Sulphur",
    re: /\blegacy of sulphur\b/i,
    fact: "60% increased Damage; creates Consecrated Ground (2.5m) while stationary",
  },
  {
    name: "Legacy of Gold",
    re: /\blegacy of gold\b/i,
    fact: "45% increased Rarity of Items found",
  },
  {
    name: "Legacy of Stibnite",
    re: /\blegacy of stibnite\b/i,
    fact: "150% increased Evasion Rating",
  },
];

const METADATA_RAW_LINE_RE =
  /^(?:Variant|Selected\s+(?:Alt\s+)?Variant(?:\s+Two|\s+Three)?|Allow Duplicate Variants|League|Implicits|Rarity|Quality|Sockets|Item Level|LevelReq|Unique ID|Version|Crafted|Prefix|Suffix|Evasion|Armour|Energy Shield):/i;

function itemModLines(item: PobItemSlot): string[] {
  const out = [...(item.implicits ?? []), ...(item.explicits ?? [])];
  for (const line of (item.raw ?? "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed && !METADATA_RAW_LINE_RE.test(trimmed)) {
      out.push(trimmed);
    }
  }
  return out;
}

function itemModText(item: PobItemSlot): string {
  return itemModLines(item).join("\n");
}

function readCustomMods(build: ParsedPobBuild): string[] {
  if (build.customMods && build.customMods.length > 0) return build.customMods;
  const raw = build.config?.customMods;
  if (typeof raw !== "string") return [];
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#") && !l.startsWith("//"));
}

function safeAnalyzeTree(build: ParsedPobBuild, precomputed?: PobTreeAnalysis): PobTreeAnalysis | null {
  if (precomputed) return precomputed;
  try {
    return analyzePobTree(build);
  } catch {
    return null;
  }
}

/**
 * Scans equipped items (including weapon-swap sets), passive keystones, and ascendancy
 * notables on a parsed PoB2 build and returns concise, authoritative PoE2 1.0 fact cards
 * for high-trap items and mechanics. Capped at {@link MAX_MECHANIC_FACT_CARDS} entries.
 */
export function extractEquippedMechanicFacts(
  build: ParsedPobBuild,
  precomputedTree?: PobTreeAnalysis,
): MechanicFactCard[] {
  const facts: MechanicFactCard[] = [];
  const seen = new Set<string>();
  const add = (name: string, fact: string) => {
    if (seen.has(name) || facts.length >= MAX_MECHANIC_FACT_CARDS) return;
    seen.add(name);
    facts.push({ name, fact });
  };

  const items = build.items ?? [];
  const customMods = readCustomMods(build);
  const tree = safeAnalyzeTree(build, precomputedTree);
  const allTreeNodes = tree
    ? [...tree.keystones, ...tree.notables, ...tree.ascendancy_notables]
    : [];
  const nodeIdSet = new Set(build.passiveNodeIds ?? []);

  const hasItemName = (re: RegExp) => items.some((i) => re.test(`${i.name} ${i.base}`));
  const hasModText = (re: RegExp) =>
    items.some((i) => re.test(itemModText(i))) || customMods.some((l) => re.test(l));
  const hasTreeNode = (id: number, nameRe: RegExp) =>
    nodeIdSet.has(id) || allTreeNodes.some((n) => n.id === id || nameRe.test(n.name.trim()));

  // 1. Mageblood + equipped Mage's Legacies (scans both active and swap items)
  const magebloodItems = items.filter((i) => /\bmageblood\b/i.test(i.name));
  if (magebloodItems.length > 0) {
    add("Mageblood", "NEVER Divine Mageblood (rerolls all 4 Legacies in 1.0)");
    const mbModText = magebloodItems.map((i) => itemModLines(i).join("\n")).join("\n");
    for (const legacy of MAGEBLOOD_LEGACY_FACTS) {
      if (legacy.re.test(mbModText)) {
        add(legacy.name, legacy.fact);
      }
    }
  }

  // 2. High-trap unique items (active + swap sets)
  const hasCradleOfBlood =
    hasItemName(/\bcradle of blood\b/i) ||
    items.some(
      (i) =>
        (/\banemic flask\b/i.test(i.base) || /^Flask\s+\d+$/i.test(i.slot)) &&
        /\bno mana recovery\b/i.test(itemModText(i)),
    );
  if (hasCradleOfBlood) {
    add(
      "Cradle of Blood",
      "Anemic Flask (No Mana Recovery — grants 0 Guard from Karui Artefacts; builds Bloodwell from upfront % Life skill costs)",
    );
  }

  if (hasItemName(/\bsvalinn\b/i)) {
    add(
      "Svalinn",
      "Lucky Block (default 1.0 Block cap 50% unified Attack+Spell -> ~75% effective avoidance); Cast on Block is item-granted",
    );
  }

  if (hasItemName(/\bconstricting command\b/i)) {
    add(
      "Constricting Command",
      "Surrounded threshold reduction floors at minimum 1 enemy (-4 and -5 behave identically in 1.0)",
    );
  }

  if (hasItemName(/\bkalandra'?s touch\b/i)) {
    add(
      "Kalandra's Touch",
      "Mirrors the other ring's stats (including Item Rarity and Resistances) 2x",
    );
  }

  if (hasItemName(/\bgreentusk\b/i)) {
    add(
      "Greentusk",
      "Off-hand applies Parried on Engage hit; Main-hand counts all hits as consuming Parried without removing it",
    );
  }

  // 3. Keystones
  if (hasTreeNode(IRON_REFLEXES_NODE_ID, /^iron reflexes$/i)) {
    add(
      "Iron Reflexes",
      "Converts all Evasion to Armour — sets Evasion and Evasion-based Deflection to 0",
    );
  }

  if (hasTreeNode(GIANTS_BLOOD_NODE_ID, /^giant'?s blood$/i)) {
    add(
      "Giant's Blood",
      "Wield 2H martial weapons in 1 hand; triples weapon attribute reqs; halves inherent Life from Strength",
    );
  }

  // 4. Ascendancy notables
  if (
    hasTreeNode(KARUI_ARTEFACTS_NODE_ID, /^karui artefacts$/i) ||
    hasModText(/\bkarui artefacts\b/i)
  ) {
    add(
      "Karui Artefacts",
      "+200 Life; 15% of Life Cost as added Phys; Mana Flask grants Guard = 100% recovery — 0 with Cradle of Blood",
    );
  }

  if (
    allTreeNodes.some((n) => /^abundance$/i.test(n.name.trim())) ||
    hasModText(/\babundance\b/i)
  ) {
    add(
      "Abundance",
      "Life Leech overflows max Life with 80% less leeched at Full Life",
    );
  }

  if (
    allTreeNodes.some((n) => /^restraint$/i.test(n.name.trim())) ||
    hasModText(/\brestraint\b/i)
  ) {
    add(
      "Restraint",
      "Prevents up to 50% of hit damage based on Rage, degenerated over 4s",
    );
  }

  if (
    hasTreeNode(MANIFOLD_MASTER_NODE_ID, /^manifold master$/i) ||
    hasModText(/\bmanifold master\b/i)
  ) {
    add(
      "Manifold Master",
      "WS3 + 6 WS points = 30 regular WS pts + 1 free Weapon Mastery per set = 31 XML entries",
    );
  }

  return facts;
}
