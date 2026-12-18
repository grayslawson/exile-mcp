import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import { computeCraftPlan } from "./mdp.js";
import { adviseMidCraft } from "./midcraft.js";

const LIVE_CATALOG = JSON.parse(readFileSync(join(process.cwd(), "data", "live-catalog-1.0.json"), "utf8")) as {
  categories: { ritual: string[] };
};

const LIVE_RITUAL_OMENS = new Set(
  LIVE_CATALOG.categories.ritual
    .filter((name) => /^Omen of /i.test(name))
    .map((name) => name.toLowerCase()),
);

const REMOVED_CRAFTING_OMEN_RE =
  /\b(?:Omen of Corruption|Omen of Recombination|Omen of (?:Sinistral|Dextral|Homogenising) Coronation|Omen of Homogenising Exaltation|Omen of (?:Sinistral|Dextral) Alchemy|Omen of Greater Annulment|Omen of Chaotic (?:Rarity|Quantity|Monsters|Effectiveness))\b/i;

const OMEN_LITERAL_RE = /\bOmen of (?:the\s+)?[A-Z][A-Za-z']+(?:\s+(?:of|the|[A-Z][A-Za-z']+))*/g;

function extractEmittedOmens(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(OMEN_LITERAL_RE)) {
    out.push(m[0].trim());
  }
  return out;
}

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) collectStrings(v, out);
  }
  return out;
}

function assertStringsOnlyEmitLiveOmens(strings: string[], context: string): void {
  for (const s of strings) {
    expect(s, `${context} emitted removed omen in "${s}"`).not.toMatch(REMOVED_CRAFTING_OMEN_RE);
    for (const omen of extractEmittedOmens(s)) {
      expect(
        LIVE_RITUAL_OMENS.has(omen.toLowerCase()),
        `${context} emitted "${omen}" which is not in data/live-catalog-1.0.json categories.ritual (source: "${s}")`,
      ).toBe(true);
    }
  }
}

describe("live-output-guard: computeCraftPlan & adviseMidCraft only emit live 1.0 Omens", () => {
  const matrix: Array<{
    label: string;
    baseName: string;
    itemClass: string;
    targets: string[];
    states: Array<{ kind: string; itemText: string }>;
  }> = [
    {
      label: "Bow",
      baseName: "Warmonger Bow",
      itemClass: "Bows",
      targets: ["Adds # to # Physical Damage", "increased Attack Speed"],
      states: [
        {
          kind: "normal",
          itemText: `Item Class: Bows\nRarity: Normal\nWarmonger Bow\n--------\nItem Level: 82`,
        },
        {
          kind: "1-mod magic",
          itemText: `Item Class: Bows\nRarity: Magic\nFlaring Warmonger Bow\n--------\nItem Level: 82\n--------\nAdds 30 to 55 Physical Damage`,
        },
        {
          kind: "6-mod rare",
          itemText: `Item Class: Bows\nRarity: Rare\nDoom Volley\nWarmonger Bow\n--------\nItem Level: 82\n--------\nAdds 30 to 55 Physical Damage\n+50 to Accuracy Rating\n+40 to maximum Mana\n+15% to Fire Resistance\n+12% to Cold Resistance\n+20 to Dexterity`,
        },
        {
          kind: "finished",
          itemText: `Item Class: Bows\nRarity: Rare\nMiracle Volley\nWarmonger Bow\n--------\nItem Level: 82\n--------\nAdds 30 to 55 Physical Damage\n25% increased Attack Speed`,
        },
      ],
    },
    {
      label: "Wand",
      baseName: "Siphoning Wand",
      itemClass: "Wands",
      targets: ["+# to Level of all Spell Skills", "#% more Spell Damage"],
      states: [
        {
          kind: "fractured rare",
          itemText: `Item Class: Wands\nRarity: Rare\nMind Spire\nSiphoning Wand\n--------\nItem Level: 82\n--------\n+3 to Level of all Spell Skills (fractured)\n+40 to maximum Mana\n+15 to Intelligence`,
        },
        {
          kind: "finished",
          itemText: `Item Class: Wands\nRarity: Rare\nApex Spire\nSiphoning Wand\n--------\nItem Level: 82\n--------\n+4 to Level of all Spell Skills\n85% more Spell Damage`,
        },
      ],
    },
    {
      label: "Staff",
      baseName: "Chiming Staff",
      itemClass: "Staves",
      targets: ["+# to Level of all Spell Skills", "#% more Spell Damage"],
      states: [
        {
          kind: "1-mod magic",
          itemText: `Item Class: Staves\nRarity: Magic\nArchmage's Chiming Staff\n--------\nItem Level: 82\n--------\n+4 to Level of all Spell Skills`,
        },
        {
          kind: "finished",
          itemText: `Item Class: Staves\nRarity: Rare\nSolar Rod\nChiming Staff\n--------\nItem Level: 82\n--------\n+4 to Level of all Spell Skills\n110% more Spell Damage`,
        },
      ],
    },
    {
      label: "Boots",
      baseName: "Silk Slippers",
      itemClass: "Boots",
      targets: ["#% increased Movement Speed", "+# to maximum Life"],
      states: [
        {
          kind: "6-mod rare",
          itemText: `Item Class: Boots\nRarity: Rare\nGale Treads\nSilk Slippers\n--------\nItem Level: 82\n--------\n+80 to maximum Life\n+40 to maximum Mana\n+15 to Energy Shield\n+20% to Fire Resistance\n+20% to Cold Resistance\n+15 to Intelligence`,
        },
        {
          kind: "finished",
          itemText: `Item Class: Boots\nRarity: Rare\nSwift Treads\nSilk Slippers\n--------\nItem Level: 82\n--------\n30% increased Movement Speed\n+90 to maximum Life`,
        },
      ],
    },
    {
      label: "Body Armour",
      baseName: "Feathered Raiment",
      itemClass: "Body Armours",
      targets: ["+# to maximum Life", "+#% to Fire Resistance"],
      states: [
        {
          kind: "fractured rare",
          itemText: `Item Class: Body Armours\nRarity: Rare\nAstral Shroud\nFeathered Raiment\n--------\nItem Level: 82\n--------\n+110 to maximum Life (fractured)\n+40 to maximum Mana\n+15 to Intelligence`,
        },
        {
          kind: "finished",
          itemText: `Item Class: Body Armours\nRarity: Rare\nSolstice Shroud\nFeathered Raiment\n--------\nItem Level: 82\n--------\n+110 to maximum Life\n+42% to Fire Resistance`,
        },
      ],
    },
    {
      label: "Ring",
      baseName: "Breach Ring",
      itemClass: "Rings",
      targets: ["+# to maximum Life", "+#% to Fire Resistance", "+#% to Cold Resistance"],
      states: [
        {
          kind: "normal",
          itemText: `Item Class: Rings\nRarity: Normal\nBreach Ring\n--------\nItem Level: 82`,
        },
        {
          kind: "finished",
          itemText: `Item Class: Rings\nRarity: Rare\nEmber Band\nBreach Ring\n--------\nItem Level: 82\n--------\n+105 to maximum Life\n+42% to Fire Resistance\n+41% to Cold Resistance`,
        },
      ],
    },
    {
      label: "Amulet",
      baseName: "Stellar Amulet",
      itemClass: "Amulets",
      targets: ["+# to all Attributes", "+# to maximum Life"],
      states: [
        {
          kind: "1-mod magic",
          itemText: `Item Class: Amulets\nRarity: Magic\nStellar Amulet\n--------\nItem Level: 82\n--------\n+30 to all Attributes`,
        },
        {
          kind: "finished",
          itemText: `Item Class: Amulets\nRarity: Rare\nStarlight Charm\nStellar Amulet\n--------\nItem Level: 82\n--------\n+30 to all Attributes\n+95 to maximum Life`,
        },
      ],
    },
  ];

  it("never emits unlisted or removed Omens across computeCraftPlan and adviseMidCraft matrix", () => {
    expect(LIVE_RITUAL_OMENS.size).toBeGreaterThanOrEqual(30);

    for (const entry of matrix) {
      const pool = resolveBundledModPool(entry.baseName)!;
      expect(pool, `Missing pool for ${entry.baseName}`).toBeTruthy();

      const plan = computeCraftPlan({
        pool,
        ilvl: 82,
        baseName: entry.baseName,
        targets: entry.targets,
        sims: 120,
        seed: 7,
        finisherConfig: {
          divineTargets: [{ label: "Primary", min: 80, max: 100, targetMin: 95 }],
          lockConfig: { successProb: 0.3, hitValueEx: 1200, failLossEx: 600 },
        },
      });

      const planStrings = collectStrings({
        recommended_strategy: plan.recommended_strategy,
        steps: plan.steps.map((s) => ({ action: s.action, notes: s.notes })),
        alternatives: plan.alternatives?.map((a) => ({
          summary: a.summary,
          note: a.note,
          steps: a.steps.map((s) => ({ action: s.action, notes: s.notes })),
        })),
        finisher_summary: plan.finisher_summary,
      });
      assertStringsOnlyEmitLiveOmens(planStrings, `computeCraftPlan(${entry.label})`);

      for (const st of entry.states) {
        const adv = adviseMidCraft({
          item_text: st.itemText,
          pool,
          targets: entry.targets,
          prices: { baseEx: 4000, lockEx: 2000, divineEx: 250, sanctificationEx: 200, vaalEx: 2 },
        });
        const actionStrings = [
          adv.recommended_action,
          ...adv.alternatives.map((a) => a.action),
          ...(adv.strategic_notes ?? []).filter((n) => !/\bremoved\b/i.test(n)),
        ];
        assertStringsOnlyEmitLiveOmens(actionStrings, `adviseMidCraft(${entry.label} / ${st.kind})`);
      }
    }
  }, 30_000);
});
