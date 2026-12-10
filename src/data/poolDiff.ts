import type { BundledModPoolPack } from "./pools.js";

/** Core PoE2 item classes that must always exist with non-empty tier lists in every release pack. */
export const CORE_POE2_CLASSES = [
  "Wands",
  "Bows",
  "Rings",
  "Amulets",
  "Foci",
  "Boots (INT)",
  "Body Armours (INT)",
  "Helmets (INT)",
] as const;

/** Core benchmark base item names referenced by offline conformance and craft evals. */
export const CORE_BENCHMARK_BASES = [
  "Siphoning Wand",
  "Warmonger Bow",
  "Breach Ring",
  "Solar Amulet",
  "Vile Robe",
  "Kamasan Tiara",
  "Sekhema Sandals",
  "Tonal Focus",
] as const;

export interface ModPoolWeightChange {
  itemClass: string;
  tierId: string;
  name: string;
  prevWeight: number;
  nextWeight: number;
  deltaPct: number;
}

export interface ModPoolDiffSummary {
  prevVersion: string;
  nextVersion: string;
  addedClasses: string[];
  removedClasses: string[];
  addedBases: string[];
  removedBases: string[];
  prevClassCount: number;
  nextClassCount: number;
  prevTierCount: number;
  nextTierCount: number;
  prevBaseCount: number;
  nextBaseCount: number;
  weightChanges: ModPoolWeightChange[];
}

export interface ModPoolValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  stats: {
    classes: number;
    tiers: number;
    bases: number;
  };
}

function packVersionLabel(pack: BundledModPoolPack): string {
  return pack.sourceVersion?.trim() || pack.patch?.trim() || "unknown";
}

function countTiers(pack: BundledModPoolPack): number {
  let total = 0;
  for (const spec of Object.values(pack.classes ?? {})) {
    total += Array.isArray(spec?.tiers) ? spec.tiers.length : 0;
  }
  return total;
}

function tierCompositeKey(tierId: string, influence?: string): string {
  return `${tierId}\0${influence ?? "Base"}`;
}

function roundTwo(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Computes a deterministic structural and weight diff between two bundled PoE2 mod-pool packs.
 */
export function diffModPoolPacks(prev: BundledModPoolPack, next: BundledModPoolPack): ModPoolDiffSummary {
  const prevClasses = prev.classes ?? {};
  const nextClasses = next.classes ?? {};
  const prevClassKeys = Object.keys(prevClasses).sort((a, b) => a.localeCompare(b));
  const nextClassKeys = Object.keys(nextClasses).sort((a, b) => a.localeCompare(b));
  const prevClassSet = new Set(prevClassKeys);
  const nextClassSet = new Set(nextClassKeys);

  const addedClasses = nextClassKeys.filter((k) => !prevClassSet.has(k));
  const removedClasses = prevClassKeys.filter((k) => !nextClassSet.has(k));

  const prevBases = prev.baseClassByName ?? {};
  const nextBases = next.baseClassByName ?? {};
  const prevBaseKeys = Object.keys(prevBases).sort((a, b) => a.localeCompare(b));
  const nextBaseKeys = Object.keys(nextBases).sort((a, b) => a.localeCompare(b));
  const prevBaseSet = new Set(prevBaseKeys);
  const nextBaseSet = new Set(nextBaseKeys);

  const addedBases = nextBaseKeys.filter((b) => !prevBaseSet.has(b));
  const removedBases = prevBaseKeys.filter((b) => !nextBaseSet.has(b));

  const allChanges: ModPoolWeightChange[] = [];
  for (const itemClass of nextClassKeys) {
    if (!prevClassSet.has(itemClass)) continue;
    const prevTiers = prevClasses[itemClass]?.tiers ?? [];
    const nextTiers = nextClasses[itemClass]?.tiers ?? [];

    const prevByKey = new Map<string, { weight: number; name: string }>();
    for (const tier of prevTiers) {
      prevByKey.set(tierCompositeKey(tier.id, tier.influence), {
        weight: tier.weight,
        name: tier.name,
      });
    }

    for (const tier of nextTiers) {
      const prior = prevByKey.get(tierCompositeKey(tier.id, tier.influence));
      if (!prior) continue;
      if (prior.weight === tier.weight) continue;

      const prevWeight = prior.weight;
      const nextWeight = tier.weight;
      const deltaPct =
        prevWeight === 0
          ? nextWeight === 0
            ? 0
            : 100
          : roundTwo(((nextWeight - prevWeight) / prevWeight) * 100);

      allChanges.push({
        itemClass,
        tierId: tier.id,
        name: tier.name || prior.name || tier.id,
        prevWeight,
        nextWeight,
        deltaPct,
      });
    }
  }

  allChanges.sort(
    (a, b) =>
      Math.abs(b.deltaPct) - Math.abs(a.deltaPct) ||
      Math.abs(b.nextWeight - b.prevWeight) - Math.abs(a.nextWeight - a.prevWeight) ||
      a.itemClass.localeCompare(b.itemClass) ||
      a.tierId.localeCompare(b.tierId),
  );

  return {
    prevVersion: packVersionLabel(prev),
    nextVersion: packVersionLabel(next),
    addedClasses,
    removedClasses,
    addedBases,
    removedBases,
    prevClassCount: prevClassKeys.length,
    nextClassCount: nextClassKeys.length,
    prevTierCount: countTiers(prev),
    nextTierCount: countTiers(next),
    prevBaseCount: prevBaseKeys.length,
    nextBaseCount: nextBaseKeys.length,
    weightChanges: allChanges.slice(0, 25),
  };
}

/**
 * Enforces release invariants on a bundled PoE2 mod-pool pack prior to cutover or publishing.
 */
export function validateModPoolPack(pack: BundledModPoolPack): ModPoolValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const classes = pack?.classes ?? {};
  const baseClassByName = pack?.baseClassByName ?? {};
  const classKeys = Object.keys(classes);
  const baseEntries = Object.entries(baseClassByName);

  // 1. Core classes must exist and contain tiers
  for (const coreClass of CORE_POE2_CLASSES) {
    const spec = classes[coreClass];
    if (!spec) {
      errors.push(`Missing core item class "${coreClass}".`);
    } else if (!Array.isArray(spec.tiers) || spec.tiers.length === 0) {
      errors.push(`Core item class "${coreClass}" has 0 tiers.`);
    }
  }

  // 2. Benchmark bases check (warning if renamed or absent)
  for (const baseName of CORE_BENCHMARK_BASES) {
    if (!(baseName in baseClassByName)) {
      warnings.push(`Benchmark base "${baseName}" is missing from baseClassByName.`);
    }
  }

  // 3. Per-class tier invariants (numeric finiteness, non-negativity, duplicate keys)
  let totalTiers = 0;
  let invalidWeightCount = 0;
  let invalidIlvlCount = 0;
  let duplicateKeyCount = 0;
  const invalidWeightSamples: string[] = [];
  const invalidIlvlSamples: string[] = [];
  const duplicateKeySamples: string[] = [];

  for (const itemClass of classKeys.sort((a, b) => a.localeCompare(b))) {
    const spec = classes[itemClass];
    const tiers = Array.isArray(spec?.tiers) ? spec.tiers : [];
    totalTiers += tiers.length;

    if (tiers.length === 0 && !(CORE_POE2_CLASSES as readonly string[]).includes(itemClass)) {
      warnings.push(`Non-core item class "${itemClass}" has 0 tiers.`);
    }

    const seen = new Set<string>();
    for (const tier of tiers) {
      if (typeof tier.weight !== "number" || !Number.isFinite(tier.weight) || tier.weight < 0) {
        invalidWeightCount += 1;
        if (invalidWeightSamples.length < 5) {
          invalidWeightSamples.push(`${itemClass}:${tier.id}=${String(tier.weight)}`);
        }
      }

      if (typeof tier.ilvl !== "number" || !Number.isFinite(tier.ilvl) || tier.ilvl < 0) {
        invalidIlvlCount += 1;
        if (invalidIlvlSamples.length < 5) {
          invalidIlvlSamples.push(`${itemClass}:${tier.id}=${String(tier.ilvl)}`);
        }
      }

      const key = `${itemClass}|${tier.id}|${tier.influence ?? "Base"}`;
      if (seen.has(key)) {
        duplicateKeyCount += 1;
        if (duplicateKeySamples.length < 5) {
          duplicateKeySamples.push(key);
        }
      } else {
        seen.add(key);
      }
    }
  }

  if (invalidWeightCount > 0) {
    errors.push(
      `Found ${invalidWeightCount} tier(s) with NaN, negative, or non-finite weight (samples: ${invalidWeightSamples.join(", ")}).`,
    );
  }
  if (invalidIlvlCount > 0) {
    errors.push(
      `Found ${invalidIlvlCount} tier(s) with NaN, negative, or non-finite ilvl (samples: ${invalidIlvlSamples.join(", ")}).`,
    );
  }
  if (duplicateKeyCount > 0) {
    errors.push(
      `Found ${duplicateKeyCount} duplicate (itemClass, id, influence) key(s) (samples: ${duplicateKeySamples.join(", ")}).`,
    );
  }

  // 4. Base item mapping invariants
  if (baseEntries.length < 100) {
    errors.push(`Expected at least 100 mapped bases in baseClassByName, found ${baseEntries.length}.`);
  }

  const danglingBases: string[] = [];
  for (const [baseName, targetClass] of baseEntries) {
    if (!classes[targetClass]) {
      danglingBases.push(`${baseName} -> ${targetClass}`);
    }
  }
  if (danglingBases.length > 0) {
    const sample = danglingBases.slice(0, 5).join(", ");
    errors.push(
      `Found ${danglingBases.length} base(s) in baseClassByName mapped to missing class(es) (samples: ${sample}).`,
    );
  }

  // 5. PoE2 1.0.0 class and renamed-base coverage reporting
  const sourceVersion = pack?.sourceVersion?.trim() ?? "";
  const is100Pack = sourceVersion.startsWith("1.");
  const coverageSink = is100Pack ? errors : warnings;
  const hasNonEmptyClass = (cls: string): boolean => {
    const spec = classes[cls];
    return Boolean(spec && Array.isArray(spec.tiers) && spec.tiers.length > 0);
  };

  const single100Classes = ["One Hand Swords", "Two Hand Swords", "Daggers", "Traps", "Spears"] as const;
  for (const cls of single100Classes) {
    if (!hasNonEmptyClass(cls)) {
      coverageSink.push(
        is100Pack
          ? `Missing PoE2 1.0.0 item class coverage "${cls}" in sourceVersion "${sourceVersion}".`
          : `Pre-1.0 pack (${sourceVersion || "unknown"}): missing PoE2 1.0.0 item class "${cls}" (expected on Dec 11 cutover).`,
      );
    }
  }

  const shieldSplitGroups: Array<{ label: string; keys: string[] }> = [
    { label: "Tower Shields / Shields (STR)", keys: ["Tower Shields", "Shields (STR)"] },
    { label: "Crest Shields / Shields (STR/INT)", keys: ["Crest Shields", "Shields (STR/INT)"] },
    { label: "Targes / Shields (STR/DEX)", keys: ["Targes", "Shields (STR/DEX)"] },
  ];
  for (const group of shieldSplitGroups) {
    if (!group.keys.some(hasNonEmptyClass)) {
      coverageSink.push(
        is100Pack
          ? `Missing PoE2 1.0.0 shield class coverage "${group.label}" in sourceVersion "${sourceVersion}".`
          : `Pre-1.0 pack (${sourceVersion || "unknown"}): missing PoE2 1.0.0 shield class "${group.label}".`,
      );
    }
  }

  const bladedSpearTarget = baseClassByName["Bladed Spear"];
  if (!bladedSpearTarget || !hasNonEmptyClass(bladedSpearTarget)) {
    coverageSink.push(
      is100Pack
        ? `Missing PoE2 1.0.0 renamed base "Bladed Spear" in baseClassByName for sourceVersion "${sourceVersion}".`
        : `Pre-1.0 pack (${sourceVersion || "unknown"}): base "Bladed Spear" is missing from baseClassByName (legacy "Sword Spear" alias active).`,
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      classes: classKeys.length,
      tiers: totalTiers,
      bases: baseEntries.length,
    },
  };
}

function formatSignedDelta(delta: number): string {
  if (delta > 0) return `+${delta}`;
  return String(delta);
}

function formatPct(pct: number): string {
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(2)}%`;
}

function formatListPreview(items: string[], maxItems = 20): string {
  if (items.length <= maxItems) return items.map((i) => `\`${i}\``).join(", ");
  const shown = items
    .slice(0, maxItems)
    .map((i) => `\`${i}\``)
    .join(", ");
  return `${shown}, and ${items.length - maxItems} more`;
}

/**
 * Renders a concise, PR- and release-note-ready Markdown report for a mod-pool cutover.
 */
export function formatModPoolDiffMarkdown(
  diff: ModPoolDiffSummary,
  validation: ModPoolValidationResult,
): string {
  const lines: string[] = [
    `## PoE2 Mod-Pool Cutover Report (${diff.prevVersion} -> ${diff.nextVersion})`,
    "",
    `**Validation:** ${validation.ok ? "PASS" : "FAIL"} (${validation.errors.length} errors, ${validation.warnings.length} warnings)`,
    "",
    "| Metric | Previous | Next | Delta |",
    "| --- | ---: | ---: | ---: |",
    `| Item Classes | ${diff.prevClassCount} | ${diff.nextClassCount} | ${formatSignedDelta(diff.nextClassCount - diff.prevClassCount)} |`,
    `| Mod Tiers | ${diff.prevTierCount} | ${diff.nextTierCount} | ${formatSignedDelta(diff.nextTierCount - diff.prevTierCount)} |`,
    `| Mapped Bases | ${diff.prevBaseCount} | ${diff.nextBaseCount} | ${formatSignedDelta(diff.nextBaseCount - diff.prevBaseCount)} |`,
  ];

  if (diff.addedClasses.length > 0 || diff.removedClasses.length > 0) {
    lines.push("", "### Class Changes");
    if (diff.addedClasses.length > 0) {
      lines.push(`- **Added (${diff.addedClasses.length}):** ${formatListPreview(diff.addedClasses)}`);
    }
    if (diff.removedClasses.length > 0) {
      lines.push(`- **Removed (${diff.removedClasses.length}):** ${formatListPreview(diff.removedClasses)}`);
    }
  }

  if (diff.addedBases.length > 0 || diff.removedBases.length > 0) {
    lines.push("", "### Base Item Changes");
    if (diff.addedBases.length > 0) {
      lines.push(`- **Added (${diff.addedBases.length}):** ${formatListPreview(diff.addedBases)}`);
    }
    if (diff.removedBases.length > 0) {
      lines.push(`- **Removed (${diff.removedBases.length}):** ${formatListPreview(diff.removedBases)}`);
    }
  }

  if (diff.weightChanges.length > 0) {
    lines.push(
      "",
      `### Top Weight Shifts (${diff.weightChanges.length})`,
      "",
      "| Item Class | Tier ID | Name | Prev Weight | Next Weight | Delta |",
      "| --- | --- | --- | ---: | ---: | ---: |",
    );
    for (const wc of diff.weightChanges) {
      lines.push(
        `| ${wc.itemClass} | \`${wc.tierId}\` | ${wc.name} | ${wc.prevWeight} | ${wc.nextWeight} | ${formatPct(wc.deltaPct)} |`,
      );
    }
  } else {
    lines.push("", "_No tier weight changes detected between versions._");
  }

  if (validation.errors.length > 0) {
    lines.push("", "### Validation Errors");
    for (const err of validation.errors) {
      lines.push(`- ${err}`);
    }
  }

  if (validation.warnings.length > 0) {
    lines.push("", "### Validation Warnings");
    for (const warn of validation.warnings) {
      lines.push(`- ${warn}`);
    }
  }

  return lines.join("\n");
}
