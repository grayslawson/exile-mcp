import type { AffixSide, CraftPrices, MidCraftResult, ModPoolSpec, ModTierSpec } from "../types.js";
import { findMatchingBloodvials, findMatchingForgemarks } from "../data/conquerors-1.0.js";
import { findMatchingEssences } from "../data/essences-1.0.js";
import {
  collectPoe2100CraftWarnings,
  computeCraftOdds,
  findBestCatalystForTarget,
  matchesTargetMod,
  resolveCatalystSpec,
} from "./odds.js";
import { matchModLineToTier, parsePoe2Item } from "./parser.js";
import { mergeCraftPrices } from "./ssp.js";

function inferSideHeuristic(line: string, itemClass?: string): AffixSide | null {
  const l = line.toLowerCase();
  const isCasterBase = /\b(?:wand|wands|staff|staves|focus|foci)\b/i.test(itemClass ?? "");
  if (isCasterBase && /level of all .*spell skills?/i.test(l)) {
    return "prefix";
  }
  // Strongly suffix lines in PoE2
  if (
    /resistance|strength|dexterity|intelligence|all attributes|attack speed|cast speed|critical|accuracy|life regeneration|mana regeneration|reduced attribute|stun threshold|skill speed|light radius|rarity of items|level of all .* skills/.test(
      l,
    )
  ) {
    return "suffix";
  }
  // Strongly prefix lines in PoE2
  if (
    /maximum life|maximum mana|maximum energy shield|movement speed|to spirit|adds \d+ to \d+ .* damage|increased physical damage|increased spell damage|increased elemental damage|more (?:spell|fire|cold|lightning|chaos|(?:spell )?physical) damage|increased global defences|increased global armour|increased armour|increased evasion|increased energy shield|\+\d+ to armour|\+\d+ to evasion/.test(
      l,
    )
  ) {
    return "prefix";
  }
  return null;
}

export interface ClassifiedModEntry {
  line: string;
  side: AffixSide;
  tier: number | null;
  ilvl: number | null;
  is_keeper: boolean;
  fractured: boolean;
  desecrated: boolean;
}

export interface MidCraftResultWithClassifiedMods extends MidCraftResult {
  classified_mods: ClassifiedModEntry[];
  provenance: string;
}

interface AnalyzedAffix {
  line: string;
  side: AffixSide;
  tier: ModTierSpec | null;
  ilvl: number | null;
  isFractured: boolean;
  isDesecrated: boolean;
  isKeeper: boolean;
  keeperReason?: "target" | "fractured" | "explicit_keep" | "auto_high_value";
  groupId?: number;
}

function matchesAffixPattern(a: AnalyzedAffix, pattern: string): boolean {
  if (a.line.toLowerCase().trim() === pattern.toLowerCase().trim()) return true;
  if (a.tier) {
    if (matchesTargetMod(a.tier, pattern)) return true;
    // Handle catalysed rolls whose numeric value exceeds un-catalysed tier.ranges max:
    // if the text template matches and the rolled number on the item line satisfies the pattern's numeric threshold, accept it.
    if (matchesTargetMod(a.tier, pattern, { ignoreMinNumeric: true })) {
      const patNums = pattern.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
      const lineNums = a.line.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
      if (patNums.length > 0 && lineNums.length > 0 && Math.max(...lineNums) >= Math.max(...patNums)) {
        return true;
      }
    }
    // Authoritative tier matched; do not allow fuzzy substring fallback to confuse e.g. "% phys" with "flat phys"
    return false;
  }
  const tokens = pattern
    .toLowerCase()
    .replace(/^t\d+(?:-t?\d+)?\s+/i, "")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !/^(all|the|and|with|for)$/i.test(w));
  return tokens.length > 0 && tokens.every((w) => a.line.toLowerCase().includes(w));
}

function isAutoHighValueKeeper(a: AnalyzedAffix): boolean {
  const lineLower = a.line.toLowerCase();

  // +N to Level of all ... Skills (e.g. +3 Projectile/Spell/Minion/Melee Skills on Amulets, +5/+7 on Staves/Wands)
  if (/\+\d+\s+to\s+level\s+of\s+all\b.*\bskills?\b/i.test(lineLower)) {
    if (a.tier) return a.tier.tier <= 2;
    const m = lineLower.match(/\+(\d+)/);
    return m != null && Number(m[1]) >= 2;
  }

  // High-tier Spirit (+40+ or T1-T2) — protect even when Desecrated (e.g. +50 to Spirit (desecrated))
  if (/\+\d+\s+to\s+spirit\b/i.test(lineLower)) {
    if (a.tier) return a.tier.tier <= 2;
    const m = lineLower.match(/\+(\d+)/);
    return m != null && Number(m[1]) >= 40;
  }

  // T1 Movement Speed
  if (/movement speed/i.test(lineLower)) {
    if (a.tier) return a.tier.tier === 1;
    const m = lineLower.match(/(\d+)%/);
    return m != null && Number(m[1]) >= 30;
  }

  // T1 endgame chase mods (ilvl >= 50) for non-desecrated (or non-Abyss Base) high-value rolls
  if (!a.isDesecrated && a.tier && a.tier.tier === 1 && a.tier.ilvl >= 50) {
    if (
      /all elemental resistances|chaos resistance|critical hit chance|critical.*damage bonus|attack speed|cast speed|maximum life|maximum energy shield|increased physical damage|increased spell damage/i.test(
        lineLower,
      )
    ) {
      return true;
    }
  }

  return false;
}

export interface AdviseMidCraftInput {
  item_text: string;
  pool: ModPoolSpec;
  targets: string[];
  keep?: string[];
  catalyst?: string | null;
  quality?: number;
  buy_exalted?: number | null;
  max_budget?: number | null;
  ssf?: boolean;
  prices?: CraftPrices | Record<string, number>;
}

interface ScoredAlternative {
  action: string;
  hit_prob: number;
  cost_exalted: number;
  risk: string;
  slotSide?: AffixSide | "both";
  brickProb?: number;
}

/**
 * Mid-craft Ctrl+C / Ctrl+Alt+C advisor: parses a pasted normal/magic/rare PoE2 item,
 * determines exact open prefix/suffix slots, identifies keepers and the exact Omen of Whittling target,
 * evaluates collateral-safe endgame moves (Catalysing Exaltation, Perfect Exalt, Sinistral/Dextral Exaltation,
 * Omen of Light on junk Desecrated mods, 1.0.0 4-fracturable-mod rule (Desecrated mods cannot be fractured), side-targeted Annulment),
 * and computes honest finite-slot EV & sunk-cost bailout.
 */
export function adviseMidCraft(input: AdviseMidCraftInput): MidCraftResultWithClassifiedMods {
  const MIDCRAFT_PROVENANCE = "exile-mcp mid-craft advisor (community-estimate mod weights)";
  const { resolved: prices } = mergeCraftPrices(input.prices);
  const hasPriceOverride = Boolean(input.prices && Object.keys(input.prices).length > 0);
  const item = parsePoe2Item(input.item_text);
  let maxP = input.pool.maxPrefixes ?? 3;
  let maxS = input.pool.maxSuffixes ?? 3;
  let prefixCapDelta = 0;
  let suffixCapDelta = 0;
  let sawSuffixCapMod = false;
  const capModifierLines = [
    ...item.implicits,
    ...(item.runes ?? []),
    ...item.explicits,
    ...item.desecrated,
  ];
  for (const line of capModifierLines) {
    const sufM = line.match(/^\s*([+-]\d+)\s+Suffix\s+Modifiers?\s+allowed/i);
    if (sufM) {
      const delta = Number(sufM[1]);
      suffixCapDelta += delta;
      maxS = Math.max(0, maxS + delta);
      sawSuffixCapMod = true;
    }
    const preM = line.match(/^\s*([+-]\d+)\s+Prefix\s+Modifiers?\s+allowed/i);
    if (preM) {
      const delta = Number(preM[1]);
      prefixCapDelta += delta;
      maxP = Math.max(0, maxP + delta);
    }
  }
  if (!sawSuffixCapMod && item.implicits.length === 0 && /\bdistorted\s+amulet\b/i.test(item.baseType)) {
    suffixCapDelta -= 1;
    maxS = Math.max(0, maxS - 1);
  }

  const fracturedSet = new Set((item.fracturedMods ?? []).map((m) => m.toLowerCase()));
  const desecratedSet = new Set(item.desecrated.map((m) => m.toLowerCase()));

  let usedP = 0;
  let usedS = 0;
  const countedGroupIds = new Set<number>();
  const existingGroups: string[] = [];
  const analyzed: AnalyzedAffix[] = [];
  const allAffixLines = [...item.explicits, ...item.desecrated];

  for (const line of allAffixLines) {
    const matched = matchModLineToTier(line, input.pool.tiers) ?? null;
    const hint = item.affixHints?.[line];
    const groupId = item.affixGroupIds?.[line];
    const isDuplicateHybridLine = groupId != null && countedGroupIds.has(groupId);
    if (groupId != null) countedGroupIds.add(groupId);

    let side: AffixSide;
    if (hint?.side) {
      side = hint.side;
    } else if (matched) {
      side = matched.side;
    } else {
      const heuristic = inferSideHeuristic(line, item.itemClass ?? input.pool.itemClass);
      if (heuristic === "prefix" && usedP < maxP) side = "prefix";
      else if (heuristic === "suffix" && usedS < maxS) side = "suffix";
      else if (usedP <= usedS && usedP < maxP) side = "prefix";
      else if (usedS < maxS) side = "suffix";
      else side = "prefix";
    }

    if (matched) existingGroups.push(matched.group);
    if (!isDuplicateHybridLine) {
      if (side === "prefix") usedP++;
      else usedS++;
    }

    analyzed.push({
      line,
      side,
      tier: matched,
      ilvl: matched?.ilvl ?? null,
      isFractured: fracturedSet.has(line.toLowerCase()),
      isDesecrated: desecratedSet.has(line.toLowerCase()),
      isKeeper: false,
      ...(groupId != null ? { groupId } : {}),
    });
  }

  const effMaxP = item.rarity === "magic" ? Math.max(0, Math.min(1, 1 + prefixCapDelta)) : maxP;
  const effMaxS = item.rarity === "magic" ? Math.max(0, Math.min(1, 1 + suffixCapDelta)) : maxS;
  const open_prefixes = Math.max(0, effMaxP - usedP);
  const open_suffixes = Math.max(0, effMaxS - usedS);
  const rareOpenP = Math.max(0, maxP - usedP);
  const rareOpenS = Math.max(0, maxS - usedS);

  const matched_targets: string[] = [];
  const missing_targets: string[] = [];
  for (const target of input.targets) {
    const hitAffix = analyzed.find((a) => matchesAffixPattern(a, target));
    if (hitAffix) {
      hitAffix.isKeeper = true;
      hitAffix.keeperReason = "target";
      matched_targets.push(target);
    } else {
      missing_targets.push(target);
    }
  }

  // Mark explicit `keep` patterns as keepers
  if (input.keep && input.keep.length > 0) {
    for (const keepPattern of input.keep) {
      for (const a of analyzed) {
        if (!a.isKeeper && matchesAffixPattern(a, keepPattern)) {
          a.isKeeper = true;
          a.keeperReason = "explicit_keep";
        }
      }
    }
  }

  // Treat fractured mods and innate high-value endgame mods (+Skills, Spirit, T1 chase mods) as keepers
  const autoProtectedKeepers: AnalyzedAffix[] = [];
  for (const a of analyzed) {
    if (a.isFractured) {
      a.isKeeper = true;
      if (!a.keeperReason) a.keeperReason = "fractured";
    } else if (!a.isKeeper && isAutoHighValueKeeper(a)) {
      a.isKeeper = true;
      a.keeperReason = "auto_high_value";
      autoProtectedKeepers.push(a);
    }
  }

  // Determine exact Omen of Whittling target (lowest required mod ilvl among non-fractured mods)
  const whittlable = analyzed
    .filter((a) => !a.isFractured && a.ilvl != null)
    .sort((a, b) => (a.ilvl ?? 999) - (b.ilvl ?? 999));
  const whittlingCandidate = whittlable[0] ?? null;
  const whittling_target = whittlingCandidate
    ? {
        line: whittlingCandidate.line,
        ilvl: whittlingCandidate.ilvl!,
        side: whittlingCandidate.side,
        is_keeper: whittlingCandidate.isKeeper,
      }
    : null;

  const classified_mods: ClassifiedModEntry[] = analyzed.map((a) => ({
    line: a.line,
    side: a.side,
    tier: a.tier?.tier ?? item.affixHints?.[a.line]?.tier ?? null,
    ilvl: a.ilvl,
    is_keeper: a.isKeeper,
    fractured: a.isFractured,
    desecrated: a.isDesecrated,
  }));

  const strategic_notes: string[] = [];
  const effectiveQualityForNotes =
    input.quality != null && Number.isFinite(input.quality)
      ? input.quality
      : item.quality > 0
        ? item.quality
        : undefined;
  strategic_notes.push(
    ...collectPoe2100CraftWarnings({
      itemClass: item.itemClass ?? input.pool.itemClass,
      poolItemClass: input.pool.itemClass,
      baseType: item.baseType,
      targets: input.targets,
      existingLines: allAffixLines,
      quality: effectiveQualityForNotes,
      matchedTiers: analyzed.map((a) => a.tier).filter((t): t is ModTierSpec => t !== null),
    }),
  );

  if (item.corrupted || item.sanctified || item.mirrored) {
    const lockReason = item.sanctified
      ? "Item is Sanctified"
      : item.mirrored
        ? "Item is Mirrored"
        : "Item is Corrupted";
    return {
      item,
      open_prefixes,
      open_suffixes,
      rare_open_prefixes: rareOpenP,
      rare_open_suffixes: rareOpenS,
      matched_targets,
      missing_targets,
      recommended_action: `${lockReason} — cannot modify further. Sell as-is or restart on a fresh base.`,
      collateral_risk: "None (locked)",
      next_step_hit_prob: 0,
      expected_remaining_exalted: 0,
      bailout_exalted: input.ssf ? null : (input.buy_exalted ?? null),
      whittling_target,
      classified_mods,
      strategic_notes,
      alternatives: [],
      provenance: MIDCRAFT_PROVENANCE,
    };
  }

  if (missing_targets.length === 0) {
    return {
      item,
      open_prefixes,
      open_suffixes,
      rare_open_prefixes: rareOpenP,
      rare_open_suffixes: rareOpenS,
      matched_targets,
      missing_targets,
      recommended_action:
        "All target mods hit! Stop crafting, finish Quality (20% standard, 40% Breach Ring, up to 50% hard cap with Essence of the Breach) & socket optimal Runes/Soul Cores.",
      collateral_risk: "None",
      next_step_hit_prob: 1,
      expected_remaining_exalted: 0,
      bailout_exalted: input.ssf ? null : (input.buy_exalted ?? null),
      whittling_target,
      classified_mods,
      strategic_notes,
      alternatives: [],
      provenance: MIDCRAFT_PROVENANCE,
    };
  }

  if (item.fracturedMods && item.fracturedMods.length > 0) {
    strategic_notes.push(
      `Fractured mod(s) locked safely from Chaos Orbs, Annulment, and Whittling: ${item.fracturedMods.join("; ")}.`,
    );
  }
  if (autoProtectedKeepers.length > 0) {
    strategic_notes.push(
      `Auto-protected high-value keeper(s): ${autoProtectedKeepers
        .map((k) => `"${k.line}"${k.ilvl != null ? ` (mod ilvl ${k.ilvl})` : ""}`)
        .join("; ")}. Pass keep: [...] to override or add explicit keepers.`,
    );
  }
  if (whittling_target) {
    strategic_notes.push(
      whittling_target.is_keeper
        ? `WARNING: Omen of Whittling currently targets KEEPER mod "${whittling_target.line}" (mod ilvl ${whittling_target.ilvl})! Do NOT use Whittling — even after adding a junk mod, Whittling ONLY hits the junk if that junk mod's required ilvl is strictly < ${whittling_target.ilvl} (otherwise Whittling deletes "${whittling_target.line}").`
        : `Omen of Whittling safely targets non-keeper "${whittling_target.line}" (lowest mod ilvl ${whittling_target.ilvl}).`,
    );
    if (whittling_target.is_keeper) {
      const higherIlvlNonKeepers = analyzed.filter(
        (a) => !a.isKeeper && !a.isFractured && a.ilvl != null && a.ilvl >= whittling_target.ilvl,
      );
      if (higherIlvlNonKeepers.length > 0) {
        strategic_notes.push(
          `Whittling Trap: Non-keeper mod(s) ${higherIlvlNonKeepers
            .map((j) => `"${j.line}" (mod ilvl ${j.ilvl})`)
            .join(", ")} have mod ilvl >= ${whittling_target.ilvl}, so Omen of Whittling would remove keeper "${whittling_target.line}" (mod ilvl ${whittling_target.ilvl}) instead.`,
        );
      }
    }
  }

  const nextTarget = missing_targets[0]!;
  const itemClassForEssence = item.itemClass ?? input.pool.itemClass;
  const isJewelry = /ring|amulet|belt/i.test(input.pool.itemClass);

  // Collapse hybrid multi-line mods sharing one groupId into single affix slots for slot-level counts.
  interface SlotAffix {
    side: AffixSide;
    isFractured: boolean;
    isDesecrated: boolean;
    isKeeper: boolean;
  }
  const slotMap = new Map<string, SlotAffix>();
  analyzed.forEach((a, idx) => {
    const key = a.groupId != null ? `g:${a.groupId}` : `i:${idx}`;
    const prev = slotMap.get(key);
    if (prev) {
      prev.isFractured = prev.isFractured || a.isFractured;
      prev.isDesecrated = prev.isDesecrated || a.isDesecrated;
      prev.isKeeper = prev.isKeeper || a.isKeeper;
    } else {
      slotMap.set(key, {
        side: a.side,
        isFractured: a.isFractured,
        isDesecrated: a.isDesecrated,
        isKeeper: a.isKeeper,
      });
    }
  });
  const uniqueSlots = [...slotMap.values()];
  const totalKeepers = uniqueSlots.filter((a) => a.isKeeper).length;
  const hasValuableKeepers = totalKeepers >= 1 || item.fractured;
  const junkDesecrated = analyzed.filter((a) => a.isDesecrated && !a.isKeeper);
  const nonFracturedP = uniqueSlots.filter((a) => a.side === "prefix" && !a.isFractured);
  const nonFracturedS = uniqueSlots.filter((a) => a.side === "suffix" && !a.isFractured);
  const junkP = nonFracturedP.filter((a) => !a.isKeeper);
  const junkS = nonFracturedS.filter((a) => !a.isKeeper);
  const removableTotal = nonFracturedP.length + nonFracturedS.length;

  if (item.rarity === "magic" && (rareOpenP > open_prefixes || rareOpenS > open_suffixes)) {
    strategic_notes.push(
      `Magic Slot Capacity: At Magic cap (${usedP}P/${usedS}S used, ${open_prefixes}P/${open_suffixes}S open on Magic); upgrading to Rare via Regal Orb or Essence opens ${rareOpenP}P/${rareOpenS}S Rare slots (${maxP}P/${maxS}S cap).`,
    );
  }

  // Track crafted modifiers & Astrid's Creativity (not socket-bound: allows 2nd crafted mod then overwrite with combat rune)
  const usedCrafted = item.craftedMods?.length ?? 0;
  const hasAstridCreativity = [...(item.runes ?? []), ...item.explicits].some(
    (l) => /can have 1 additional crafted modifier/i.test(l) || /astrid/i.test(l),
  );
  if (!item.corrupted && !item.sanctified && !item.mirrored) {
    if (hasAstridCreativity) {
      strategic_notes.push(
        `Astrid's Creativity active (${usedCrafted}/2 crafted mods): Astrid's Creativity is NOT socket-bound — once your 2nd crafted modifier is applied, you can overwrite Astrid's Creativity with a combat Rune/Soul Core.`,
      );
    } else if (usedCrafted >= 1 && item.sockets > 0) {
      strategic_notes.push(
        `Crafted Mod Slot (${usedCrafted} crafted mod present): Socketing Astrid's Creativity temporarily allows a 2nd crafted modifier, then can be overwritten with a combat Rune/Soul Core.`,
      );
    }
  }

  // Unfractured rare with 1-2 keepers & <= 3 non-desecrated mods: state the PoE2 1.0.0 Fracturing Orb rule
  const fracturableModCount = uniqueSlots.filter((a) => !a.isDesecrated && !a.isFractured).length;
  if (item.rarity === "rare" && !item.fractured && totalKeepers >= 1 && fracturableModCount <= 3) {
    strategic_notes.push(
      "Fracture Lock Rule (PoE2 1.0.0): Fracturing Orbs now require at least 4 fracturable (non-Desecrated) modifiers — Desecrated mods (revealed or unrevealed) cannot be fractured and do NOT count toward the 4-mod minimum, so the pre-1.0 1-in-3 unrevealed-Desecrate trick no longer works (expect 1-in-4 / 25% at 4 fracturable mods).",
    );
  }
  if (item.rarity === "rare" && !item.fractured && item.desecrated.length > 0) {
    strategic_notes.push(
      "Desecrated Fracture Guard: Desecrated modifiers cannot be fractured at Varric's Reforging Bench or by a Fracturing Orb.",
    );
  }

  const explicitCatalystRaw = input.catalyst ?? item.catalystType ?? null;
  const explicitCatalyst = resolveCatalystSpec(explicitCatalystRaw);
  const effectiveCatalystQuality =
    input.quality != null && Number.isFinite(input.quality)
      ? Math.max(0, Math.min(50, input.quality))
      : item.catalystType && item.quality > 0
        ? Math.min(50, item.quality)
        : 20;

  let addedSpecificCatalystTip = false;
  if (input.ssf) {
    strategic_notes.push(
      "SSF Mode: Trade-league buyout bailouts disabled. Prioritize farmable Greater/Perfect orbs, Essences, Expedition Recombinator, and Desecration over rare Ritual Omens.",
    );
  }

  const alternatives: ScoredAlternative[] = [];

  if (item.rarity === "normal") {
    const transmute = computeCraftOdds({
      pool: input.pool,
      ilvl: item.ilvl,
      target: nextTarget,
      lever: "transmute",
      existingGroups,
      openPrefixes: 1,
      openSuffixes: 1,
    });
    alternatives.push({
      action: "Orb of Transmutation (upgrade Normal to Magic)",
      hit_prob: transmute.hitProbability,
      cost_exalted: 0.2,
      risk: "Zero (fresh normal base)",
    });

    const alchSingle = computeCraftOdds({
      pool: input.pool,
      ilvl: item.ilvl,
      target: nextTarget,
      lever: "alchemy",
      existingGroups,
      openPrefixes: maxP,
      openSuffixes: maxS,
    });
    const alch4Prob = 1 - Math.pow(1 - alchSingle.hitProbability, 4);
    alternatives.push({
      action: "Orb of Alchemy (upgrade Normal to 4-mod Rare)",
      hit_prob: alch4Prob,
      cost_exalted: prices.alchemyEx,
      risk: "Low (cheap 4-mod rare roll on normal base)",
    });

    const essMatch = findMatchingEssences({
      itemClass: itemClassForEssence,
      target: nextTarget,
      pool: input.pool,
      mechanisms: ["magic_to_rare"],
    });
    const legalExactEss = essMatch.exactMatches.filter((m) =>
      m.rule.side === "prefix" ? rareOpenP > 0 : m.rule.side === "suffix" ? rareOpenS > 0 : rareOpenP > 0 || rareOpenS > 0,
    );
    if (legalExactEss.length > 0) {
      const bestEss = legalExactEss[0]!;
      const essCost = hasPriceOverride ? prices.greaterEssenceEx : 5;
      alternatives.push({
        action: `Orb of Transmutation -> ${bestEss.essence.name} (guarantees "${bestEss.rule.modText}" on ${bestEss.canonicalClass})`,
        hit_prob: 1,
        cost_exalted: essCost,
        risk: "Zero (deterministic Magic-to-Rare upgrade; uses item's single Essence slot)",
      });
    } else if (essMatch.budgetDowngrades.length > 0) {
      const bd = essMatch.budgetDowngrades[0]!;
      strategic_notes.push(
        `Essence Budget Alternative: No Essence guarantees "${nextTarget}" on ${bd.canonicalClass}; ${bd.essence.name} guarantees a lower-tier roll ("${bd.rule.modText}").`,
      );
    } else {
      strategic_notes.push(
        `Essence Check: No PoE2 1.0.0 Magic-to-Rare Essence guarantees "${nextTarget}" on ${essMatch.canonicalClass || itemClassForEssence}.`,
      );
    }
  } else if (item.rarity === "magic") {
    if (open_prefixes > 0 || open_suffixes > 0) {
      const aug = computeCraftOdds({
        pool: input.pool,
        ilvl: item.ilvl,
        target: nextTarget,
        lever: "augment",
        existingGroups,
        openPrefixes: open_prefixes,
        openSuffixes: open_suffixes,
      });
      alternatives.push({
        action: "Orb of Augmentation (fill open Magic slot)",
        hit_prob: aug.hitProbability,
        cost_exalted: 0.5,
        risk: "Low (preserves existing Magic mod)",
      });
    }

    const regal = computeCraftOdds({
      pool: input.pool,
      ilvl: item.ilvl,
      target: nextTarget,
      lever: "regal",
      existingGroups,
      openPrefixes: rareOpenP,
      openSuffixes: rareOpenS,
    });
    alternatives.push({
      action: "Regal Orb (upgrade Magic to Rare + 1 mod)",
      hit_prob: regal.hitProbability,
      cost_exalted: 2,
      risk: "Low (preserves existing Magic mods)",
    });

    const greaterRegal = computeCraftOdds({
      pool: input.pool,
      ilvl: item.ilvl,
      target: nextTarget,
      lever: "regal_greater",
      existingGroups,
      openPrefixes: rareOpenP,
      openSuffixes: rareOpenS,
    });
    if (greaterRegal.hitProbability > regal.hitProbability) {
      alternatives.push({
        action: "Greater Regal Orb (lvl >= 35)",
        hit_prob: greaterRegal.hitProbability,
        cost_exalted: 12,
        risk: "Low (preserves existing Magic mods)",
      });
    }

    const essMatch = findMatchingEssences({
      itemClass: itemClassForEssence,
      target: nextTarget,
      pool: input.pool,
      mechanisms: ["magic_to_rare"],
    });
    const legalExactEss = essMatch.exactMatches.filter((m) =>
      m.rule.side === "prefix" ? rareOpenP > 0 : m.rule.side === "suffix" ? rareOpenS > 0 : rareOpenP > 0 || rareOpenS > 0,
    );
    if (legalExactEss.length > 0) {
      const bestEss = legalExactEss[0]!;
      const essCost = hasPriceOverride ? prices.greaterEssenceEx : 5;
      alternatives.push({
        action: `${bestEss.essence.name} (upgrade Magic to Rare with guaranteed "${bestEss.rule.modText}")`,
        hit_prob: 1,
        cost_exalted: essCost,
        risk: "Low (preserves Magic mods, uses item's single Essence slot)",
      });
    } else if (essMatch.budgetDowngrades.length > 0) {
      const bd = essMatch.budgetDowngrades.find((m) =>
        m.rule.side === "prefix" ? rareOpenP > 0 : m.rule.side === "suffix" ? rareOpenS > 0 : rareOpenP > 0 || rareOpenS > 0,
      );
      if (bd) {
        strategic_notes.push(
          `Essence Budget Alternative: No Essence guarantees "${nextTarget}" on ${bd.canonicalClass}; ${bd.essence.name} guarantees a lower-tier roll ("${bd.rule.modText}").`,
        );
      }
    } else if (essMatch.exactMatches.length > 0) {
      const blocked = essMatch.exactMatches[0]!;
      strategic_notes.push(
        `Essence Slot Block: ${blocked.essence.name} guarantees "${blocked.rule.modText}" (${blocked.rule.side}), but 0 Rare ${blocked.rule.side} slots remain on this base.`,
      );
    } else {
      strategic_notes.push(
        `Essence Check: No PoE2 1.0.0 Magic-to-Rare Essence guarantees "${nextTarget}" on ${essMatch.canonicalClass || itemClassForEssence}.`,
      );
    }
  } else {
    // Rare item: first check if there's a junk Desecrated mod that Omen of Light can remove with 0% collateral risk!
    if (junkDesecrated.length > 0) {
      alternatives.push({
        action: `Omen of Light + Orb of Annulment (100% safely removes junk Desecrated "${junkDesecrated[0]!.line}" to reopen slot)`,
        hit_prob: 1,
        cost_exalted: 85,
        risk: "Zero (Omen of Light guarantees Annulment removes ONLY the Desecrated modifier)",
      });
    }

    const targetMatchingTiers = input.pool.tiers.filter((t) => matchesTargetMod(t, nextTarget));
    const targetHasPrefix = targetMatchingTiers.some((t) => t.side === "prefix");
    const targetHasSuffix = targetMatchingTiers.some((t) => t.side === "suffix");
    const targetSideFull =
      (targetHasPrefix && !targetHasSuffix && open_prefixes === 0) ||
      (targetHasSuffix && !targetHasPrefix && open_suffixes === 0);

    if (targetSideFull) {
      const fullSide = open_prefixes === 0 ? "prefix" : "suffix";
      const openSide = fullSide === "prefix" ? "suffix" : "prefix";
      strategic_notes.push(
        `Slot Lock: 0 open ${fullSide} slots (${fullSide === "prefix" ? `${usedP}/${maxP}` : `${usedS}/${maxS}`} used) — "${nextTarget}" is a ${fullSide}-only mod, so slamming an Exalted Orb into open ${openSide}es has 0% chance to hit. Reopen a ${fullSide} slot first or restart on a fresh base.`,
      );
    }

    if (!targetSideFull && (open_prefixes > 0 || open_suffixes > 0)) {
      const plain = computeCraftOdds({
        pool: input.pool,
        ilvl: item.ilvl,
        target: nextTarget,
        lever: "exalt",
        existingGroups,
        openPrefixes: open_prefixes,
        openSuffixes: open_suffixes,
      });
      if (plain.hitProbability > 0) {
        alternatives.push({
          action: "Exalted Orb slam",
          hit_prob: plain.hitProbability,
          cost_exalted: prices.exaltEx,
          risk: hasValuableKeepers
            ? "Medium-High (cheap orb, but a miss fills a precious slot on a valuable base — forces Annul/Whittling to recover)"
            : "Low (fills 1 open slot, preserves existing mods)",
          slotSide: open_prefixes > 0 && open_suffixes > 0 ? "both" : open_prefixes > 0 ? "prefix" : "suffix",
        });
      }

      const greater = computeCraftOdds({
        pool: input.pool,
        ilvl: item.ilvl,
        target: nextTarget,
        lever: "exalt_greater",
        existingGroups,
        openPrefixes: open_prefixes,
        openSuffixes: open_suffixes,
      });
      if (greater.hitProbability > plain.hitProbability) {
        alternatives.push({
          action: "Greater Exalted Orb (lvl >= 35)",
          hit_prob: greater.hitProbability,
          cost_exalted: prices.greaterExaltEx,
          risk: "Low (cuts low-tier mod dilution, preserves existing mods)",
          slotSide: open_prefixes > 0 && open_suffixes > 0 ? "both" : open_prefixes > 0 ? "prefix" : "suffix",
        });
      }

      const perfect = computeCraftOdds({
        pool: input.pool,
        ilvl: item.ilvl,
        target: nextTarget,
        lever: "exalt_perfect",
        existingGroups,
        openPrefixes: open_prefixes,
        openSuffixes: open_suffixes,
      });
      if (perfect.hitProbability > greater.hitProbability) {
        alternatives.push({
          action: "Perfect Exalted Orb (lvl >= 50)",
          hit_prob: perfect.hitProbability,
          cost_exalted: prices.perfectExaltEx,
          risk: "Low (highest tier-floor protection for precious open slot, preserves existing mods)",
          slotSide: open_prefixes > 0 && open_suffixes > 0 ? "both" : open_prefixes > 0 ? "prefix" : "suffix",
        });
      }

      let sinPerfectProb = 0;
      if (open_prefixes > 0) {
        const sinPerfect = computeCraftOdds({
          pool: input.pool,
          ilvl: item.ilvl,
          target: nextTarget,
          lever: "exalt_perfect",
          omen: "sinistral_exaltation",
          existingGroups,
          openPrefixes: open_prefixes,
          openSuffixes: open_suffixes,
        });
        sinPerfectProb = sinPerfect.hitProbability;
        const sinPlain = computeCraftOdds({
          pool: input.pool,
          ilvl: item.ilvl,
          target: nextTarget,
          lever: "exalt",
          omen: "sinistral_exaltation",
          existingGroups,
          openPrefixes: open_prefixes,
          openSuffixes: open_suffixes,
        });
        if (sinPerfect.hitProbability > Math.max(perfect.hitProbability, sinPlain.hitProbability)) {
          alternatives.push({
            action: "Omen of Sinistral Exaltation + Perfect Exalted Orb (prefix-only, lvl >= 50)",
            hit_prob: sinPerfect.hitProbability,
            cost_exalted: prices.sinistralExaltEx + prices.perfectExaltEx,
            risk: "Low (locks draw to prefix side + lvl >= 50 floor, preserves existing mods)",
            slotSide: "prefix",
          });
        } else if (sinPlain.hitProbability > plain.hitProbability) {
          alternatives.push({
            action: "Omen of Sinistral Exaltation + Exalt",
            hit_prob: sinPlain.hitProbability,
            cost_exalted: prices.sinistralExaltEx + prices.exaltEx,
            risk: "Low (targets prefix only, preserves existing mods)",
            slotSide: "prefix",
          });
        }
      }

      let dexPerfectProb = 0;
      if (open_suffixes > 0) {
        const dexPerfect = computeCraftOdds({
          pool: input.pool,
          ilvl: item.ilvl,
          target: nextTarget,
          lever: "exalt_perfect",
          omen: "dextral_exaltation",
          existingGroups,
          openPrefixes: open_prefixes,
          openSuffixes: open_suffixes,
        });
        dexPerfectProb = dexPerfect.hitProbability;
        const dexPlain = computeCraftOdds({
          pool: input.pool,
          ilvl: item.ilvl,
          target: nextTarget,
          lever: "exalt",
          omen: "dextral_exaltation",
          existingGroups,
          openPrefixes: open_prefixes,
          openSuffixes: open_suffixes,
        });
        if (dexPerfect.hitProbability > Math.max(perfect.hitProbability, dexPlain.hitProbability)) {
          alternatives.push({
            action: "Omen of Dextral Exaltation + Perfect Exalted Orb (suffix-only, lvl >= 50)",
            hit_prob: dexPerfect.hitProbability,
            cost_exalted: prices.dextralExaltEx + prices.perfectExaltEx,
            risk: "Low (locks draw to suffix side + lvl >= 50 floor, preserves existing mods)",
            slotSide: "suffix",
          });
        } else if (dexPlain.hitProbability > plain.hitProbability) {
          alternatives.push({
            action: "Omen of Dextral Exaltation + Exalt",
            hit_prob: dexPlain.hitProbability,
            cost_exalted: prices.dextralExaltEx + prices.exaltEx,
            risk: "Low (targets suffix only, preserves existing mods)",
            slotSide: "suffix",
          });
        }
      }

      // Jewelry Catalyst + Omen of Catalysing Exaltation evaluation
      if (isJewelry) {
        const targetSideOmen: "sinistral_exaltation" | "dextral_exaltation" | null =
          dexPerfectProb > sinPerfectProb && open_suffixes > 0 && open_prefixes > 0
            ? "dextral_exaltation"
            : sinPerfectProb > dexPerfectProb && open_prefixes > 0 && open_suffixes > 0
              ? "sinistral_exaltation"
              : null;
        const targetSideSlot: AffixSide | "both" =
          targetSideOmen === "dextral_exaltation"
            ? "suffix"
            : targetSideOmen === "sinistral_exaltation"
              ? "prefix"
              : open_prefixes > 0 && open_suffixes === 0
                ? "prefix"
                : open_suffixes > 0 && open_prefixes === 0
                  ? "suffix"
                  : "both";
        const sidePrefixText =
          targetSideOmen === "dextral_exaltation"
            ? "Omen of Dextral Exaltation + "
            : targetSideOmen === "sinistral_exaltation"
              ? "Omen of Sinistral Exaltation + "
              : "";
        const sideOmenCost =
          targetSideOmen === "dextral_exaltation"
            ? prices.dextralExaltEx
            : targetSideOmen === "sinistral_exaltation"
              ? prices.sinistralExaltEx
              : 0;
        const unboostedRefProb =
          targetSideOmen === "dextral_exaltation"
            ? dexPerfectProb
            : targetSideOmen === "sinistral_exaltation"
              ? sinPerfectProb
              : perfect.hitProbability;

        if (explicitCatalyst) {
          const omens = targetSideOmen ? [targetSideOmen, "catalysing_exaltation"] : ["catalysing_exaltation"];
          const catOdds = computeCraftOdds({
            pool: input.pool,
            ilvl: item.ilvl,
            target: nextTarget,
            lever: "exalt_perfect",
            omens,
            catalyst: explicitCatalyst.id,
            quality: effectiveCatalystQuality,
            existingGroups,
            openPrefixes: open_prefixes,
            openSuffixes: open_suffixes,
          });
          if (catOdds.hitProbability > unboostedRefProb * 1.02) {
            const lift = unboostedRefProb > 0 ? catOdds.hitProbability / unboostedRefProb : 1;
            alternatives.push({
              action: `Omen of Catalysing Exaltation (${explicitCatalyst.name}, ${effectiveCatalystQuality}%) + ${sidePrefixText}Perfect Exalted Orb (lvl >= 50)`,
              hit_prob: catOdds.hitProbability,
              cost_exalted: prices.catalysingEx + sideOmenCost + prices.perfectExaltEx,
              risk: `Low (consumes ${effectiveCatalystQuality}% ${explicitCatalyst.name} for ~${catOdds.catalystMultiplier?.toFixed(1) ?? "5.0"}x matching-tag weight [community estimate], preserves existing mods)`,
              slotSide: targetSideSlot,
            });
            strategic_notes.push(
              `Jewelry Catalyst Tip: Using ${effectiveCatalystQuality}% ${explicitCatalyst.name} (${explicitCatalyst.modifierLabel}) with Omen of Catalysing Exaltation + ${sidePrefixText}Perfect Exalted Orb lifts "${nextTarget}" odds from ${(unboostedRefProb * 100).toFixed(2)}% to ${(catOdds.hitProbability * 100).toFixed(2)}% (${lift.toFixed(1)}x lift, community-estimate weight multiplier).`,
            );
            addedSpecificCatalystTip = true;
          } else if (catOdds.warnings?.length) {
            strategic_notes.push(`Catalyst Warning: ${catOdds.warnings[0]!}`);
          }
        }

        if (!addedSpecificCatalystTip) {
          const bestCat = findBestCatalystForTarget({
            pool: input.pool,
            ilvl: item.ilvl,
            target: nextTarget,
            lever: "exalt_perfect",
            sideOmen: targetSideOmen,
            quality: 20,
            existingGroups,
            openPrefixes: open_prefixes,
            openSuffixes: open_suffixes,
          });
          if (bestCat) {
            alternatives.push({
              action: `Omen of Catalysing Exaltation (${bestCat.catalyst.name}, 20%) + ${sidePrefixText}Perfect Exalted Orb (lvl >= 50)`,
              hit_prob: bestCat.boostedProb,
              cost_exalted: prices.catalysingEx + sideOmenCost + prices.perfectExaltEx,
              risk: `Low (apply 20% ${bestCat.catalyst.name} first; consumes quality for ~5.0x ${bestCat.catalyst.modifierLabel} weight [community estimate], preserves existing mods)`,
              slotSide: targetSideSlot,
            });
            strategic_notes.push(
              `Jewelry Catalyst Tip: Apply 20% ${bestCat.catalyst.name} (${bestCat.catalyst.modifierLabel}) and slam with Omen of Catalysing Exaltation + ${sidePrefixText}Perfect Exalted Orb to lift "${nextTarget}" odds from ${(bestCat.baselineProb * 100).toFixed(2)}% to ${(bestCat.boostedProb * 100).toFixed(2)}% (${bestCat.lift.toFixed(1)}x lift, community-estimate 5x tag multiplier).`,
            );
            addedSpecificCatalystTip = true;
          }
        }

        if (!addedSpecificCatalystTip) {
          strategic_notes.push(
            "Jewelry Catalyst Tip: Apply matching Catalysts before slamming with Omen of Catalysing Exaltation + Perfect/Greater Exalt to multiply odds for Life/Defence/Speed/Caster/Attack/Resistance tags.",
          );
        }
      }

      if (item.desecrated.length === 0) {
        const des = computeCraftOdds({
          pool: input.pool,
          ilvl: item.ilvl,
          target: nextTarget,
          lever: "desecrate",
          existingGroups,
          openPrefixes: open_prefixes,
          openSuffixes: open_suffixes,
        });
        if (des.hitProbability > 0) {
          alternatives.push({
            action: "Desecrate (Preserved Bone + Well of Souls reveal)",
            hit_prob: des.hitProbability,
            cost_exalted: 15,
            risk: "Very Low (fills 1 open slot; 100% reversible with Omen of Light + Annul)",
            slotSide: open_prefixes > 0 && open_suffixes > 0 ? "both" : open_prefixes > 0 ? "prefix" : "suffix",
          });
        }
      }
    } else {
      // Full 6-mod rare OR target's required affix side is already full (0 open prefixes/suffixes):
      // evaluate Omen of Whittling ONLY when whittling target is NOT a keeper (and on the full side when one side is open)!
      const whittleUnsafe = whittling_target?.is_keeper === true;
      const requiredSide: AffixSide | null =
        targetSideFull && (open_prefixes > 0 || open_suffixes > 0)
          ? open_prefixes === 0
            ? "prefix"
            : "suffix"
          : null;
      const whittle = computeCraftOdds({
        pool: input.pool,
        ilvl: item.ilvl,
        target: nextTarget,
        lever: "chaos_greater",
        existingGroups,
        ...(requiredSide ? { openPrefixes: requiredSide === "prefix" ? 1 : 0, openSuffixes: requiredSide === "suffix" ? 1 : 0 } : {}),
      });

      const whittleHitsRequiredSide =
        !requiredSide || !whittling_target || whittling_target.side === requiredSide;
      if (!whittleUnsafe && whittleHitsRequiredSide && whittle.hitProbability > 0) {
        alternatives.push({
          action: whittling_target
            ? `Omen of Whittling + Greater Chaos Orb (safely rerolls "${whittling_target.line}" ilvl ${whittling_target.ilvl}, lvl >= 35)`
            : "Omen of Whittling + Greater Chaos Orb (rerolls lowest-ilvl mod, lvl >= 35)",
          hit_prob: whittle.hitProbability,
          cost_exalted: prices.whittlingEx + prices.greaterChaosEx,
          risk: "Low-Medium (preserves higher-ilvl keeper mods)",
        });
      }

      // Check side-targeted Annulment (Omen of Sinistral/Dextral Annulment) when one side has non-fractured junk
      if ((!requiredSide || requiredSide === "prefix") && junkP.length > 0 && nonFracturedP.length > 0) {
        const safeRate = junkP.length / nonFracturedP.length;
        const keeperRiskCount = nonFracturedP.length - junkP.length;
        alternatives.push({
          action: `Omen of Sinistral Annulment + Orb of Annulment (removes a prefix: ${junkP.length}-in-${nonFracturedP.length} / ${Math.round(safeRate * 100)}% safe)`,
          hit_prob: whittle.hitProbability * safeRate,
          cost_exalted: prices.sinistralAnnulEx + prices.annulEx,
          brickProb: 1 - safeRate,
          risk:
            safeRate >= 1
              ? "Zero collateral risk (all removable prefixes are non-keepers; protects suffixes & fractured mods)"
              : `Medium-High (${keeperRiskCount}-in-${nonFracturedP.length} / ${Math.round((1 - safeRate) * 100)}% risk of removing a keeper prefix; protects suffixes & fractured mods)`,
        });
        if (whittleUnsafe && keeperRiskCount > 0 && junkDesecrated.length === 0) {
          strategic_notes.push(
            `Collateral Risk (6-Mod Item): With no junk desecrated mod and no safe Whittling target, Omen of Sinistral Annulment + Orb of Annulment isolates prefixes (${junkP.length}-in-${nonFracturedP.length} safe; ${keeperRiskCount}-in-${nonFracturedP.length} / ${Math.round((1 - safeRate) * 100)}% risk to keeper prefix(es)) while protecting all suffixes and fractured mods.`,
          );
        }
      }
      if ((!requiredSide || requiredSide === "suffix") && junkS.length > 0 && nonFracturedS.length > 0) {
        const safeRate = junkS.length / nonFracturedS.length;
        const keeperRiskCount = nonFracturedS.length - junkS.length;
        alternatives.push({
          action: `Omen of Dextral Annulment + Orb of Annulment (removes a suffix: ${junkS.length}-in-${nonFracturedS.length} / ${Math.round(safeRate * 100)}% safe)`,
          hit_prob: whittle.hitProbability * safeRate,
          cost_exalted: prices.dextralAnnulEx + prices.annulEx,
          brickProb: 1 - safeRate,
          risk:
            safeRate >= 1
              ? "Zero collateral risk (all removable suffixes are non-keepers; protects prefixes & fractured mods)"
              : `Medium-High (${keeperRiskCount}-in-${nonFracturedS.length} / ${Math.round((1 - safeRate) * 100)}% risk of removing a keeper suffix; protects prefixes & fractured mods)`,
        });
        if (whittleUnsafe && keeperRiskCount > 0 && junkDesecrated.length === 0) {
          strategic_notes.push(
            `Collateral Risk (6-Mod Item): With no junk desecrated mod and no safe Whittling target, Omen of Dextral Annulment + Orb of Annulment isolates suffixes (${junkS.length}-in-${nonFracturedS.length} safe; ${keeperRiskCount}-in-${nonFracturedS.length} / ${Math.round((1 - safeRate) * 100)}% risk to keeper suffix(es)) while protecting all prefixes and fractured mods.`,
          );
        }
      }

      const targetSideJunk = requiredSide === "prefix" ? junkP.length : requiredSide === "suffix" ? junkS.length : junkP.length + junkS.length;
      const plainAnnulSafeRate = removableTotal > 0 ? targetSideJunk / removableTotal : 0.5;
      if (!requiredSide || targetSideJunk > 0) {
        alternatives.push({
          action: "Orb of Annulment to reopen a slot",
          hit_prob: whittle.hitProbability * plainAnnulSafeRate,
          cost_exalted: prices.annulEx,
          brickProb: 1 - plainAnnulSafeRate,
          risk: whittleUnsafe
            ? `High (Whittling is UNSAFE because it hits keeper "${whittling_target!.line}" ilvl ${whittling_target!.ilvl}; blind Annul has ${Math.round((1 - plainAnnulSafeRate) * 100)}% chance to brick a keeper)`
            : "High (risks removing a keeper mod unless side-targeted or protected by Fracture)",
        });
      }
      if (!input.ssf || alternatives.length === 0) {
        alternatives.push({
          action: input.ssf ? "Restart on fresh base" : "Sell as near-miss / restart on fresh base",
          hit_prob: 0,
          cost_exalted: 0,
          risk: "Zero collateral risk",
        });
      }
    }

    // Conquerors 1.0 Varric's Reforging Bench: Forgemarks (1 reforge per item, replacements become Fractured) & Bloodvials (suffix-only, minModLevel 65)
    const nonDesJunkP = analyzed.filter((a) => a.side === "prefix" && !a.isKeeper && !a.isFractured && !a.isDesecrated).length;
    const nonDesJunkS = analyzed.filter((a) => a.side === "suffix" && !a.isKeeper && !a.isFractured && !a.isDesecrated).length;
    const nonDesecratedJunkCount = nonDesJunkP + nonDesJunkS;
    if (!item.fractured && (junkP.length > 0 || junkS.length > 0)) {
      const legalForgemarks = findMatchingForgemarks(itemClassForEssence, item.ilvl);
      const bestFm = legalForgemarks[0];
      if (bestFm && nonDesecratedJunkCount > 0) {
        const fmOdds = computeCraftOdds({
          pool: input.pool,
          ilvl: item.ilvl,
          target: nextTarget,
          lever: bestFm.name,
          existingGroups,
          openPrefixes: nonDesJunkP > 0 ? nonDesJunkP : 0,
          openSuffixes: nonDesJunkS > 0 ? nonDesJunkS : 0,
        });
        const fmMultiProb = 1 - Math.pow(1 - fmOdds.hitProbability, nonDesecratedJunkCount);
        const fmCost = hasPriceOverride
          ? prices.forgemarkEx
          : bestFm.tier === "perfect"
            ? prices.forgemarkEx
            : bestFm.tier === "greater"
              ? 110
              : 40;
        if (fmMultiProb > 0) {
          alternatives.push({
            action: `${bestFm.name} at Varric's Reforging Bench (1 reforge per item; replaces ${nonDesecratedJunkCount} non-Desecrated junk mod(s) with Fractured mod(s), minModLevel ${bestFm.minModLevel})`,
            hit_prob: fmMultiProb,
            cost_exalted: fmCost,
            risk:
              item.desecrated.length > 0
                ? "Low (uses item's single Reforging Bench slot; locks replacement mods as Fractured — Desecrated mods cannot be fractured)"
                : "Low (uses item's single Reforging Bench slot; locks replacement mods as Fractured while keeping selected mods)",
          });
        }
      }

      if (item.ilvl >= 65 && (junkS.length > 0 || targetHasSuffix)) {
        const legalBloodvials = findMatchingBloodvials(itemClassForEssence, item.ilvl);
        const bestBv = legalBloodvials[0];
        if (bestBv && junkS.length > 0) {
          const bvOdds = computeCraftOdds({
            pool: input.pool,
            ilvl: item.ilvl,
            target: nextTarget,
            lever: bestBv.name,
            existingGroups,
            openPrefixes: 0,
            openSuffixes: Math.max(1, junkS.length),
          });
          if (bvOdds.hitProbability > 0) {
            alternatives.push({
              action: `${bestBv.name} (suffix-only, minModLevel 65, max 1 per item; replaces junk suffix)`,
              hit_prob: bvOdds.hitProbability,
              cost_exalted: prices.bloodvialEx,
              risk: "Low (targets suffix side only at minModLevel 65, max 1 Bloodvial per item)",
              slotSide: "suffix",
            });
          }
        }
      }
    }

    // Verified Rare-replace (Perfect / Corrupted) Essences + Crystallisation Omens
    const essRareMatch = findMatchingEssences({
      itemClass: itemClassForEssence,
      target: nextTarget,
      pool: input.pool,
      mechanisms: ["rare_replace", "rare_replace_fractured"],
    });
    if (essRareMatch.exactMatches.length > 0 && removableTotal > 0) {
      const bestRareEss = essRareMatch.exactMatches[0]!;
      const essSide = bestRareEss.rule.side;
      const canPlace =
        essSide === "prefix"
          ? open_prefixes > 0 || nonFracturedP.length > 0
          : essSide === "suffix"
            ? open_suffixes > 0 || nonFracturedS.length > 0
            : open_prefixes + open_suffixes > 0 || removableTotal > 0;
      if (canPlace) {
        const unomenedCanRun =
          (essSide === "prefix" && (open_prefixes > 0 || nonFracturedS.length === 0)) ||
          (essSide === "suffix" && (open_suffixes > 0 || nonFracturedP.length === 0)) ||
          essSide === "both";
        if (unomenedCanRun) {
          const safeRate = (junkP.length + junkS.length) / removableTotal;
          alternatives.push({
            action: `${bestRareEss.essence.name} (removes 1 random mod, guarantees "${bestRareEss.rule.modText}")`,
            hit_prob: safeRate,
            cost_exalted: prices.perfectEssenceEx,
            brickProb: 1 - safeRate,
            risk:
              safeRate >= 1
                ? "Zero collateral risk (all removable mods are non-keepers; uses item's single Essence slot)"
                : `${Math.round((1 - safeRate) * 100)}% risk of removing a keeper mod (uses item's single Essence slot)`,
          });
        }
        if (nonFracturedP.length > 0 && (essSide !== "suffix" || open_suffixes > 0)) {
          const sinSafeRate = junkP.length / nonFracturedP.length;
          if (sinSafeRate > 0) {
            alternatives.push({
              action: `Omen of Sinistral Crystallisation + ${bestRareEss.essence.name} (removes prefix only, guarantees "${bestRareEss.rule.modText}")`,
              hit_prob: sinSafeRate,
              cost_exalted: prices.perfectEssenceEx + prices.sinistralCrystallisationEx,
              brickProb: 1 - sinSafeRate,
              risk:
                sinSafeRate >= 1
                  ? "Zero collateral risk (removes junk prefix, protects all suffixes & fractured mods; uses item's single Essence slot)"
                  : `${Math.round((1 - sinSafeRate) * 100)}% risk to keeper prefix (protects suffixes & fractured mods; uses item's single Essence slot)`,
            });
          }
        }
        if (nonFracturedS.length > 0 && (essSide !== "prefix" || open_prefixes > 0)) {
          const dexSafeRate = junkS.length / nonFracturedS.length;
          if (dexSafeRate > 0) {
            alternatives.push({
              action: `Omen of Dextral Crystallisation + ${bestRareEss.essence.name} (removes suffix only, guarantees "${bestRareEss.rule.modText}")`,
              hit_prob: dexSafeRate,
              cost_exalted: prices.perfectEssenceEx + prices.dextralCrystallisationEx,
              brickProb: 1 - dexSafeRate,
              risk:
                dexSafeRate >= 1
                  ? "Zero collateral risk (removes junk suffix, protects all prefixes & fractured mods; uses item's single Essence slot)"
                  : `${Math.round((1 - dexSafeRate) * 100)}% risk to keeper suffix (protects prefixes & fractured mods; uses item's single Essence slot)`,
            });
          }
        }
      }
    }
  }

  // Score alternatives using effective cost-per-hit including slot opportunity cost!
  // On a valuable mid-craft (fractured or already holding keeper mods), bricking an open slot costs ~180 ex to recover,
  // so 1-ex blind slams must NOT outrank Catalysing / Perfect Exalt / Side-Targeted Exalt / Omen of Light cleanup.
  const slotPenaltyEx = item.rarity === "rare" && hasValuableKeepers ? (item.fractured || totalKeepers >= 2 ? 180 : 90) : 0;
  const brickPenaltyEx = hasValuableKeepers ? (item.fractured || totalKeepers >= 2 ? 500 : 250) : 0;
  const effectiveScore = (a: ScoredAlternative): number => {
    if (a.hit_prob <= 0) return -1;
    // Omen of Light cleanup on junk desecrated mod is a 100% deterministic setup move
    if (a.action.startsWith("Omen of Light")) return 10;
    const isDesecrate = a.action.startsWith("Desecrate");
    const missPenalty = isDesecrate ? slotPenaltyEx * 0.45 : slotPenaltyEx;
    const brickCost = (a.brickProb ?? 0) * brickPenaltyEx;
    const effectiveCost = Math.max(1, a.cost_exalted + (1 - a.hit_prob) * missPenalty + brickCost);
    return a.hit_prob / effectiveCost;
  };

  alternatives.sort((a, b) => effectiveScore(b) - effectiveScore(a));
  const best: ScoredAlternative = alternatives[0] ?? {
    action: "Restart on fresh base",
    hit_prob: 0,
    cost_exalted: 0,
    risk: "None",
  };

  // Honest finite-slot EV and window notes on open-slot rares
  let expectedRemaining = best.hit_prob > 0 ? Math.round((best.cost_exalted / best.hit_prob) * 10) / 10 : 0;
  let finalRisk = best.risk;

  if (
    item.rarity === "rare" &&
    best.slotSide &&
    best.hit_prob > 0 &&
    best.hit_prob < 1 &&
    !best.action.startsWith("Omen of Light")
  ) {
    const windowSlots =
      best.slotSide === "prefix"
        ? open_prefixes
        : best.slotSide === "suffix"
          ? open_suffixes
          : open_prefixes + open_suffixes;
    const sideLabel = best.slotSide === "prefix" ? "prefix" : best.slotSide === "suffix" ? "suffix" : "affix";

    if (windowSlots > 0) {
      const qWindow = Math.pow(1 - best.hit_prob, windowSlots);
      const pWindow = 1 - qWindow;
      const recoveryPerTry = whittling_target?.is_keeper ? 220 : 168;
      const cleanWindowEv = (best.cost_exalted * pWindow) / best.hit_prob;
      const postWindowEv = (qWindow * (best.cost_exalted + recoveryPerTry)) / best.hit_prob;
      expectedRemaining = Math.round((cleanWindowEv + postWindowEv) * 10) / 10;

      if (1 / best.hit_prob > windowSlots) {
        const cleanWindowMaxSpend = Math.round(windowSlots * best.cost_exalted);
        const whittleRiskAddon = whittling_target?.is_keeper
          ? ` Note: once filled, Omen of Whittling will ONLY target a junk miss if its mod ilvl is strictly < ${whittling_target.ilvl} (otherwise Whittling deletes keeper "${whittling_target.line}").`
          : "";
        strategic_notes.push(
          `Finite Slot Window: Only ${windowSlots} open ${sideLabel} slot(s) before filling up — you get ${windowSlots} clean try(s) (${(pWindow * 100).toFixed(1)}% cumulative hit chance, up to ${cleanWindowMaxSpend} ex) before facing slot-full removal risk (Annul/Whittling). Expected remaining cost (${expectedRemaining} ex) includes estimated post-window recovery spend; actual risk can be higher if a removal bricks a keeper.${whittleRiskAddon}`,
        );
        if (whittling_target?.is_keeper) {
          finalRisk = `${best.risk}; finite ${windowSlots}-try ${sideLabel} window before removal risk (Whittling unsafe unless miss mod ilvl < ${whittling_target.ilvl})`;
        }
      }
    }
  }

  const bailout = input.ssf
    ? null
    : input.buy_exalted
      ? Math.round(input.buy_exalted * 0.85 * 10) / 10
      : input.max_budget ?? null;

  const shouldBail = bailout !== null && expectedRemaining > bailout && !best.action.startsWith("Omen of Light");
  return {
    item,
    open_prefixes,
    open_suffixes,
    rare_open_prefixes: rareOpenP,
    rare_open_suffixes: rareOpenS,
    matched_targets,
    missing_targets,
    recommended_action: shouldBail
      ? `BAIL OUT: expected remaining spend (${expectedRemaining} ex) exceeds bailout (${bailout} ex). Sell current item as near-miss.`
      : best.hit_prob > 0
        ? `${best.action} for "${nextTarget}" (${(best.hit_prob * 100).toFixed(2)}% hit chance).`
        : `${best.action} — "${nextTarget}" cannot roll with current open/locked slots (0.00% hit chance).`,
    collateral_risk: finalRisk,
    next_step_hit_prob: best.hit_prob,
    expected_remaining_exalted: expectedRemaining,
    bailout_exalted: bailout,
    whittling_target,
    classified_mods,
    strategic_notes,
    alternatives: alternatives.map(({ action, hit_prob, cost_exalted, risk }) => ({
      action,
      hit_prob,
      cost_exalted,
      risk,
    })),
    provenance: MIDCRAFT_PROVENANCE,
  };
}
