import { pickPositiveStat, type ParsedPobBuild } from "./parser.js";
import { isRemovedRune, POE2_SOCKETABLE_LIMITS } from "./runes.js";
import { POE2_REMOVED_SUPPORTS_1_0, POE2_SUPPORT_CATALOG } from "./supports.js";
import { analyzePobTree } from "./tree.js";

export type BuildInvariantSeverity = "error" | "warning";

export type BuildInvariantCategory =
  | "resistances"
  | "spirit"
  | "attributes"
  | "legality"
  | "skills"
  | "config";

export interface BuildInvariantViolation {
  id: string;
  category: BuildInvariantCategory;
  severity: BuildInvariantSeverity;
  message: string;
  deficit?: number;
  fix?: string;
  subject?: string;
}

export interface BuildVerificationReport {
  passed: boolean;
  violation_count: number;
  warning_count: number;
  violations: BuildInvariantViolation[];
  unbacked_config_flags: string[];
  suggested_fixes: string[];
}

export interface VerifyPobBuildOptions {
  /** Resistance cap to enforce (default 75). */
  resCap?: number;
  /** Skip loading the bundled passive tree pack when checking CI keystone or config generators. */
  skipTreeLookup?: boolean;
  /** Optional passive tree pack path override (used in tests). */
  dataPath?: string;
}

const REMOVED_SUPPORT_MAP_1_0 = new Map<string, string>(
  POE2_REMOVED_SUPPORTS_1_0.map((name) => [name.toLowerCase(), name] as const),
);

const LINEAGE_SUPPORT_MAP = new Map<string, string>(
  POE2_SUPPORT_CATALOG.filter((s) => s.tier === "Lineage").map((s) => [s.name.toLowerCase(), s.name] as const),
);

const SOCKETABLE_LIMITS_LOWER = new Map<string, { canonical: string; limit: number }>(
  Object.entries(POE2_SOCKETABLE_LIMITS).map(([canonical, limit]) => [canonical.toLowerCase(), { canonical, limit }] as const),
);

const RESIST_DEFS: ReadonlyArray<{
  stat: string;
  label: string;
  id: string;
  fix: (deficit: number) => string;
}> = [
  {
    stat: "FireResist",
    label: "Fire",
    id: "res_fire_below_cap",
    fix: (d) => `Socket Desert Rune (+14% Fire Res) or add Fire Resistance on rare armour/jewellery (need +${d}%).`,
  },
  {
    stat: "ColdResist",
    label: "Cold",
    id: "res_cold_below_cap",
    fix: (d) => `Socket Glacial Rune (+14% Cold Res) or add Cold Resistance on rare armour/jewellery (need +${d}%).`,
  },
  {
    stat: "LightningResist",
    label: "Lightning",
    id: "res_lightning_below_cap",
    fix: (d) => `Socket Storm Rune (+14% Lightning Res) or add Lightning Resistance on rare armour/jewellery (need +${d}%).`,
  },
  {
    stat: "ChaosResist",
    label: "Chaos",
    id: "res_chaos_below_cap",
    fix: (d) => `Socket Soul Core of Tacati (+13% Chaos Res) or add Chaos Resistance on rare armour/jewellery (need +${d}%).`,
  },
];

const ATTR_DEFS: ReadonlyArray<{
  stat: "Str" | "Dex" | "Int";
  reqStat: "ReqStr" | "ReqDex" | "ReqInt";
  label: string;
  abbr: "Str" | "Dex" | "Int";
  rawRe: RegExp;
}> = [
  {
    stat: "Str",
    reqStat: "ReqStr",
    label: "Strength",
    abbr: "Str",
    rawRe: /(?:^|[\s,])(\d+)\s*Str\b|\bStr(?:ength)?\s*:\s*(\d+)/im,
  },
  {
    stat: "Dex",
    reqStat: "ReqDex",
    label: "Dexterity",
    abbr: "Dex",
    rawRe: /(?:^|[\s,])(\d+)\s*Dex\b|\bDex(?:terity)?\s*:\s*(\d+)/im,
  },
  {
    stat: "Int",
    reqStat: "ReqInt",
    label: "Intelligence",
    abbr: "Int",
    rawRe: /(?:^|[\s,])(\d+)\s*Int\b|\bInt(?:elligence)?\s*:\s*(\d+)/im,
  },
];

const CONFIG_FLAG_GENERATORS: ReadonlyArray<{
  flag: string;
  pattern: RegExp;
  hint: string;
}> = [
  {
    flag: "useFrenzyCharges",
    pattern:
      /\bfrenzy\s+charge|\bcombat\s+frenzy\b|\bsniper'?s\s+mark\b|\bcharge\s+infusion\b|\bprofane\s+ritual\b|\bresonance\b|\bhand\s+of\s+chayula\b/i,
    hint: "Combat Frenzy, Sniper's Mark, Engage + Greentusk, Resonance, or a Frenzy Charge generator",
  },
  {
    flag: "usePowerCharges",
    pattern:
      /\bpower\s+charge|\bprofane\s+ritual\b|\bsiphon\s+strike\b|\bcharge\s+profusion\b|\blingering\s+illusion\b|\bresonance\b|\bvoll'?s\s+protector\b|\bkilling\s+palm\b|\bsacrificial\s+lamb\b|\breaper'?s\s+invocation\b/i,
    hint: "Profane Ritual, Siphon Strike, Lingering Illusion, Resonance, or a Power Charge generator",
  },
  {
    flag: "useEnduranceCharges",
    pattern:
      /\bendurance\s+charge|\bmagma\s+barrier\b|\bcharge\s+profusion\b|\bwar\s+banner\b|\bresonance\b|\bscavenged\s+plating\b|\bthe\s+biting\s+gale\b|\bkingsguard\b|\bnebuloch\b|\bbreak\s+endurance\b|\benduring\s+cry\b/i,
    hint: "Enduring Cry, Break Endurance, Charge Profusion, Resonance, or an Endurance Charge generator",
  },
  {
    flag: "conditionEnemyShocked",
    pattern:
      /\bshock(?:s|ed|ing)?\s+(?:enemies|targets|on\s+hit|ground|buildup|chance|magnitude|duration)\b|\b(?:inflict|apply|creates?|leaves?|triggers?|causes?|chance\s+to)\s+(?:an?\s+)?shock\b|\bshocked\s+ground\b|\bherald\s+of\s+thunder\b|\bstormweaver\b|\bconduction\b|\bovercharge\b|\bgalvanic\s+rounds\b|\bshocking\s+concoction\b|\blightning\s+warp\b|\bchance\s+to\s+shock\b/i,
    hint: "Herald of Thunder, Conduction/Overcharge, Shocked Ground, Stormweaver, or a Shock-on-hit mod",
  },
  {
    flag: "conditionEnemyArmourBroken",
    pattern:
      /\barmour\s+break|\bbreak\s+armour|\bbroken\s+armour|\bfully\s+broken\b|\barmour\s+explosion\b|\bsplinter\b|\bsunder\b|\bcorrosion\b|\bdemolish\b|\bexploit\s+weakness\b|\bwarbringer\b|\bpledge\s+of\s+absolution\b/i,
    hint: "Splinter/Corrosion/Demolish, Sunder, Warbringer, or an Armour Break skill/mod",
  },
  {
    flag: "conditionSurrounded",
    pattern: /\bsurrounded\b/i,
    hint: "an item or passive granting effects while Surrounded",
  },
  {
    flag: "conditionEnemyParried",
    pattern: /\bparr(?:y|ied|ying)\b|\bbuckler\b/i,
    hint: "a Buckler / Parry skill or Parry-based item/passive",
  },
  {
    flag: "buffUnholyMight",
    pattern:
      /\bunholy\s+might\b|\bchayula\b|\bembrace\s+the\s+darkness\b|\bwithering\s+presence\b|\bvoid\s+illusion\b/i,
    hint: "Acolyte of Chayula or an item/passive/skill granting Unholy Might",
  },
];

function stripSupportSuffix(name: string): string {
  return name.trim().replace(/\s+support$/i, "").trim();
}

function normalizeRuneName(raw: string): string {
  return raw
    .replace(/^Rune:\s*/i, "")
    .replace(/\s*\([^)]*crafted mods?\)\s*$/i, "")
    .trim();
}

function mergeStats(
  baseStats: Record<string, number>,
  overrideStats?: Record<string, number | undefined>,
): Record<string, number> {
  const merged: Record<string, number> = {};
  for (const [k, v] of Object.entries(baseStats)) {
    if (typeof v === "number" && Number.isFinite(v)) merged[k] = v;
  }
  if (overrideStats) {
    for (const [k, v] of Object.entries(overrideStats)) {
      if (typeof v === "number" && Number.isFinite(v)) merged[k] = v;
    }
  }
  return merged;
}

function isTemperedRune(name: string): boolean {
  return /^(?:lesser\s+|greater\s+|perfect\s+)?tempered\s+rune$/i.test(name);
}

function isLegacyVisionRune(name: string): boolean {
  return /^vision\s+rune$/i.test(name);
}

function extractMaxGearReq(build: ParsedPobBuild, rawRe: RegExp): number {
  let maxReq = 0;
  for (const item of build.items) {
    if (item.isSwap || !item.raw) continue;
    const reqBlock = item.raw.match(/Requirements:[^\r\n]*(?:\r?\n[^\r\n-]*)?/i)?.[0] ?? "";
    const match = reqBlock ? reqBlock.match(rawRe) : item.raw.match(rawRe);
    if (!match) continue;
    const val = Number(match[1] ?? match[2]);
    if (Number.isFinite(val) && val > maxReq) maxReq = val;
  }
  return maxReq;
}

function loadTreeContext(
  build: ParsedPobBuild,
  opts: VerifyPobBuildOptions,
): { hasCiKeystone: boolean; text: string } {
  if (opts.skipTreeLookup || build.passiveNodeIds.length === 0) {
    return { hasCiKeystone: false, text: "" };
  }
  try {
    const tree = analyzePobTree(build, opts.dataPath ? { dataPath: opts.dataPath } : undefined);
    const hasCiKeystone = tree.keystones.some((k) => /chaos\s+inoculation/i.test(k.name));
    const parts: string[] = [];
    for (const node of [...tree.keystones, ...tree.notables, ...tree.ascendancy_notables]) {
      parts.push(node.name, ...node.stats);
    }
    return { hasCiKeystone, text: parts.join("\n") };
  } catch {
    return { hasCiKeystone: false, text: "" };
  }
}

function hasEngageGreentuskFrenzyCombo(build: ParsedPobBuild): boolean {
  const hasEngage = build.skillGroups.some(
    (group) => group.enabled && group.gems.some((gem) => gem.enabled && /\bengage\b/i.test(gem.name)),
  );
  if (!hasEngage) return false;
  return build.items.some((item) => /\bgreentusk\b/i.test(`${item.name} ${item.base}`));
}

function buildGeneratorCorpus(build: ParsedPobBuild, treeText: string): string {
  const parts: string[] = [build.className, build.ascendancy];
  for (const item of build.items) {
    if (item.isSwap) continue;
    parts.push(
      item.name,
      item.base,
      ...(item.runes ?? []),
      ...(item.implicits ?? []),
      ...(item.explicits ?? []),
      item.raw,
    );
  }
  for (const jewel of build.jewels ?? []) {
    parts.push(jewel.name, jewel.base, ...jewel.implicits, ...jewel.explicits, jewel.raw);
  }
  for (const group of build.skillGroups) {
    if (!group.enabled) continue;
    parts.push(group.label);
    for (const gem of group.gems) {
      if (!gem.enabled) continue;
      parts.push(gem.name);
    }
  }
  if (treeText) parts.push(treeText);
  return parts.join("\n");
}

/**
 * Closed-loop 6-point PoB2 1.0.1 build invariant verifier:
 * 1. Resistances (Fire/Cold/Lightning/Chaos >= 75%, Chaos exempt under CI)
 * 2. Spirit Budget (unreserved Spirit >= 0)
 * 3. Attributes (Str/Dex/Int vs highest requirements, noting +5 attr per support gem)
 * 4. 1.0.1 Gem & Socketable Legality (removed supports, 1-copy Lineage cap, legacy runes)
 * 5. Weapon-Set & Skill Sanity (empty/invalid main skill, invalid weapon-set references)
 * 6. Config Honesty (enabled combat buffs/conditions without visible build generators)
 */
export function verifyPobBuildInvariants(
  build: ParsedPobBuild,
  stats?: Record<string, number | undefined>,
  opts: VerifyPobBuildOptions = {},
): BuildVerificationReport {
  const merged = mergeStats(build.stats, stats);
  const resCap = opts.resCap ?? 75;
  const violations: BuildInvariantViolation[] = [];
  const unbacked_config_flags: string[] = [];

  const treeCtx = loadTreeContext(build, opts);

  // 1. Resistances
  const life = pickPositiveStat(merged, "Life");
  const es = pickPositiveStat(merged, "EnergyShield", "Spec:EnergyShield");
  const isCi =
    treeCtx.hasCiKeystone ||
    (life === 1 && es >= 500) ||
    (typeof merged.ChaosResist === "number" && merged.ChaosResist >= 100);

  for (const r of RESIST_DEFS) {
    if (r.stat === "ChaosResist" && isCi) continue;
    const val = merged[r.stat];
    if (typeof val !== "number" || !Number.isFinite(val)) continue;
    if (val < resCap) {
      const deficit = Math.round((resCap - val) * 10) / 10;
      violations.push({
        id: r.id,
        category: "resistances",
        severity: "error",
        subject: `${r.label} Resistance`,
        message: `${r.label} Resistance is ${val}% (below ${resCap}% cap, short by ${deficit}%).`,
        deficit,
        fix: r.fix(deficit),
      });
    }
  }

  // 2. Spirit Budget
  let spiritUnreserved = merged.SpiritUnreserved;
  if (
    spiritUnreserved === undefined &&
    typeof merged.Spirit === "number" &&
    typeof merged.SpiritReserved === "number"
  ) {
    spiritUnreserved = merged.Spirit - merged.SpiritReserved;
  }
  if (typeof spiritUnreserved === "number" && Number.isFinite(spiritUnreserved) && spiritUnreserved < 0) {
    const deficit = Math.round(-spiritUnreserved * 10) / 10;
    violations.push({
      id: "spirit_over_reserved",
      category: "spirit",
      severity: "error",
      subject: "SpiritUnreserved",
      message: `Unreserved Spirit is negative (${Math.round(spiritUnreserved)}): Spirit is over-reserved by ${deficit}, so one or more Spirit skills will turn off.`,
      deficit,
      fix: `Disable a Spirit skill or trim support Spirit multipliers, or gain at least +${deficit} Spirit (campaign quests, Sceptre/Amulet/Body Armour, or Alpha's Howl).`,
    });
  }

  // 3. Attributes (+5 Str/Dex/Int per socketed support gem in PoE2 1.0.1)
  const totalSocketedSupports = build.skillGroups
    .filter((g) => g.enabled)
    .reduce((acc, g) => acc + g.gems.filter((gm) => gm.enabled && gm.isSupport).length, 0);
  const supportNote =
    totalSocketedSupports > 0
      ? " (note: PoE2 requires +5 Str/Dex/Int per socketed support gem of that colour)"
      : "";

  for (const attr of ATTR_DEFS) {
    const have = merged[attr.stat];
    if (typeof have !== "number" || !Number.isFinite(have)) continue;
    const reqFromStats = merged[attr.reqStat];
    const req =
      typeof reqFromStats === "number" && Number.isFinite(reqFromStats)
        ? reqFromStats
        : extractMaxGearReq(build, attr.rawRe);
    if (req > 0 && have < req) {
      const deficit = Math.ceil(req - have);
      violations.push({
        id: `attr_${attr.stat.toLowerCase()}_short`,
        category: "attributes",
        severity: "error",
        subject: attr.label,
        message: `${attr.label} requirement not met: ${Math.round(have)}/${Math.round(req)} (short by ${deficit})${supportNote}.`,
        deficit,
        fix: `Add +${deficit} ${attr.label} via passive tree attribute nodes, gear suffixes, or runes, or reduce gem levels / socketed supports (+5 ${attr.abbr} per support gem).`,
      });
    }
  }

  // 4. 1.0.1 Gem & Socketable Legality
  const lineageCounts = new Map<string, { canonical: string; count: number; groups: string[] }>();
  const flaggedRemovedSupports = new Set<string>();

  for (const group of build.skillGroups) {
    if (!group.enabled) continue;
    for (const gm of group.gems) {
      if (!gm.enabled || !gm.isSupport) continue;
      const stripped = stripSupportSuffix(gm.name);
      const lower = stripped.toLowerCase();

      const removedCanonical = REMOVED_SUPPORT_MAP_1_0.get(lower);
      if (removedCanonical && !flaggedRemovedSupports.has(lower)) {
        flaggedRemovedSupports.add(lower);
        const penHint = /penetration/i.test(removedCanonical)
          ? " Use unified Elemental Penetration instead."
          : "";
        violations.push({
          id: "removed_support_1_0",
          category: "legality",
          severity: "error",
          subject: gm.name,
          message: `Support gem "${gm.name}" was removed in PoE2 1.0.${penHint}`,
          fix: /penetration/i.test(removedCanonical)
            ? "Replace removed single-element Penetration support with unified Elemental Penetration."
            : `Replace "${gm.name}" with a legal PoE2 1.0.1 support gem.`,
        });
      }

      const lineageCanonical = LINEAGE_SUPPORT_MAP.get(lower);
      if (lineageCanonical) {
        const entry = lineageCounts.get(lower) ?? { canonical: lineageCanonical, count: 0, groups: [] };
        entry.count += 1;
        entry.groups.push(group.label || "unnamed group");
        lineageCounts.set(lower, entry);
      }
    }
  }

  for (const { canonical, count, groups } of lineageCounts.values()) {
    if (count > 1) {
      const extra = count - 1;
      violations.push({
        id: "duplicate_lineage_support",
        category: "legality",
        severity: "error",
        subject: canonical,
        message: `Lineage Support "${canonical}" is socketed ${count} times (${groups.join(", ")}), exceeding the PoE2 1.0.1 limit of 1 copy per character.`,
        deficit: extra,
        fix: `Remove ${extra} duplicate cop${extra === 1 ? "y" : "ies"} of Lineage Support "${canonical}" so at most 1 copy is socketed across the character.`,
      });
    }
  }

  const limitedRuneSlots = new Map<string, { canonical: string; limit: number; slots: string[] }>();
  for (const item of build.items) {
    for (const rawRune of item.runes ?? []) {
      const rune = normalizeRuneName(rawRune);
      if (!rune) continue;
      if (isLegacyVisionRune(rune)) {
        violations.push({
          id: "removed_legacy_rune",
          category: "legality",
          severity: "error",
          subject: rune,
          message: `Legacy "${rune}" in ${item.slot} (${item.name}) was removed in PoE2 1.0 (Perfect/Greater/Lesser Vision Runes are separate tiers).`,
          fix: `Replace legacy "${rune}" in ${item.slot} with a valid PoE2 1.0.1 rune or soul core.`,
        });
      } else if (isTemperedRune(rune) || isRemovedRune(rune)) {
        violations.push({
          id: "removed_legacy_rune",
          category: "legality",
          severity: "error",
          subject: rune,
          message: `Legacy rune "${rune}" in ${item.slot} (${item.name}) is not in Path of Exile 2 1.0.`,
          fix: `Remove "${rune}" from ${item.slot} and socket a valid PoE2 1.0.1 rune (e.g. Iron Rune for physical weapons).`,
        });
      }

      const limitEntry = SOCKETABLE_LIMITS_LOWER.get(rune.toLowerCase());
      if (limitEntry) {
        const cur = limitedRuneSlots.get(rune.toLowerCase()) ?? {
          canonical: limitEntry.canonical,
          limit: limitEntry.limit,
          slots: [],
        };
        cur.slots.push(item.slot);
        limitedRuneSlots.set(rune.toLowerCase(), cur);
      }
    }
  }

  for (const { canonical, limit, slots } of limitedRuneSlots.values()) {
    if (slots.length > limit) {
      violations.push({
        id: "socketable_limit_exceeded",
        category: "legality",
        severity: "error",
        subject: canonical,
        message: `Socketable "${canonical}" is socketed ${slots.length} times (${slots.join(", ")}), exceeding the limit of ${limit}.`,
        deficit: slots.length - limit,
        fix: `Keep at most ${limit} cop${limit === 1 ? "y" : "ies"} of "${canonical}" across all gear.`,
      });
    }
  }

  // 5. Weapon-Set & Skill Sanity
  if (!build.mainSkill || !build.mainSkill.trim()) {
    violations.push({
      id: "empty_main_skill",
      category: "skills",
      severity: "error",
      subject: "mainSkill",
      message: "No main skill is set on the build.",
      fix: "Select an enabled active skill gem as the main skill in PoB.",
    });
  }

  if (build.mainSkillGroup != null) {
    if (
      !Number.isInteger(build.mainSkillGroup) ||
      build.mainSkillGroup < 0 ||
      build.mainSkillGroup >= build.skillGroups.length
    ) {
      violations.push({
        id: "invalid_main_skill_group",
        category: "skills",
        severity: "error",
        subject: `mainSkillGroup=${build.mainSkillGroup}`,
        message: `Main skill group index ${build.mainSkillGroup} is out of range for ${build.skillGroups.length} skill group(s).`,
        fix: "Point mainSocketGroup to a valid enabled skill group containing the main active skill.",
      });
    } else if (!build.skillGroups[build.mainSkillGroup]!.enabled) {
      const grp = build.skillGroups[build.mainSkillGroup]!;
      violations.push({
        id: "disabled_main_skill_group",
        category: "skills",
        severity: "error",
        subject: grp.label,
        message: `Main skill group "${grp.label}" is disabled.`,
        fix: `Enable skill group "${grp.label}" or select an enabled main skill group.`,
      });
    }
  }

  if (build.activeWeaponSet !== undefined) {
    if (build.activeWeaponSet !== 1 && build.activeWeaponSet !== 2 && build.activeWeaponSet !== 3) {
      violations.push({
        id: "invalid_weapon_set",
        category: "skills",
        severity: "error",
        subject: `activeWeaponSet=${String(build.activeWeaponSet)}`,
        message: `Invalid active weapon set (${String(build.activeWeaponSet)}); PoE2 supports weapon sets 1, 2, or 3.`,
        fix: "Set active weapon set to 1, 2, or 3.",
      });
    } else if ((build.activeWeaponSet === 2 || build.activeWeaponSet === 3) && build.items.length > 0) {
      const targetSlotRe =
        build.activeWeaponSet === 2
          ? /^(?:Weapon 1|Weapon 2)\s+Swap$/i
          : /^(?:Weapon 1|Weapon 2)\s+Set 3$/i;
      const hasActiveWeapon = build.items.some((i) => targetSlotRe.test(i.slot));
      if (!hasActiveWeapon) {
        violations.push({
          id: "empty_active_weapon_set",
          category: "skills",
          severity: "error",
          subject: `Weapon Set ${build.activeWeaponSet}`,
          message: `Active weapon set is ${build.activeWeaponSet}, but no weapon is equipped in Weapon Set ${build.activeWeaponSet}.`,
          fix: `Equip a weapon in Weapon Set ${build.activeWeaponSet} or switch active weapon set back to 1.`,
        });
      }
    }
  }

  const wsNodeLists: ReadonlyArray<[string, number[] | undefined]> = [
    ["WeaponSet1", build.weaponSet1NodeIds],
    ["WeaponSet2", build.weaponSet2NodeIds],
    ["WeaponSet3", build.weaponSet3NodeIds],
  ];
  for (const [label, ids] of wsNodeLists) {
    if (!ids?.length) continue;
    const invalid = ids.filter((n) => !Number.isInteger(n) || n <= 0);
    if (invalid.length > 0) {
      violations.push({
        id: "invalid_weapon_set_nodes",
        category: "skills",
        severity: "error",
        subject: label,
        message: `${label} references ${invalid.length} invalid passive node id(s): ${invalid.slice(0, 5).join(", ")}.`,
        fix: `Remove invalid passive node id(s) from ${label}.`,
      });
    }
  }

  // 6. Config Honesty (unbacked_config_flags)
  const corpus = buildGeneratorCorpus(build, treeCtx.text);
  for (const check of CONFIG_FLAG_GENERATORS) {
    if (build.config[check.flag] !== true) continue;
    if (check.flag === "useFrenzyCharges" && hasEngageGreentuskFrenzyCombo(build)) continue;
    if (!check.pattern.test(corpus)) {
      unbacked_config_flags.push(check.flag);
      violations.push({
        id: `unbacked_config_${check.flag}`,
        category: "config",
        severity: "warning",
        subject: check.flag,
        message: `Config flag "${check.flag}" is enabled, but no matching generator was found in equipped gear, skills, supports, ascendancy, or passive tree.`,
        fix: `Untick "${check.flag}" in PoB Config (or add ${check.hint}) so DPS/defence numbers reflect sustained combat.`,
      });
    }
  }

  const violation_count = violations.filter((v) => v.severity === "error").length;
  const warning_count = violations.filter((v) => v.severity === "warning").length;

  const suggested_fixes: string[] = [];
  const seenFixes = new Set<string>();
  const orderedForFixes = [
    ...violations.filter((v) => v.severity === "error"),
    ...violations.filter((v) => v.severity === "warning"),
  ];
  for (const v of orderedForFixes) {
    if (!v.fix || seenFixes.has(v.fix)) continue;
    seenFixes.add(v.fix);
    suggested_fixes.push(v.fix);
  }

  return {
    passed: violation_count === 0,
    violation_count,
    warning_count,
    violations,
    unbacked_config_flags,
    suggested_fixes,
  };
}
