import type { AffixSide, MidCraftResult, ModPoolSpec, ModTierSpec } from "../types.js";
import { computeCraftOdds, matchesTargetMod } from "./odds.js";
import { matchModLineToTier, parsePoe2Item } from "./parser.js";

function inferSideHeuristic(line: string): AffixSide | null {
  const l = line.toLowerCase();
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
    /maximum life|maximum mana|maximum energy shield|movement speed|to spirit|adds \d+ to \d+ .* damage|increased physical damage|increased spell damage|increased elemental damage|increased armour|increased evasion|increased energy shield|\+\d+ to armour|\+\d+ to evasion/.test(
      l,
    )
  ) {
    return "prefix";
  }
  return null;
}

interface AnalyzedAffix {
  line: string;
  side: AffixSide;
  tier: ModTierSpec | null;
  ilvl: number | null;
  isFractured: boolean;
  isDesecrated: boolean;
  isKeeper: boolean;
}

/**
 * Mid-craft Ctrl+C / Ctrl+Alt+C advisor: parses a pasted normal/magic/rare PoE2 item,
 * determines exact open prefix/suffix slots, identifies the exact Omen of Whittling target,
 * evaluates collateral-safe endgame moves (Perfect Exalt, Sinistral/Dextral Exaltation,
 * Omen of Light on junk Desecrated mods, Desecrate + Fracture 1-in-3 lock, Catalysing Exaltation),
 * and computes sunk-cost bailout.
 */
export function adviseMidCraft(input: {
  item_text: string;
  pool: ModPoolSpec;
  targets: string[];
  buy_exalted?: number | null;
  max_budget?: number | null;
  ssf?: boolean;
}): MidCraftResult {
  const item = parsePoe2Item(input.item_text);
  const maxP = input.pool.maxPrefixes ?? 3;
  const maxS = input.pool.maxSuffixes ?? 3;
  const fracturedSet = new Set((item.fracturedMods ?? []).map((m) => m.toLowerCase()));
  const desecratedSet = new Set(item.desecrated.map((m) => m.toLowerCase()));

  let usedP = 0;
  let usedS = 0;
  const existingGroups: string[] = [];
  const analyzed: AnalyzedAffix[] = [];
  const allAffixLines = [...item.explicits, ...item.desecrated];

  for (const line of allAffixLines) {
    const matched = matchModLineToTier(line, input.pool.tiers) ?? null;
    const hint = item.affixHints?.[line];
    let side: AffixSide;
    if (hint?.side) {
      side = hint.side;
    } else if (matched) {
      side = matched.side;
    } else {
      const heuristic = inferSideHeuristic(line);
      if (heuristic === "prefix" && usedP < maxP) side = "prefix";
      else if (heuristic === "suffix" && usedS < maxS) side = "suffix";
      else if (usedP <= usedS && usedP < maxP) side = "prefix";
      else if (usedS < maxS) side = "suffix";
      else side = "prefix";
    }

    if (matched) existingGroups.push(matched.group);
    if (side === "prefix") usedP++;
    else usedS++;

    analyzed.push({
      line,
      side,
      tier: matched,
      ilvl: matched?.ilvl ?? null,
      isFractured: fracturedSet.has(line.toLowerCase()),
      isDesecrated: desecratedSet.has(line.toLowerCase()),
      isKeeper: false,
    });
  }

  const effMaxP = item.rarity === "magic" ? Math.min(1, maxP) : maxP;
  const effMaxS = item.rarity === "magic" ? Math.min(1, maxS) : maxS;
  const open_prefixes = Math.max(0, effMaxP - usedP);
  const open_suffixes = Math.max(0, effMaxS - usedS);
  const rareOpenP = Math.max(0, maxP - usedP);
  const rareOpenS = Math.max(0, maxS - usedS);

  const matched_targets: string[] = [];
  const missing_targets: string[] = [];
  for (const target of input.targets) {
    let hitAffix: AnalyzedAffix | undefined;
    for (const a of analyzed) {
      if (a.tier) {
        if (matchesTargetMod(a.tier, target)) {
          hitAffix = a;
          break;
        }
        // Authoritative tier matched; do not allow fuzzy substring fallback to confuse e.g. "% phys" with "flat phys"
        continue;
      }
      const tokens = target
        .toLowerCase()
        .replace(/^t\d+(?:-t?\d+)?\s+/i, "")
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !/^(all|the|and|with|for)$/i.test(w));
      if (tokens.length > 0 && tokens.every((w) => a.line.toLowerCase().includes(w))) {
        hitAffix = a;
        break;
      }
    }
    if (hitAffix) {
      hitAffix.isKeeper = true;
      matched_targets.push(target);
    } else {
      missing_targets.push(target);
    }
  }
  // Treat fractured mods as keepers too (they were locked intentionally)
  for (const a of analyzed) {
    if (a.isFractured) a.isKeeper = true;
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

  const strategic_notes: string[] = [];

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
      matched_targets,
      missing_targets,
      recommended_action: `${lockReason} — cannot modify further. Sell as-is or restart on a fresh base.`,
      collateral_risk: "None (locked)",
      next_step_hit_prob: 0,
      expected_remaining_exalted: 0,
      bailout_exalted: input.ssf ? null : (input.buy_exalted ?? null),
      whittling_target,
      strategic_notes,
      alternatives: [],
    };
  }

  if (missing_targets.length === 0) {
    return {
      item,
      open_prefixes,
      open_suffixes,
      matched_targets,
      missing_targets,
      recommended_action: "All target mods hit! Stop crafting, add +20% Quality & optimal Runes/Soul Cores.",
      collateral_risk: "None",
      next_step_hit_prob: 1,
      expected_remaining_exalted: 0,
      bailout_exalted: input.ssf ? null : (input.buy_exalted ?? null),
      whittling_target,
      strategic_notes,
      alternatives: [],
    };
  }

  if (item.fracturedMods && item.fracturedMods.length > 0) {
    strategic_notes.push(
      `Fractured mod(s) locked safely from Chaos Orbs, Annulment, and Whittling: ${item.fracturedMods.join("; ")}.`,
    );
  }
  if (whittling_target) {
    strategic_notes.push(
      whittling_target.is_keeper
        ? `WARNING: Omen of Whittling currently targets KEEPER mod "${whittling_target.line}" (mod ilvl ${whittling_target.ilvl})! Do NOT use Whittling until a lower-ilvl junk mod is present.`
        : `Omen of Whittling safely targets non-keeper "${whittling_target.line}" (lowest mod ilvl ${whittling_target.ilvl}).`,
    );
  }

  const nextTarget = missing_targets[0]!;
  const isJewelry = /ring|amulet|belt/i.test(input.pool.itemClass);
  const hasValuableKeepers = matched_targets.length >= 1 || item.fractured;
  const junkDesecrated = analyzed.filter((a) => a.isDesecrated && !a.isKeeper);

  // Unfractured rare with 1-2 keepers & <= 3 mods: highlight the Desecrate + Fracturing Orb 1-in-3 lock trick!
  if (item.rarity === "rare" && !item.fractured && matched_targets.length >= 1 && analyzed.length <= 3) {
    strategic_notes.push(
      "Fracture Lock Tip: Fracturing Orbs require 4 mods and CANNOT target an unrevealed Desecrated mod. If locking a T1 keeper, fill to 3 visible mods -> add an unrevealed Desecrate (do NOT unveil) -> Fracturing Orb gives 1-in-3 (33.3%) instead of 1-in-4 (25%).",
    );
  }
  if (isJewelry && item.rarity === "rare" && (open_prefixes > 0 || open_suffixes > 0)) {
    strategic_notes.push(
      "Jewelry Catalyst Tip: Apply matching Catalysts before slamming with Omen of Catalysing Exaltation + Perfect/Greater Exalt to multiply odds for Life/Defence/Speed/Caster/Attack/Resistance tags.",
    );
  }
  if (input.ssf) {
    strategic_notes.push(
      "SSF Mode: Trade-league buyout bailouts disabled. Prioritize farmable Greater/Perfect orbs, Essences, Expedition Recombinator, and Desecration over rare Ritual Omens.",
    );
  }

  const alternatives: MidCraftResult["alternatives"] = [];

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
      cost_exalted: 1,
      risk: "Low (cheap 4-mod rare roll on normal base)",
    });

    alternatives.push({
      action: `Transmute -> Essence for guaranteed "${nextTarget}" (or Greater/Perfect Transmutation)`,
      hit_prob: 1,
      cost_exalted: 5,
      risk: "Zero (deterministic essence upgrade to Rare if matching essence exists)",
    });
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

    alternatives.push({
      action: `Lesser/Normal/Greater Essence (upgrade Magic to Rare with guaranteed mod for "${nextTarget}")`,
      hit_prob: 1,
      cost_exalted: 5,
      risk: "Low (preserves Magic mods, uses item's single Essence slot)",
    });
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

    if (open_prefixes > 0 || open_suffixes > 0) {
      const plain = computeCraftOdds({
        pool: input.pool,
        ilvl: item.ilvl,
        target: nextTarget,
        lever: "exalt",
        existingGroups,
        openPrefixes: open_prefixes,
        openSuffixes: open_suffixes,
      });
      alternatives.push({
        action: "Exalted Orb slam",
        hit_prob: plain.hitProbability,
        cost_exalted: 1,
        risk: hasValuableKeepers
          ? "Medium-High (cheap orb, but a miss fills a precious slot on a valuable base — forces Whittling/Annul to recover)"
          : "Low (fills 1 open slot, preserves existing mods)",
      });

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
          cost_exalted: 24,
          risk: "Low (cuts low-tier mod dilution, preserves existing mods)",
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
          cost_exalted: 80,
          risk: "Low (highest tier-floor protection for precious open slot, preserves existing mods)",
        });
      }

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
            cost_exalted: 200,
            risk: "Low (locks draw to prefix side + lvl >= 50 floor, preserves existing mods)",
          });
        } else if (sinPlain.hitProbability > plain.hitProbability) {
          alternatives.push({
            action: "Omen of Sinistral Exaltation + Exalt",
            hit_prob: sinPlain.hitProbability,
            cost_exalted: 121,
            risk: "Low (targets prefix only, preserves existing mods)",
          });
        }
      }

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
            cost_exalted: 200,
            risk: "Low (locks draw to suffix side + lvl >= 50 floor, preserves existing mods)",
          });
        } else if (dexPlain.hitProbability > plain.hitProbability) {
          alternatives.push({
            action: "Omen of Dextral Exaltation + Exalt",
            hit_prob: dexPlain.hitProbability,
            cost_exalted: 121,
            risk: "Low (targets suffix only, preserves existing mods)",
          });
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
          });
        }
      }
    } else {
      // Full 6-mod rare: evaluate Omen of Whittling (checking lowest-ilvl target!) vs Annulment
      const whittle = computeCraftOdds({
        pool: input.pool,
        ilvl: item.ilvl,
        target: nextTarget,
        lever: "chaos",
        existingGroups,
      });
      const whittleUnsafe = whittling_target?.is_keeper === true;
      alternatives.push({
        action: whittleUnsafe
          ? `Omen of Whittling + Chaos Orb (UNSAFE: targets keeper "${whittling_target!.line}" ilvl ${whittling_target!.ilvl})`
          : whittling_target
            ? `Omen of Whittling + Chaos Orb (safely rerolls "${whittling_target.line}" ilvl ${whittling_target.ilvl})`
            : "Omen of Whittling + Chaos Orb (rerolls lowest-ilvl mod)",
        hit_prob: whittleUnsafe ? 0 : whittle.hitProbability,
        cost_exalted: 180,
        risk: whittleUnsafe
          ? "CRITICAL (lowest-ilvl mod is a keeper! Use Sinistral/Dextral Annulment or Crystallisation instead)"
          : "Low-Medium (preserves higher-ilvl keeper mods)",
      });
      alternatives.push({
        action: "Orb of Annulment (or Sinistral/Dextral Annulment) to reopen a slot",
        hit_prob: whittle.hitProbability * 0.5,
        cost_exalted: 35,
        risk: "High (risks removing a keeper mod unless side-targeted or protected by Fracture)",
      });
      if (!input.ssf) {
        alternatives.push({
          action: "Sell as near-miss / restart on fresh base",
          hit_prob: 0,
          cost_exalted: 0,
          risk: "Zero collateral risk",
        });
      }
    }
  }

  // Score alternatives using effective cost-per-hit including slot opportunity cost!
  // On a valuable mid-craft (fractured or already holding keeper mods), bricking an open slot costs ~180 ex (Whittling) to recover,
  // so 1-ex blind slams must NOT outrank Perfect Exalt / Side-Targeted Exalt / Omen of Light cleanup.
  const slotPenaltyEx = item.rarity === "rare" && hasValuableKeepers ? (item.fractured || matched_targets.length >= 2 ? 180 : 90) : 0;
  const effectiveScore = (a: { action: string; hit_prob: number; cost_exalted: number }): number => {
    if (a.hit_prob <= 0) return -1;
    // Omen of Light cleanup on junk desecrated mod is a 100% deterministic setup move
    if (a.action.startsWith("Omen of Light")) return 10;
    const isDesecrate = a.action.startsWith("Desecrate");
    const missPenalty = isDesecrate ? slotPenaltyEx * 0.45 : slotPenaltyEx;
    const effectiveCost = Math.max(1, a.cost_exalted + (1 - a.hit_prob) * missPenalty);
    return a.hit_prob / effectiveCost;
  };

  alternatives.sort((a, b) => effectiveScore(b) - effectiveScore(a));
  const best = alternatives[0] ?? { action: "Restart on fresh base", hit_prob: 0, cost_exalted: 0, risk: "None" };
  const expectedRemaining = best.hit_prob > 0 ? Math.round((best.cost_exalted / best.hit_prob) * 10) / 10 : 0;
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
    matched_targets,
    missing_targets,
    recommended_action: shouldBail
      ? `BAIL OUT: expected remaining spend (${expectedRemaining} ex) exceeds bailout (${bailout} ex). Sell current item as near-miss.`
      : `${best.action} for "${nextTarget}" (${(best.hit_prob * 100).toFixed(2)}% hit chance).`,
    collateral_risk: best.risk,
    next_step_hit_prob: best.hit_prob,
    expected_remaining_exalted: expectedRemaining,
    bailout_exalted: bailout,
    whittling_target,
    strategic_notes,
    alternatives,
  };
}
