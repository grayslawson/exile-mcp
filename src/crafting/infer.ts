import { ESSENCE_CATALOG_1_0, normalizeEssenceItemClass } from "../data/essences-1.0.js";
import type { AffixSide, ModPoolSpec, ModTierSpec, ParsedPoe2Item } from "../types.js";
import { computeCraftOdds } from "./odds.js";
import { matchModLineToTier, matchesModTemplate } from "./parser.js";
import { resolveBoneForItemClass } from "./sourceAttribution.js";

export interface InferCraftOptions {
  /** Override item level (defaults to `after.ilvl || before.ilvl`). */
  ilvl?: number;
  /** Optional custom prior weights keyed by action label or category. */
  priors?: Partial<Record<string, number>>;
}

export interface InferredCraftHypothesis {
  action: string;
  category:
    | "divine"
    | "transmute"
    | "augment"
    | "regal"
    | "alchemy"
    | "exalt"
    | "annul"
    | "chaos"
    | "essence"
    | "fracture"
    | "desecrate"
    | "omen_of_light"
    | "corrupt"
    | "sanctify";
  likelihood: number;
  prior: number;
  posterior: number;
  valueSpan: number;
  detail: string;
}

export interface CraftDiffSummary {
  rarityFrom: ParsedPoe2Item["rarity"];
  rarityTo: ParsedPoe2Item["rarity"];
  added: string[];
  removed: string[];
  rerolled: Array<{ before: string; after: string; template: string }>;
  unchanged: string[];
  fracturedAdded: string[];
  fracturedViolated: boolean;
  desecratedAdded: string[];
  desecratedRemoved: string[];
  corruptedChanged: boolean;
  sanctifiedChanged: boolean;
}

export interface InferCraftResult {
  diff: CraftDiffSummary;
  hypotheses: InferredCraftHypothesis[];
  topAction: string | null;
  topPosterior: number;
  fracturedImmutabilityViolated: boolean;
  warnings: string[];
}

const ROLL_ANNOTATION_RE = /\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g;
const DOMAIN_TAG_RE =
  /\s*\((?:fractured|desecrated|implicit|crafted|enchant|rune|bonded|corrupted|unscalable|augmented|local)\)/gi;
const NUM_TOKEN_RE = /[+-]?\d+(?:\.\d+)?/g;

function cleanLine(line: string): string {
  return line.replace(ROLL_ANNOTATION_RE, "").replace(DOMAIN_TAG_RE, "").replace(/\s+/g, " ").trim();
}

function templateKey(line: string): string {
  return cleanLine(line).replace(NUM_TOKEN_RE, "#").toLowerCase();
}

function collectExplicitMods(item: ParsedPoe2Item): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...(item.explicits ?? []), ...(item.fracturedMods ?? []), ...(item.desecrated ?? [])]) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = cleanLine(trimmed).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function computeTierRollSpan(tier: ModTierSpec | undefined): number {
  if (!tier?.ranges?.length) return 1;
  let span = 1;
  for (const r of tier.ranges) {
    const lo = typeof r.min === "number" && Number.isFinite(r.min) ? r.min : null;
    const hi = typeof r.max === "number" && Number.isFinite(r.max) ? r.max : null;
    if (lo !== null && hi !== null) {
      const width = Math.max(1, Math.abs(Math.round(hi - lo)) + 1);
      span *= width;
    }
  }
  return Math.max(1, span);
}

function computeSideBreakdown(lines: readonly string[], pool: ModPoolSpec): {
  prefixes: number;
  suffixes: number;
  groups: string[];
} {
  let prefixes = 0;
  let suffixes = 0;
  const groups: string[] = [];
  for (const line of lines) {
    const tier = matchModLineToTier(cleanLine(line), pool.tiers);
    if (!tier) continue;
    if (tier.side === "prefix") prefixes++;
    else suffixes++;
    groups.push(tier.group);
  }
  return { prefixes, suffixes, groups };
}

function buildDiff(before: ParsedPoe2Item, after: ParsedPoe2Item): CraftDiffSummary {
  const bMods = collectExplicitMods(before);
  const aMods = collectExplicitMods(after);

  const bExactRemaining = new Map<string, string[]>();
  for (const l of bMods) {
    const k = cleanLine(l).toLowerCase();
    const arr = bExactRemaining.get(k) ?? [];
    arr.push(l);
    bExactRemaining.set(k, arr);
  }

  const unchanged: string[] = [];
  const aUnmatched: string[] = [];
  for (const l of aMods) {
    const k = cleanLine(l).toLowerCase();
    const arr = bExactRemaining.get(k);
    if (arr && arr.length > 0) {
      arr.shift();
      unchanged.push(l);
    } else {
      aUnmatched.push(l);
    }
  }

  const bUnmatched: string[] = [];
  for (const arr of bExactRemaining.values()) {
    for (const l of arr) bUnmatched.push(l);
  }

  // Pair value-rerolled lines sharing the same normalized template
  const rerolled: Array<{ before: string; after: string; template: string }> = [];
  const bByTemplate = new Map<string, string[]>();
  for (const l of bUnmatched) {
    const tk = templateKey(l);
    const arr = bByTemplate.get(tk) ?? [];
    arr.push(l);
    bByTemplate.set(tk, arr);
  }

  const added: string[] = [];
  for (const l of aUnmatched) {
    const tk = templateKey(l);
    const arr = bByTemplate.get(tk);
    if (arr && arr.length > 0) {
      const prev = arr.shift()!;
      rerolled.push({ before: prev, after: l, template: tk });
    } else {
      added.push(l);
    }
  }
  const removed: string[] = [];
  for (const arr of bByTemplate.values()) {
    for (const l of arr) removed.push(l);
  }

  const bFracSet = new Set((before.fracturedMods ?? []).map((l) => cleanLine(l).toLowerCase()));
  const aFracSet = new Set((after.fracturedMods ?? []).map((l) => cleanLine(l).toLowerCase()));
  const fracturedAdded: string[] = [];
  for (const l of after.fracturedMods ?? []) {
    const k = cleanLine(l).toLowerCase();
    if (!bFracSet.has(k)) fracturedAdded.push(l);
  }
  let fracturedViolated = false;
  for (const k of bFracSet) {
    if (!aFracSet.has(k)) {
      fracturedViolated = true;
      break;
    }
  }

  const bDesSet = new Set((before.desecrated ?? []).map((l) => cleanLine(l).toLowerCase()));
  const aDesSet = new Set((after.desecrated ?? []).map((l) => cleanLine(l).toLowerCase()));
  const desecratedAdded = (after.desecrated ?? []).filter((l) => !bDesSet.has(cleanLine(l).toLowerCase()));
  const desecratedRemoved = (before.desecrated ?? []).filter((l) => !aDesSet.has(cleanLine(l).toLowerCase()));

  return {
    rarityFrom: before.rarity,
    rarityTo: after.rarity,
    added,
    removed,
    rerolled,
    unchanged,
    fracturedAdded,
    fracturedViolated,
    desecratedAdded,
    desecratedRemoved,
    corruptedChanged: !before.corrupted && after.corrupted,
    sanctifiedChanged: !before.sanctified && Boolean(after.sanctified),
  };
}

/**
 * Clean-room Bayesian posterior inference over legal live PoE2 1.0 crafting actions
 * connecting a `before` item snapshot to an `after` item snapshot.
 * Respects fractured immutability, rarity transitions, and value-reroll span dilution.
 */
export function inferCraftMethod(
  before: ParsedPoe2Item,
  after: ParsedPoe2Item,
  pool: ModPoolSpec,
  opts: InferCraftOptions = {},
): InferCraftResult {
  const diff = buildDiff(before, after);
  const warnings: string[] = [];
  const ilvl = opts.ilvl ?? (after.ilvl || before.ilvl || 82);
  const canonicalClass = normalizeEssenceItemClass(pool.itemClass || after.itemClass || before.itemClass || "");

  if (before.corrupted) {
    warnings.push("Before item is already Corrupted; standard PoE2 1.0 crafting actions are illegal on Corrupted items.");
    return {
      diff,
      hypotheses: [],
      topAction: null,
      topPosterior: 0,
      fracturedImmutabilityViolated: diff.fracturedViolated,
      warnings,
    };
  }

  if (diff.fracturedViolated) {
    warnings.push(
      "Fractured immutability violated: a fractured modifier from the before item is missing or altered in the after item. Standard orbs, Essences, Chaos, Annul, and Divine cannot alter fractured modifiers.",
    );
    return {
      diff,
      hypotheses: [],
      topAction: null,
      topPosterior: 0,
      fracturedImmutabilityViolated: true,
      warnings,
    };
  }

  const raw: Array<Omit<InferredCraftHypothesis, "posterior">> = [];
  const addHyp = (
    category: InferredCraftHypothesis["category"],
    action: string,
    likelihood: number,
    valueSpan: number,
    detail: string,
    defaultPrior = 1.0,
  ) => {
    if (!Number.isFinite(likelihood) || likelihood <= 0) return;
    const prior = opts.priors?.[action] ?? opts.priors?.[category] ?? defaultPrior;
    if (!(prior > 0)) return;
    raw.push({
      action,
      category,
      likelihood,
      prior,
      valueSpan: Math.max(1, valueSpan),
      detail,
    });
  };

  const bAll = collectExplicitMods(before);
  const aAll = collectExplicitMods(after);
  const beforeSide = computeSideBreakdown(bAll, pool);
  const maxP = pool.maxPrefixes ?? 3;
  const maxS = pool.maxSuffixes ?? 3;
  const openP = Math.max(0, maxP - beforeSide.prefixes);
  const openS = Math.max(0, maxS - beforeSide.suffixes);

  const bFracSet = new Set((before.fracturedMods ?? []).map((l) => cleanLine(l).toLowerCase()));
  let remP = 0;
  let remS = 0;
  for (const l of bAll) {
    if (bFracSet.has(cleanLine(l).toLowerCase())) continue;
    const t = matchModLineToTier(cleanLine(l), pool.tiers);
    if (!t) continue;
    if (t.side === "prefix") remP++;
    else remS++;
  }

  // Vaal Orb corruption transition
  if (diff.corruptedChanged && diff.added.length === 0 && diff.removed.length === 0 && diff.rerolled.length === 0) {
    addHyp("corrupt", "Vaal Orb", 1.0, 1, "Item transitioned from uncorrupted to Corrupted.");
  }

  // Sanctified transition
  if (diff.sanctifiedChanged && diff.added.length === 0 && diff.removed.length === 0) {
    addHyp("sanctify", "Sanctify", 0.5, 1, "Item gained Sanctified status.");
  }

  // Fracturing Orb (same mods, rare -> rare, 0 -> 1 fractured mod, >= 4 non-Desecrated mods)
  if (
    before.rarity === "rare" &&
    after.rarity === "rare" &&
    !before.fractured &&
    diff.fracturedAdded.length === 1 &&
    diff.added.length === 0 &&
    diff.removed.length === 0 &&
    diff.rerolled.length === 0
  ) {
    const nonDesCount = Math.max(1, bAll.length - (before.desecrated?.length ?? 0));
    if (nonDesCount >= 4) {
      addHyp(
        "fracture",
        "Fracturing Orb",
        1 / nonDesCount,
        1,
        `Fractured 1 of ${nonDesCount} eligible non-Desecrated modifiers.`,
      );
    }
  }

  // Divine Orb (same rarity, same mod templates, no adds/removes, at least 1 numeric reroll)
  if (
    before.rarity === after.rarity &&
    diff.added.length === 0 &&
    diff.removed.length === 0 &&
    diff.fracturedAdded.length === 0 &&
    diff.rerolled.length > 0 &&
    !diff.corruptedChanged
  ) {
    // Check that no fractured mod was rerolled
    const rerolledFractured = diff.rerolled.some((r) => bFracSet.has(cleanLine(r.before).toLowerCase()));
    if (!rerolledFractured) {
      let totalSpan = 1;
      for (const l of aAll) {
        if (bFracSet.has(cleanLine(l).toLowerCase())) continue;
        const t = matchModLineToTier(cleanLine(l), pool.tiers);
        totalSpan *= computeTierRollSpan(t);
      }
      addHyp(
        "divine",
        "Divine Orb",
        1 / totalSpan,
        totalSpan,
        `Rerolled numeric values across ${diff.rerolled.length} modifier(s) with total value span ${totalSpan}.`,
      );
    }
  }

  // Helper to evaluate tier-matched mod odds + value-reroll span dilution
  const scoreModOdds = (
    targetLine: string,
    lever: string,
    extra: Parameters<typeof computeCraftOdds>[0] extends infer T ? Partial<T> : never,
  ): { prob: number; span: number; tier: ModTierSpec | undefined } => {
    const tier = matchModLineToTier(cleanLine(targetLine), pool.tiers);
    const targetQuery = tier ? tier.text : cleanLine(targetLine);
    const res = computeCraftOdds({
      pool,
      ilvl,
      target: targetQuery,
      lever,
      existingGroups: beforeSide.groups,
      openPrefixes: openP,
      openSuffixes: openS,
      minTier: tier?.tier,
      skipWarnings: true,
      ...extra,
    });
    const span = computeTierRollSpan(tier);
    return { prob: res.hitProbability / span, span, tier };
  };

  // Orb of Transmutation (normal -> magic, +1 mod)
  if (diff.rarityFrom === "normal" && diff.rarityTo === "magic" && diff.added.length === 1 && diff.removed.length === 0) {
    const addedLine = diff.added[0]!;
    for (const [label, lever, minLvl] of [
      ["Orb of Transmutation", "transmute", 0],
      ["Greater Orb of Transmutation", "greater_transmute", 44],
      ["Perfect Orb of Transmutation", "perfect_transmute", 70],
    ] as const) {
      const { prob, span, tier } = scoreModOdds(addedLine, lever, { openPrefixes: maxP, openSuffixes: maxS });
      if (tier && tier.ilvl < minLvl) continue;
      addHyp("transmute", label, prob, span, `Upgraded Normal to Magic rolling ${cleanLine(addedLine)}.`);
    }
  }

  // Orb of Augmentation (magic -> magic, +1 mod)
  if (diff.rarityFrom === "magic" && diff.rarityTo === "magic" && diff.added.length === 1 && diff.removed.length === 0) {
    const addedLine = diff.added[0]!;
    for (const [label, lever, minLvl] of [
      ["Orb of Augmentation", "augment", 0],
      ["Greater Orb of Augmentation", "greater_augment", 44],
      ["Perfect Orb of Augmentation", "perfect_augment", 70],
    ] as const) {
      const { prob, span, tier } = scoreModOdds(addedLine, lever, { openPrefixes: Math.max(0, 1 - beforeSide.prefixes), openSuffixes: Math.max(0, 1 - beforeSide.suffixes) });
      if (tier && tier.ilvl < minLvl) continue;
      addHyp("augment", label, prob, span, `Added second Magic modifier ${cleanLine(addedLine)}.`);
    }
  }

  // Regal Orb (magic -> rare, +1 mod) + magic_to_rare Essences
  if (diff.rarityFrom === "magic" && diff.rarityTo === "rare" && diff.added.length === 1 && diff.removed.length === 0) {
    const addedLine = diff.added[0]!;
    for (const [label, lever, minLvl] of [
      ["Regal Orb", "regal", 0],
      ["Greater Regal Orb", "greater_regal", 35],
      ["Perfect Regal Orb", "perfect_regal", 50],
    ] as const) {
      const { prob, span, tier } = scoreModOdds(addedLine, lever, {});
      if (tier && tier.ilvl < minLvl) continue;
      addHyp("regal", label, prob, span, `Upgraded Magic to Rare rolling ${cleanLine(addedLine)}.`);
    }
    for (const essence of ESSENCE_CATALOG_1_0) {
      if (essence.mechanism !== "magic_to_rare") continue;
      const rule = essence.rules.find((r) => r.allowedClasses.includes(canonicalClass));
      if (!rule) continue;
      if (matchesModTemplate(cleanLine(addedLine), rule.templateText) || matchesModTemplate(cleanLine(addedLine), rule.modText)) {
        const span = Math.max(1, Math.round(rule.maxRoll - rule.minRoll) + 1);
        addHyp(
          "essence",
          essence.name,
          1 / span,
          span,
          `Deterministic Magic-to-Rare upgrade guaranteeing "${rule.modText}" (roll span ${span}).`,
          0.9,
        );
      }
    }
  }

  // Orb of Alchemy (normal -> rare, >= 3 mods added)
  if (diff.rarityFrom === "normal" && diff.rarityTo === "rare" && diff.added.length >= 3 && diff.removed.length === 0) {
    let prodSpan = 1;
    let combinedProb = 1;
    for (const line of diff.added) {
      const { prob, span } = scoreModOdds(line, "alchemy", { openPrefixes: maxP, openSuffixes: maxS });
      combinedProb *= Math.max(1e-9, prob);
      prodSpan *= span;
    }
    addHyp("alchemy", "Orb of Alchemy", combinedProb, prodSpan, `Upgraded Normal to Rare with ${diff.added.length} modifiers.`);
  }

  // Exalted Orb (rare -> rare, +1 mod, 0 removed)
  if (diff.rarityFrom === "rare" && diff.rarityTo === "rare" && diff.added.length === 1 && diff.removed.length === 0 && diff.desecratedAdded.length === 0) {
    const addedLine = diff.added[0]!;
    const addedTier = matchModLineToTier(cleanLine(addedLine), pool.tiers);
    const addedSide: AffixSide | undefined = addedTier?.side;
    for (const [label, lever, minLvl] of [
      ["Exalted Orb", "exalt", 0],
      ["Greater Exalted Orb", "greater_exalt", 35],
      ["Perfect Exalted Orb", "perfect_exalt", 50],
    ] as const) {
      if (addedTier && addedTier.ilvl < minLvl) continue;
      const { prob, span } = scoreModOdds(addedLine, lever, {});
      addHyp("exalt", label, prob, span, `Added modifier ${cleanLine(addedLine)}.`);
      if (addedSide === "prefix") {
        const sRes = scoreModOdds(addedLine, lever, { omen: "omen_of_sinistral_exaltation" });
        addHyp("exalt", `Omen of Sinistral Exaltation + ${label}`, sRes.prob, sRes.span, `Prefix-locked add of ${cleanLine(addedLine)}.`, 0.4);
      } else if (addedSide === "suffix") {
        const dRes = scoreModOdds(addedLine, lever, { omen: "omen_of_dextral_exaltation" });
        addHyp("exalt", `Omen of Dextral Exaltation + ${label}`, dRes.prob, dRes.span, `Suffix-locked add of ${cleanLine(addedLine)}.`, 0.4);
      }
    }
  }

  // Omen of Greater Exaltation (rare -> rare, +2 mods, 0 removed)
  if (diff.rarityFrom === "rare" && diff.rarityTo === "rare" && diff.added.length === 2 && diff.removed.length === 0) {
    let prodProb = 1;
    let prodSpan = 1;
    for (const line of diff.added) {
      const { prob, span } = scoreModOdds(line, "exalt", {});
      prodProb *= Math.max(1e-9, prob);
      prodSpan *= span;
    }
    addHyp(
      "exalt",
      "Omen of Greater Exaltation + Exalted Orb",
      prodProb,
      prodSpan,
      `Added 2 modifiers simultaneously (${diff.added.map(cleanLine).join(", ")}).`,
    );
  }

  // Orb of Annulment / Omen of Light (0 added, 1 removed)
  if (diff.added.length === 0 && diff.removed.length === 1) {
    const removedLine = diff.removed[0]!;
    if (diff.desecratedRemoved.length === 1) {
      addHyp("omen_of_light", "Omen of Light + Orb of Annulment", 1.0, 1, `Targeted removal of Desecrated modifier ${cleanLine(removedLine)}.`);
    }
    const remTotal = Math.max(1, remP + remS);
    addHyp("annul", "Orb of Annulment", 1 / remTotal, 1, `Removed 1 of ${remTotal} removable modifier(s): ${cleanLine(removedLine)}.`);
    const remTier = matchModLineToTier(cleanLine(removedLine), pool.tiers);
    if (remTier?.side === "prefix" && remP > 0) {
      addHyp("annul", "Omen of Sinistral Annulment + Orb of Annulment", 1 / remP, 1, `Prefix-targeted removal of ${cleanLine(removedLine)}.`, 0.4);
    } else if (remTier?.side === "suffix" && remS > 0) {
      addHyp("annul", "Omen of Dextral Annulment + Orb of Annulment", 1 / remS, 1, `Suffix-targeted removal of ${cleanLine(removedLine)}.`, 0.4);
    }
  }

  // Chaos Orb (-1, +1) + rare_replace / rare_replace_fractured Essences
  if (diff.rarityFrom === "rare" && diff.rarityTo === "rare" && diff.added.length === 1 && diff.removed.length === 1) {
    const addedLine = diff.added[0]!;
    const removedLine = diff.removed[0]!;
    const remTotal = Math.max(1, remP + remS);
    const addedTier = matchModLineToTier(cleanLine(addedLine), pool.tiers);

    // Essences that replace a random modifier on a Rare
    for (const essence of ESSENCE_CATALOG_1_0) {
      const isFracEss = essence.mechanism === "rare_replace_fractured";
      if (essence.mechanism !== "rare_replace" && !isFracEss) continue;
      if (isFracEss && diff.fracturedAdded.length !== 1) continue;
      if (!isFracEss && diff.fracturedAdded.length > 0) continue;
      const rule = essence.rules.find((r) => r.allowedClasses.includes(canonicalClass));
      if (!rule) continue;
      if (matchesModTemplate(cleanLine(addedLine), rule.templateText) || matchesModTemplate(cleanLine(addedLine), rule.modText)) {
        const span = Math.max(1, Math.round(rule.maxRoll - rule.minRoll) + 1);
        addHyp(
          "essence",
          essence.name,
          (1 / remTotal) * (1 / span),
          span,
          `Replaced ${cleanLine(removedLine)} with deterministic ${isFracEss ? "Fractured " : ""}"${rule.modText}" (roll span ${span}).`,
          0.9,
        );
      }
    }

    // Standard / Greater / Perfect Chaos Orb (only if no new fracture was added)
    if (diff.fracturedAdded.length === 0) {
      for (const [label, lever, minLvl] of [
        ["Chaos Orb", "chaos", 0],
        ["Greater Chaos Orb", "greater_chaos", 35],
        ["Perfect Chaos Orb", "perfect_chaos", 50],
      ] as const) {
        if (addedTier && addedTier.ilvl < minLvl) continue;
        const { prob, span } = scoreModOdds(addedLine, lever, {
          removablePrefixes: remP,
          removableSuffixes: remS,
          usedPrefixes: beforeSide.prefixes,
          usedSuffixes: beforeSide.suffixes,
          maxPrefixes: maxP,
          maxSuffixes: maxS,
        });
        addHyp(
          "chaos",
          label,
          prob / remTotal,
          span,
          `Two-step Chaos removal of ${cleanLine(removedLine)} + roll of ${cleanLine(addedLine)} (value span ${span}).`,
        );
      }
    }
  }

  // Abyssal Bone Desecrate (+1 Desecrated mod)
  if (diff.desecratedAdded.length === 1 && diff.removed.length === 0) {
    const addedDes = diff.desecratedAdded[0]!;
    const bone = resolveBoneForItemClass(after.itemClass || before.itemClass || pool.itemClass);
    const preservedName = bone?.preserved ?? "Preserved Bone";
    const ancientName = bone?.ancient ?? "Ancient Bone";
    const pres = scoreModOdds(addedDes, preservedName, {});
    addHyp("desecrate", preservedName, pres.prob, pres.span, `Desecrated reveal of ${cleanLine(addedDes)}.`);
    if (!pres.tier || pres.tier.ilvl >= 40) {
      const anc = scoreModOdds(addedDes, ancientName, {});
      addHyp("desecrate", ancientName, anc.prob, anc.span, `Desecrated reveal (minModLevel 40) of ${cleanLine(addedDes)}.`, 0.7);
    }
  }

  const totalMass = raw.reduce((s, h) => s + h.likelihood * h.prior, 0);
  const hypotheses: InferredCraftHypothesis[] = raw
    .map((h) => ({
      ...h,
      posterior: totalMass > 0 ? (h.likelihood * h.prior) / totalMass : 0,
    }))
    .sort((a, b) => b.posterior - a.posterior || b.likelihood - a.likelihood);

  const top = hypotheses[0] ?? null;
  return {
    diff,
    hypotheses,
    topAction: top?.action ?? null,
    topPosterior: top?.posterior ?? 0,
    fracturedImmutabilityViolated: false,
    warnings,
  };
}
