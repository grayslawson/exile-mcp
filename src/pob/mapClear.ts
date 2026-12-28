import { WAYSTONE_MODS, type WaystoneMod } from "../data/waystone-mods.js";
import { extractBuildDps, pickPositiveStat, pickStat, type ParsedPobBuild } from "./parser.js";
import { analyzePobTree } from "./tree.js";

export type MapClearVerdict = "smooth" | "manageable" | "dangerous" | "brick";

export interface MapClearDanger {
  severity: "brick" | "high" | "medium";
  mod: string;
  reason: string;
}

export interface MapClearResult {
  tier: number;
  monster_level: number;
  verdict: MapClearVerdict;
  estimated_ttk_sec: {
    white: number | null;
    magic: number | null;
    rare: number | null;
    unique_boss: number | null;
  };
  dangers: MapClearDanger[];
  revives_available: number;
  assumptions: string[];
  recommendations: string[];
}

export interface SimulateMapClearOptions {
  waystoneText?: string;
  tier?: number;
  mods?: string[];
  tabletCount?: number;
  hardcore?: boolean;
}

const WAYSTONE_HEADER_RE =
  /^(?:Item Class:|Rarity:|Waystone\b|Revives Available:|Pack Size:|Monster Effectiveness:|Item Rarity:|Monster Rarity:|Magic Monsters:|Rare Monsters:|Waystone Drop Chance:|Experience Gained:|Item Level:|LevelReq:|Corrupted$|Unidentified$|Can be used in a Map Device|-{3,})/i;

const FREE_TEXT_MOD_HINT_RE =
  /\b(?:players|monsters?|area|damage|resistances?|recovery|regenerat|reflect|evade|block|crit|critical|chaos|stun|ailment|curse|cursed|flask|cooldown|armour|evasive|poison|bleed|ignited|shocked|chilled|accuracy|life|energy shield)\b|\d+%/i;

interface MatchedWaystoneMod {
  raw: string;
  known?: WaystoneMod;
  numericValue?: number;
}

function rawTextToRegex(rawText: string): RegExp {
  const firstLine = rawText.split("|")[0] ?? rawText;
  const escaped = firstLine
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\\\(\d+-\d+\\\)/g, "(\\d+(?:\\.\\d+)?)");
  return new RegExp(escaped, "i");
}

function extractFirstNumber(text: string): number | undefined {
  const m = text.match(/([+-]?\d+(?:\.\d+)?)/);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) ? Math.abs(n) : undefined;
}

const WAYSTONE_MOD_MATCHERS = WAYSTONE_MODS.map((mod) => ({
  mod,
  idLower: mod.id.toLowerCase(),
  defaultValue: extractFirstNumber(mod.text),
  rawTextRe: mod.rawText ? rawTextToRegex(mod.rawText) : null,
  aliasesLower: mod.aliases?.map((a) => a.toLowerCase()) ?? [],
  affixRe: mod.affixName
    ? new RegExp(`\\b${mod.affixName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i")
    : null,
}));

function matchWaystoneMod(line: string): MatchedWaystoneMod {
  const lower = line.trim().toLowerCase();
  for (const entry of WAYSTONE_MOD_MATCHERS) {
    if (entry.idLower === lower) {
      return { raw: line, known: entry.mod, numericValue: entry.defaultValue };
    }
    if (entry.rawTextRe) {
      const m = line.match(entry.rawTextRe);
      if (m) {
        const val = m[1] ? Number(m[1]) : extractFirstNumber(line);
        return { raw: line, known: entry.mod, numericValue: Number.isFinite(val) ? val : undefined };
      }
    }
    if (entry.aliasesLower.some((a) => lower.includes(a))) {
      return { raw: line, known: entry.mod, numericValue: extractFirstNumber(line) };
    }
    if (entry.affixRe?.test(line)) {
      return { raw: line, known: entry.mod, numericValue: extractFirstNumber(line) };
    }
  }
  return { raw: line, numericValue: extractFirstNumber(line) };
}

function parseWaystoneText(text: string): {
  tier?: number;
  revives?: number;
  modLines: string[];
} {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let tier: number | undefined;
  let revives: number | undefined;
  const modLines: string[] = [];
  let seenSeparatorOrItemLevel = false;

  for (const line of lines) {
    const tierMatch =
      line.match(/Waystone\s*\(Tier\s*(\d+)\)/i) ??
      line.match(/^Waystone Tier:\s*(\d+)/i) ??
      line.match(/^Tier:\s*(\d+)/i);
    if (tierMatch) {
      const parsed = Number(tierMatch[1]);
      if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 16) tier = parsed;
      continue;
    }

    const revivesMatch = line.match(/^Revives Available:\s*(\d+)/i);
    if (revivesMatch) {
      const parsed = Number(revivesMatch[1]);
      if (Number.isFinite(parsed) && parsed >= 0) revives = parsed;
      continue;
    }

    if (/^(?:Item Level:|-{3,})/i.test(line)) {
      seenSeparatorOrItemLevel = true;
      continue;
    }

    if (WAYSTONE_HEADER_RE.test(line)) continue;

    // Before Item Level / separator, skip item title lines unless they clearly look like mods.
    if (!seenSeparatorOrItemLevel && !FREE_TEXT_MOD_HINT_RE.test(line)) {
      continue;
    }
    if (FREE_TEXT_MOD_HINT_RE.test(line) || (seenSeparatorOrItemLevel && matchWaystoneMod(line).known !== undefined)) {
      modLines.push(line);
    }
  }

  return { tier, revives, modLines };
}

/** PoE2 1.0 Waystone revives by explicit mod count: 0/1 -> 5, 2 -> 4, 3 -> 3, 4 -> 2, 5 -> 1, 6+ -> 0 (or 1 in HC). */
function computePoE2Revives(modCount: number, parsedRevives: number | undefined, hardcore: boolean): number {
  if (hardcore) return 1;
  if (parsedRevives !== undefined) return Math.max(0, Math.min(6, parsedRevives));
  if (modCount <= 1) return 5;
  if (modCount === 2) return 4;
  if (modCount === 3) return 3;
  if (modCount === 4) return 2;
  if (modCount === 5) return 1;
  return 0;
}

function roundSec(val: number): number {
  if (val < 0.05) return 0.05;
  if (val < 10) return Math.round(val * 100) / 100;
  return Math.round(val * 10) / 10;
}

function pushDanger(
  dangers: MapClearDanger[],
  seen: Set<string>,
  danger: MapClearDanger,
): void {
  const key = `${danger.severity}:${danger.mod.toLowerCase()}`;
  if (seen.has(key)) return;
  seen.add(key);
  dangers.push(danger);
}

/**
 * Simulates PoE2 1.0 Waystone / map clear safety, TTK estimates, revive count, and lethal mod flags
 * against a parsed PoB2 build's actual offensive and defensive layers.
 */
export function simulateMapClear(
  build: ParsedPobBuild,
  opts: SimulateMapClearOptions = {},
): MapClearResult {
  const parsedWaystone = opts.waystoneText ? parseWaystoneText(opts.waystoneText) : { modLines: [] as string[] };
  const rawTier =
    opts.tier !== undefined && Number.isFinite(opts.tier)
      ? opts.tier
      : parsedWaystone.tier ?? 15;
  const tier = Math.max(1, Math.min(16, Math.round(rawTier)));
  const monster_level = 64 + tier;
  const rawTabletCount =
    opts.tabletCount !== undefined && Number.isFinite(opts.tabletCount)
      ? opts.tabletCount
      : 0;
  const tabletCount = Math.max(0, Math.min(3, Math.round(rawTabletCount)));
  const hardcore = Boolean(opts.hardcore);

  const combinedModLines = [
    ...parsedWaystone.modLines,
    ...(opts.mods ?? []).map((m) => m.trim()).filter(Boolean),
  ];
  const matchedMods = combinedModLines.map(matchWaystoneMod);
  const revives_available = computePoE2Revives(
    matchedMods.length,
    parsedWaystone.revives,
    hardcore,
  );

  // Extract build offence & defence telemetry from PoB stats
  const s = build.stats;
  const dpsBreakdown = extractBuildDps(s);
  const dps = dpsBreakdown.primary_dps;
  const life = pickPositiveStat(s, "Life");
  const es = pickPositiveStat(s, "EnergyShield", "Spec:EnergyShield");
  const ehp = pickPositiveStat(s, "TotalEHP", "EHP");
  const evasion = pickStat(s, "Evasion");
  const evadeChance = pickStat(s, "EvadeChance");
  const armour = pickStat(s, "Armour");
  const blockChance = pickPositiveStat(s, "EffectiveBlockChance", "BlockChance");
  const fireRes = pickStat(s, "FireResist");
  const coldRes = pickStat(s, "ColdResist");
  const lightRes = pickStat(s, "LightningResist");
  const chaosRes = pickStat(s, "ChaosResist");
  const fireOver = pickStat(s, "FireResistOverCap");
  const coldOver = pickStat(s, "ColdResistOverCap");
  const lightOver = pickStat(s, "LightningResistOverCap");
  const spiritUnreserved = typeof s.SpiritUnreserved === "number" ? s.SpiritUnreserved : undefined;

  let hasCiKeystone = (build.customMods ?? []).some((m) => /\bchaos\s+inoculation\b/i.test(m));
  if (!hasCiKeystone && build.passiveNodeIds.length > 0) {
    try {
      hasCiKeystone = analyzePobTree(build).keystones.some((k) =>
        /^chaos\s+inoculation$/i.test(k.name.trim()),
      );
    } catch {
      hasCiKeystone = false;
    }
  }
  const isCi = (life === 1 && es >= 500) || hasCiKeystone;
  const isEsPrimary = isCi || (es > 0 && es >= life * 0.6);
  const isEvasionPrimary = evasion >= 4000 || evadeChance >= 40;
  const minEleRes = Math.min(fireRes, coldRes, lightRes);
  const minEleOvercap = Math.min(fireOver, coldOver, lightOver);

  const dangers: MapClearDanger[] = [];
  const seenDangers = new Set<string>();
  const recommendations = new Set<string>();

  // 1. Evaluate baseline build readiness for this Waystone tier
  if (minEleRes < 75 && tier >= 6) {
    const uncappedList = [
      fireRes < 75 ? `Fire ${Math.round(fireRes)}%` : null,
      coldRes < 75 ? `Cold ${Math.round(coldRes)}%` : null,
      lightRes < 75 ? `Lightning ${Math.round(lightRes)}%` : null,
    ].filter(Boolean);
    const sev: MapClearDanger["severity"] = minEleRes < 50 && tier >= 11 ? "brick" : "high";
    pushDanger(dangers, seenDangers, {
      severity: sev,
      mod: `Uncapped Elemental Resistances (${uncappedList.join(", ")})`,
      reason: `At T${tier} (mlvl ${monster_level}), entering with ${Math.round(minEleRes)}% min elemental resistance causes up to ${Math.round(((100 - minEleRes) / 25 - 1) * 100)}% extra elemental damage taken vs 75% cap.`,
    });
    recommendations.add("Cap Fire, Cold, and Lightning Resistances to 75% via runes (Desert/Glacial/Storm) or ring/boot suffixes before running high-tier Waystones.");
  }

  if (!isCi && chaosRes < 20 && tier >= 11) {
    pushDanger(dangers, seenDangers, {
      severity: es >= 500 ? "high" : "medium",
      mod: `Low Chaos Resistance (${Math.round(chaosRes)}%)`,
      reason: es >= 500
        ? `Chaos Resistance is ${Math.round(chaosRes)}% on a hybrid ES build — in PoE2, Chaos hits deal 2x damage to Energy Shield.`
        : `Chaos Resistance is ${Math.round(chaosRes)}% at T${tier}; Chaos/Poison rares can spike Life directly.`,
    });
    recommendations.add("Raise Chaos Resistance toward 50–75% (Amethyst Ring / Soul Core of Tacati) for T11+ mapping.");
  }

  const effectivePool = isCi ? es : life + es;
  if (effectivePool > 0 && ((tier >= 14 && effectivePool < 2800 && ehp < 12000) || (isCi && tier >= 14 && es < 3500))) {
    pushDanger(dangers, seenDangers, {
      severity: "high",
      mod: `Thin Hit Pool for T${tier} (${isCi ? `${Math.round(es)} ES` : `${Math.round(life)} Life + ${Math.round(es)} ES`})`,
      reason: `Total effective pool (${Math.round(effectivePool)}) is low for T${tier} monster damage; burst rares or ground degens can exhaust revives quickly.`,
    });
    recommendations.add("Upgrade Body Armour / Helmet base defences (+20% Quality) or run lower-tier T7/T11 Waystones until EHP scales up.");
  }

  if (spiritUnreserved !== undefined && spiritUnreserved < 0) {
    pushDanger(dangers, seenDangers, {
      severity: "high",
      mod: `Negative Unreserved Spirit (${Math.round(spiritUnreserved)})`,
      reason: "Equipped Spirit reservations exceed available Spirit — at least one Persistent aura/buff will be inactive in maps.",
    });
    recommendations.add("Disable a lower-priority Spirit skill or add Spirit on Amulet/Body Armour.");
  }

  // 2. Evaluate each Waystone modifier against build defensive & offensive layers
  let hpMultiplier = 1;
  let dmgMitigationFactor = 1; // >1 increases effective TTK
  let hasMinusMaxRes = false;
  let hasElePen = false;
  let hasLessRecovery = false;

  for (const m of matchedMods) {
    const id = m.known?.id;
    const raw = m.raw;
    const lower = raw.toLowerCase();

    // HP / TTK modifiers
    if (id === "monster_life" || /more\s+monster\s+life/i.test(lower)) {
      const pct = m.numericValue ?? 25;
      hpMultiplier *= 1 + pct / 100;
    } else if (id === "extra_es_monsters" || /extra\s+maximum\s+energy\s+shield/i.test(lower)) {
      const pct = m.numericValue ?? 25;
      hpMultiplier *= 1 + pct / 100;
    } else if (id === "monster_ele_res" || /monster\s+elemental\s+resistances/i.test(lower)) {
      const pct = m.numericValue ?? 35;
      if (dpsBreakdown.dominant_profile !== "bleed_dot") {
        dmgMitigationFactor *= 1 + (pct / 100) * 0.45;
      }
    } else if (id === "reduced_crit" || /reduced\s+extra\s+damage\s+from\s+critical\s+hits/i.test(lower)) {
      const critChance = pickStat(s, "CritChance", "PreEffectiveCritChance");
      if (critChance >= 25) {
        const pct = m.numericValue ?? 30;
        dmgMitigationFactor *= 1 + (pct / 100) * 0.3;
      }
    } else if (id === "enfeeble" || /\benfeeble\b/i.test(lower)) {
      dmgMitigationFactor *= 1.18;
    } else if (id === "monsters_armoured" || /monsters\s+are\s+armoured/i.test(lower)) {
      if (dpsBreakdown.dominant_profile === "bleed_dot" || dpsBreakdown.dominant_profile === "hit") {
        dmgMitigationFactor *= 1.12;
      }
    }

    // Lethal / brick defensive checks
    if (/\bcannot\s+regenerate\b|\bno\s+regen\b/i.test(lower)) {
      pushDanger(dangers, seenDangers, {
        severity: isCi || isEsPrimary ? "brick" : "high",
        mod: raw,
        reason: isCi || isEsPrimary
          ? "Disables Life, Energy Shield, and Mana regeneration; lethal for CI/ES builds relying on passive recovery."
          : "Disables passive Life/Mana regeneration; forces heavy flask and leech reliance.",
      });
      recommendations.add("Reroll Waystones with 'cannot regenerate' before running on ES/CI or mana-intensive builds.");
      continue;
    }

    if (id === "less_recovery" || /less\s+recovery\s+rate/i.test(lower)) {
      hasLessRecovery = true;
      if (isCi) {
        pushDanger(dangers, seenDangers, {
          severity: "brick",
          mod: raw,
          reason: "Chaos Inoculation (Life = 1) relies completely on Energy Shield recharge/recovery; 'less Recovery Rate of Life and Energy Shield' severely bricks ES recharge, regen, and leech.",
        });
        recommendations.add("Avoid or sell 'less Recovery Rate of Life and Energy Shield' Waystones on CI/ES builds.");
      } else if (isEsPrimary) {
        pushDanger(dangers, seenDangers, {
          severity: "high",
          mod: raw,
          reason: "Reduces both Life and Energy Shield recovery/recharge/leech rate significantly.",
        });
        recommendations.add("Swap in instant recovery / Ghost Dance or reroll 'less Recovery Rate' on high-tier maps.");
      } else {
        pushDanger(dangers, seenDangers, {
          severity: "medium",
          mod: raw,
          reason: "Slows Life/Mana flask, leech, and regeneration recovery.",
        });
      }
    }

    if (id === "ele_pen" || /penetrates.*elemental\s+resistances/i.test(lower)) {
      hasElePen = true;
      const pen = m.numericValue ?? 15;
      const effMinRes = minEleRes - pen;
      const sev: MapClearDanger["severity"] =
        effMinRes < 55 || (isCi && tier >= 14 && (hasMinusMaxRes || es < 4500)) ? "brick" : "high";
      pushDanger(dangers, seenDangers, {
        severity: sev,
        mod: raw,
        reason: `Monster Elemental Penetration (${pen}%) bypasses resistance overcap and drops your worst elemental resistance from ${Math.round(minEleRes)}% to ${Math.round(effMinRes)}% effective.`,
      });
      recommendations.add("Do not run Elemental Penetration alongside -max resistances or uncapped elemental resistances.");
    }

    if (id === "minus_max_res" || /maximum\s+player\s+resistances/i.test(lower)) {
      hasMinusMaxRes = true;
      const drop = m.numericValue ?? 8;
      const effMax = Math.min(minEleRes, 75 - drop);
      const sev: MapClearDanger["severity"] =
        effMax < 62 || (isCi && tier >= 14 && (hasElePen || hasLessRecovery)) ? "brick" : "high";
      pushDanger(dangers, seenDangers, {
        severity: sev,
        mod: raw,
        reason: `Lowers maximum player resistances by ${drop}% (effective floor ~${Math.round(effMax)}%), multiplying elemental hit damage taken.`,
      });
      recommendations.add("Stack max-res / Sorcery Ward / Deflection or reroll -max Player Resistances on dangerous T15+ combinations.");
    }

    if (id === "ele_weakness" || /elemental\s+weakness/i.test(lower)) {
      const needsOvercap = minEleRes < 75 || minEleOvercap < 20;
      pushDanger(dangers, seenDangers, {
        severity: minEleRes < 60 ? "brick" : needsOvercap ? "high" : "medium",
        mod: raw,
        reason: needsOvercap
          ? `Periodic Elemental Weakness drops resistances below 75% (current lowest ele res ${Math.round(minEleRes)}%, overcap ${Math.round(minEleOvercap)}%).`
          : `Elemental Weakness applies periodic resistance reduction (partially covered by ${Math.round(minEleOvercap)}% overcap).`,
      });
      if (needsOvercap) {
        recommendations.add("Overcap elemental resistances by +20–30% or run a Warding Charm/curse mitigation if running Elemental Weakness.");
      }
    }

    if (id === "extra_chaos" || /as\s+extra\s+chaos/i.test(lower)) {
      if (!isCi) {
        const sev: MapClearDanger["severity"] =
          chaosRes < 20 ? "brick" : chaosRes < 55 ? "high" : "medium";
        pushDanger(dangers, seenDangers, {
          severity: sev,
          mod: raw,
          reason:
            es >= 500
              ? `Monsters deal Extra Chaos at ${Math.round(chaosRes)}% Chaos Res — in PoE2, Chaos hits deal 2x damage to Energy Shield.`
              : `Monsters deal Extra Chaos damage against ${Math.round(chaosRes)}% Chaos Resistance.`,
        });
        if (chaosRes < 55) {
          recommendations.add("Avoid 'Extra Chaos' Waystones until Chaos Resistance is 60%+ (or CI is allocated).");
        }
      }
    }

    if (id === "poison_on_hit" || /poison\s+on\s+hit/i.test(lower)) {
      if (!isCi) {
        pushDanger(dangers, seenDangers, {
          severity: es >= 500 && life < 2000 ? "high" : chaosRes < 30 ? "high" : "medium",
          mod: raw,
          reason:
            es >= 500
              ? "Poison deals Chaos DoT that bypasses Energy Shield and drains Life directly (only CI prevents Poison)."
              : `Poison on hit against ${Math.round(chaosRes)}% Chaos Resistance.`,
        });
      }
    }

    if (id === "bleeding_on_hit" || /bleeding\s+on\s+hit/i.test(lower)) {
      if (!isCi) {
        pushDanger(dangers, seenDangers, {
          severity: es >= 500 && life < 2000 ? "high" : "medium",
          mod: raw,
          reason:
            es >= 500
              ? "Bleeding bypasses Energy Shield in PoE2 and damages your Life pool directly (CI grants Bleed immunity, hybrid ES does not)."
              : "Monsters can inflict Bleeding on hit.",
        });
      }
    }

    if (/\bcannot\s+evade\b|players\s+cannot\s+evade/i.test(lower)) {
      if (isEvasionPrimary) {
        pushDanger(dangers, seenDangers, {
          severity: armour < 2000 && blockChance < 25 ? "brick" : "high",
          mod: raw,
          reason: `Disables ${Math.round(evadeChance)}% Evade Chance (${Math.round(evasion).toLocaleString()} Evasion) with minimal Armour/Block fallback.`,
        });
        recommendations.add("Never run 'cannot evade' mods on pure Evasion builds.");
      }
    } else if (id === "monster_accuracy" || /increased\s+accuracy\s+rating/i.test(lower)) {
      if (isEvasionPrimary) {
        pushDanger(dangers, seenDangers, {
          severity: armour < 1500 && blockChance < 20 ? "high" : "medium",
          mod: raw,
          reason: `Reduces effective Evade Chance on an Evasion-reliant build (${Math.round(evasion).toLocaleString()} Evasion, ${Math.round(evadeChance)}% Evade).`,
        });
      }
    }

    if (/reduced\s+(?:chance\s+to\s+)?block/i.test(lower) && blockChance >= 20) {
      pushDanger(dangers, seenDangers, {
        severity: blockChance >= 35 && evasion < 3000 ? "high" : "medium",
        mod: raw,
        reason: `Weakens your ${Math.round(blockChance)}% Block mitigation layer.`,
      });
    }

    if (/reflect/i.test(lower)) {
      const eleReflect = /elemental/i.test(lower) && dpsBreakdown.hit_dps > 0;
      const physReflect = /physical/i.test(lower) && dpsBreakdown.hit_dps > 0;
      if (eleReflect || physReflect || !/elemental|physical/i.test(lower)) {
        pushDanger(dangers, seenDangers, {
          severity: "brick",
          mod: raw,
          reason: "Reflected hit damage scales off player DPS and instantly one-shots without reflect immunity.",
        });
        recommendations.add("Reroll or skip reflect modifiers unless 100% reflect-immune.");
      }
    }

    if (id === "monster_crit" || /increased\s+critical\s+hit\s+chance/i.test(lower)) {
      pushDanger(dangers, seenDangers, {
        severity: tier >= 14 && (isEvasionPrimary || isEsPrimary) ? "high" : "medium",
        mod: raw,
        reason: "Boosted monster crit chance & crit damage bonus creates spike one-shot risk in high-tier maps.",
      });
    }

    if (id === "stun_buildup" || /stun\s+buildup/i.test(lower)) {
      if (isEsPrimary || isEvasionPrimary) {
        pushDanger(dangers, seenDangers, {
          severity: isCi && tier >= 14 ? "high" : "medium",
          mod: raw,
          reason: "Increased monster Stun Buildup can stunlock low-Life ES/Evasion builds in dense packs.",
        });
      }
    }

    if (id === "ignited_ground" || /ignited\s+ground/i.test(lower)) {
      if (isEsPrimary) {
        pushDanger(dangers, seenDangers, {
          severity: isCi ? "high" : "medium",
          mod: raw,
          reason: "Ignited Ground deals continuous Fire DoT that repeatedly resets Energy Shield's 4-second recharge delay.",
        });
      }
    }
  }

  // Compound brick check: CI with both minus_max_res & ele_pen or less_recovery
  if (isCi && hasMinusMaxRes && hasElePen && !dangers.some((d) => d.severity === "brick")) {
    pushDanger(dangers, seenDangers, {
      severity: "brick",
      mod: "Combined -Max Res + Elemental Penetration",
      reason: "Stacking -Max Resistances with Elemental Penetration overwhelms CI ES hit pools.",
    });
  }

  // 3. Heuristic HP scaling by tier (T1..T16) & rarity
  // Clearly labeled in `assumptions` as heuristic estimate, not server HP data.
  const tabletScale = 1 + tabletCount * 0.08;
  const whiteHp = 6_500 * Math.pow(1.135, tier - 1) * hpMultiplier * dmgMitigationFactor * tabletScale;
  const magicHp = whiteHp * 2.5;
  const rareHp = whiteHp * 10;
  const bossHp = whiteHp * 45;

  const estimated_ttk_sec =
    dps > 0
      ? {
          white: roundSec(whiteHp / dps),
          magic: roundSec(magicHp / dps),
          rare: roundSec(rareHp / dps),
          unique_boss: roundSec(bossHp / dps),
        }
      : { white: null, magic: null, rare: null, unique_boss: null };

  if (dps <= 0) {
    recommendations.add("PoB XML reports 0 DPS — re-export with main skill selected so TTK can be estimated.");
  }

  // 4. Verdict
  const brickCount = dangers.filter((d) => d.severity === "brick").length;
  const highCount = dangers.filter((d) => d.severity === "high").length;
  const mediumCount = dangers.filter((d) => d.severity === "medium").length;

  let verdict: MapClearVerdict;
  if (brickCount > 0 || (revives_available === 0 && highCount >= 2) || (hardcore && highCount >= 2)) {
    verdict = "brick";
  } else if (highCount > 0 || (revives_available <= 1 && mediumCount >= 2) || (estimated_ttk_sec.rare !== null && estimated_ttk_sec.rare > 12)) {
    verdict = "dangerous";
  } else if (mediumCount > 0 || revives_available <= 2 || (estimated_ttk_sec.rare !== null && estimated_ttk_sec.rare > 5)) {
    verdict = "manageable";
  } else {
    verdict = "smooth";
  }

  if (revives_available === 0) {
    recommendations.add("6+ Waystone modifiers leave 0 revives — one death bricks the map portal; play conservatively or run a 4-mod Waystone (2 revives).");
  }

  const assumptions: string[] = [
    `Heuristic estimate (not live server HP tables): Tier ${tier} (base monster level ${monster_level}) monster HP scaled exponentially from ~6.5k (T1 white) to ~${Math.round(whiteHp).toLocaleString()} (T${tier} white), 2.5x Magic, 10x Rare, 45x Map Boss, adjusted for parsed HP/resistance mods.`,
    dps > 0
      ? `TTK uses PoB ${dpsBreakdown.source_stat} = ${dps.toLocaleString()} DPS (assuming sustained uptime on target).`
      : "PoB XML had no positive DPS stat; TTK values returned as null.",
    hardcore
      ? "Hardcore mode enabled: revives_available set to 1."
      : `PoE2 1.0 Waystone revive rule applied from ${matchedMods.length} parsed mod(s) -> ${revives_available} revive(s) available.`,
  ];
  if (tabletCount > 0) {
    assumptions.push(`Applied +${tabletCount * 8}% effective monster toughness heuristic for ${tabletCount} active Precursor Tablet(s).`);
  }

  return {
    tier,
    monster_level,
    verdict,
    estimated_ttk_sec,
    dangers,
    revives_available,
    assumptions,
    recommendations: [...recommendations],
  };
}
