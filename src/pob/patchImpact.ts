import { POE2_MECHANICS_1_0 } from "../data/mechanics-1.0.js";
import { pickPositiveStat, pickStat, type ParsedPobBuild, type PobItemSlot } from "./parser.js";
import { POE2_REMOVED_SUPPORTS_1_0 } from "./supports.js";
import { analyzePobTree, type PobTreeAnalysis } from "./tree.js";

export type PatchImpactSeverity = "breaking" | "nerf" | "buff" | "changed" | "info";
export type PatchImpactCategory =
  | "gem"
  | "support"
  | "unique"
  | "rune"
  | "ascendancy"
  | "keystone"
  | "mechanic";

export interface PatchImpactFinding {
  severity: PatchImpactSeverity;
  category: PatchImpactCategory;
  subject: string;
  detail: string;
  action: string;
  source: string;
}

export interface PatchImpactResult {
  patch: string;
  summary: string;
  breaking_count: number;
  warning_count: number;
  findings: PatchImpactFinding[];
}

export interface AnalyzeBuildPatchImpactOptions {
  patch?: string;
}

interface RenamedSupportRule {
  match: RegExp;
  from: string;
  to: string;
  detail: string;
  action: string;
}

const RENAMED_SUPPORTS_1_0: readonly RenamedSupportRule[] = [
  {
    match: /^arcane\s+tempo(?:\s+(?:i|ii|iii|iv|v))?$/i,
    from: "Arcane Tempo",
    to: "Rapid Casting",
    detail: "Arcane Tempo was renamed to Rapid Casting (Rapid Casting I / II) in PoE2 1.0.0.",
    action: "Replace Arcane Tempo with Rapid Casting I or II in PoB and in-game.",
  },
  {
    match: /^martial\s+tempo(?:\s+(?:i|ii|iii|iv|v))?$/i,
    from: "Martial Tempo",
    to: "Rapid Attacks",
    detail: "Martial Tempo was renamed to Rapid Attacks (Rapid Attacks I / II) in PoE2 1.0.0 (Rapid Attacks III was removed).",
    action: "Replace Martial Tempo with Rapid Attacks I (+15% Attack Speed) or Rapid Attacks II (+25% Attack Speed).",
  },
  {
    match: /^concentrated\s+effect(?:\s+(?:i|ii|iii|iv|v))?$/i,
    from: "Concentrated Effect",
    to: "Concentrated Area",
    detail: "Concentrated Effect was renamed to Concentrated Area in PoE2 1.0.0 (+30% more Area Damage, -30% AoE).",
    action: "Update PoB support name from Concentrated Effect to Concentrated Area.",
  },
  {
    match: /^primal\s+armament(?:\s+(?:i|ii|iii|iv|v))?$/i,
    from: "Primal Armament",
    to: "Elemental Armament",
    detail: "Primal Armament was renamed to Elemental Armament (I / II) in PoE2 1.0.0 (Tier III became Elemental Conflux).",
    action: "Replace Primal Armament with Elemental Armament I or II (or Elemental Conflux for Tier III).",
  },
  {
    match: /^glaciation(?:\s+(?:i|ii|iii|iv|v))?$/i,
    from: "Glaciation",
    to: "Freeze",
    detail: "Glaciation was removed and replaced by the Freeze support gem (+50% more Freeze buildup) in PoE2 1.0.0.",
    action: "Replace Glaciation with Freeze support.",
  },
  {
    match: /^ambush$/i,
    from: "Ambush",
    to: "Find Weakness",
    detail: "Ambush was renamed to Find Weakness in PoE2 1.0.0 (inflicts 5 Critical Weakness on Hit against Full Life enemies instead of +100% more Crit).",
    action: "Update support to Find Weakness and adjust Critical Weakness / Crit expectations.",
  },
  {
    match: /^elemental\s+armament\s+iii$/i,
    from: "Elemental Armament III",
    to: "Elemental Conflux",
    detail: "Elemental Armament III was reworked and renamed to Elemental Conflux in PoE2 1.0.0 (+20% more Elemental Attack damage + 5% more per Elemental Ailment).",
    action: "Update support to Elemental Conflux.",
  },
  {
    match: /^projectile\s+deceleration(?:\s+(?:i|ii))?$/i,
    from: "Projectile Deceleration",
    to: "Heavy Projectiles I/II",
    detail: "Projectile Deceleration was renamed to Heavy Projectiles I/II in PoE2 1.0.0 (+10% / +15% more Projectile Damage).",
    action: "Update support name to Heavy Projectiles I or II.",
  },
];

interface RenamedGemRule {
  match: RegExp;
  from: string;
  to: string;
  detail: string;
  action: string;
}

const RENAMED_ACTIVE_GEMS_1_0: readonly RenamedGemRule[] = [
  {
    match: /^mirage\s+archer$/i,
    from: "Mirage Archer",
    to: "Projected Mirage",
    detail: "Mirage Archer was renamed to Projected Mirage in PoE2 1.0.0 (20% increased Reservation Efficiency quality).",
    action: "Update skill gem name to Projected Mirage.",
  },
  {
    match: /^galvanic\s+shards$/i,
    from: "Galvanic Shards",
    to: "Shockburst Shards",
    detail: "Galvanic Shards was renamed to Shockburst Shards in PoE2 1.0.0 (pulses on shocked enemies and can no longer Shock or Chain).",
    action: "Update gem to Shockburst Shards and ensure another skill or companion applies Shock.",
  },
  {
    match: /^shockburst\s+rounds$/i,
    from: "Shockburst Rounds",
    to: "Galvanic Rounds",
    detail: "Shockburst Rounds was renamed to Galvanic Rounds in PoE2 1.0.0 (emits chaining Lightning beams with 400% more chance to Shock).",
    action: "Update gem to Galvanic Rounds.",
  },
  {
    match: /^ruzhan'?s\s+trap$/i,
    from: "Ruzhan's Trap",
    to: "Ruzhan's Gambit",
    detail: "Ruzhan's Trap was renamed to Ruzhan's Gambit in PoE2 1.0.0.",
    action: "Update skill / ascendancy reference to Ruzhan's Gambit.",
  },
  {
    match: /^cast\s+on\s+(?:freeze|shock|ignite)$/i,
    from: "Cast on Freeze / Shock / Ignite",
    to: "Cast on Elemental Ailment",
    detail: "Legacy single-element trigger gems (Cast on Freeze, Cast on Shock, Cast on Ignite) were consolidated into Cast on Elemental Ailment in PoE2 1.0.0.",
    action: "Replace legacy trigger gem with unified Cast on Elemental Ailment and verify Spirit reservation and 100% Ailment-Threshold energy cap.",
  },
];

const REMOVED_SUPPORT_LOOKUP_1_0 = new Map(
  POE2_REMOVED_SUPPORTS_1_0.map((name) => [name.toLowerCase(), name] as const),
);

function stripSupportSuffix(name: string): string {
  return name.trim().replace(/\s+support$/i, "").trim();
}

function collectItemText(item: Pick<PobItemSlot, "implicits" | "explicits" | "raw">): string {
  return [...(item.implicits ?? []), ...(item.explicits ?? []), item.raw ?? ""].join("\n");
}

function isMinionBuild(build: ParsedPobBuild): boolean {
  const minionDps = pickStat(build.stats, "MinionTotalDPS", "MinionCombinedDPS", "MinionDPS");
  if (minionDps > 0) return true;
  return build.skillGroups.some(
    (g) =>
      g.enabled &&
      g.gems.some(
        (gm) =>
          gm.enabled &&
          /\b(?:raging\s+spirits|skeletal|summon|raise\s+zombie|spectre|unearth|hellhound|demon\s+magus|companion|minion)\b/i.test(
            gm.name,
          ),
      ),
  );
}

function addUniqueFinding(
  findings: PatchImpactFinding[],
  seenKeys: Set<string>,
  finding: PatchImpactFinding,
): void {
  const key = `${finding.category}:${finding.subject.toLowerCase()}:${finding.severity}:${finding.source.toLowerCase()}`;
  if (seenKeys.has(key)) return;
  seenKeys.add(key);
  findings.push(finding);
}

function scanGemsAndSupports(
  build: ParsedPobBuild,
  findings: PatchImpactFinding[],
  seenKeys: Set<string>,
): void {
  const minionBuild = isMinionBuild(build);
  const life = pickPositiveStat(build.stats, "Life");
  const es = pickPositiveStat(build.stats, "EnergyShield", "Spec:EnergyShield");
  const hasEsFocus = es >= 300 || (life === 1 && es > 0);

  let volatilityConfigHit =
    build.config.conditionVolatility === true ||
    Object.entries(build.configNumbers ?? {}).some(([k, v]) => /volatility/i.test(k) && v > 0) ||
    (build.customMods ?? []).some((line) => /\bvolatility\b/i.test(line));

  for (const group of build.skillGroups) {
    for (const gm of group.gems) {
      const rawName = gm.name.trim();
      if (!rawName) continue;
      const cleanName = stripSupportSuffix(rawName);
      const cleanLower = cleanName.toLowerCase();
      const disabledNote = !group.enabled || !gm.enabled ? " (currently disabled in PoB)" : "";

      if (/\bvolatility\b/i.test(cleanName)) {
        if (group.enabled && gm.enabled) volatilityConfigHit = false;
        addUniqueFinding(findings, seenKeys, {
          severity: "breaking",
          category: "support",
          subject: rawName,
          detail: `Volatility was completely removed in PoE2 1.0.0; all sources were removed and existing Volatility gems are deleted on login${disabledNote}.`,
          action: "Remove Volatility and replace with a legal 1.0.0 damage support.",
          source: "PoE2 1.0.0 Patch Notes (ailments-exposure-atlas-1-0)",
        });
        continue;
      }

      if (/\bcatharsis\b/i.test(cleanName)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "breaking",
          category: "support",
          subject: rawName,
          detail: `Catharsis support was removed in PoE2 1.0.0 and existing versions are deleted upon logging in${disabledNote}.`,
          action: "Remove Catharsis from the skill group and socket a legal 1.0.0 support.",
          source: "PoE2 1.0.0 Patch Notes (POE2_REMOVED_SUPPORTS_1_0)",
        });
        continue;
      }

      if (/^refutation$/i.test(cleanName)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "breaking",
          category: "gem",
          subject: rawName,
          detail: `Refutation was removed in PoE2 1.0.0 and can no longer be obtained${disabledNote}.`,
          action: "Remove Refutation from the build.",
          source: "PoE2 1.0.0 Patch Notes",
        });
        continue;
      }

      const renamedSupport = RENAMED_SUPPORTS_1_0.find((r) => r.match.test(cleanName));
      if (renamedSupport) {
        addUniqueFinding(findings, seenKeys, {
          severity: "changed",
          category: "support",
          subject: rawName,
          detail: `${renamedSupport.detail}${disabledNote}`,
          action: renamedSupport.action,
          source: "PoE2 1.0.0 Support Renames",
        });
        continue;
      }

      const removedCanonical = REMOVED_SUPPORT_LOOKUP_1_0.get(cleanLower);
      if (removedCanonical && cleanLower !== "glaciation") {
        const penHint = /penetration/i.test(removedCanonical)
          ? " Existing Fire/Cold/Lightning Penetration gems convert to unified Elemental Penetration."
          : "";
        addUniqueFinding(findings, seenKeys, {
          severity: "breaking",
          category: "support",
          subject: rawName,
          detail: `${removedCanonical} support was removed in PoE2 1.0.0${penHint}${disabledNote}.`,
          action: /penetration/i.test(removedCanonical)
            ? "Replace with unified Elemental Penetration support."
            : `Replace ${removedCanonical} with a legal 1.0.0 support from POE2_SUPPORT_CATALOG.`,
          source: "PoE2 1.0.0 Support Removals",
        });
        continue;
      }

      const renamedGem = RENAMED_ACTIVE_GEMS_1_0.find((r) => r.match.test(cleanName));
      if (renamedGem) {
        addUniqueFinding(findings, seenKeys, {
          severity: "changed",
          category: "gem",
          subject: rawName,
          detail: `${renamedGem.detail}${disabledNote}`,
          action: renamedGem.action,
          source: "PoE2 1.0.0 Gem Consolidation & Renames",
        });
        continue;
      }

      if (/^cast\s+on\s+elemental\s+ailment$/i.test(cleanName)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "info",
          category: "gem",
          subject: rawName,
          detail: "Unified Cast on Elemental Ailment trigger meta skill (replaces legacy Cast on Freeze/Shock/Ignite). PoE2 1.0.0 caps Energy generation scaled by enemy Ailment Threshold at 100%.",
          action: "Confirm ailment buildup remains reliable against Pinnacle bosses under the 100% energy cap.",
          source: "PoE2 1.0.0 Trigger Mechanics",
        });
      } else if (/^grim\s+feast$/i.test(cleanName)) {
        if (!minionBuild && hasEsFocus) {
          addUniqueFinding(findings, seenKeys, {
            severity: "breaking",
            category: "gem",
            subject: "Grim Feast",
            detail: `Grim Feast was reworked into a minion-only Spirit skill (collects remnants from dead Reviving Minions to re-summon minions) and NO LONGER grants Energy Shield or ES overflow${disabledNote}.`,
            action: "Remove Grim Feast from this non-minion Energy Shield build and reallocate its 30 Spirit (e.g. Ghost Dance or Arctic Armour).",
            source: "PoE2 Spirit Skill Rework (DEFAULT_POE2_SPIRIT_SKILLS)",
          });
        } else {
          addUniqueFinding(findings, seenKeys, {
            severity: minionBuild ? "changed" : "breaking",
            category: "gem",
            subject: "Grim Feast",
            detail: minionBuild
              ? `Grim Feast is minion-only and collects remnants from dead Reviving Minions to re-summon minions (no longer grants Energy Shield)${disabledNote}.`
              : `Grim Feast is minion-only (re-summons Reviving Minions) and no longer grants Energy Shield${disabledNote}.`,
            action: minionBuild
              ? "Ensure Reviving Minions are present and do not count Grim Feast toward ES sustain."
              : "Drop Grim Feast unless running Reviving Minions.",
            source: "PoE2 Spirit Skill Rework (DEFAULT_POE2_SPIRIT_SKILLS)",
          });
        }
      } else if (/^supercritical$/i.test(cleanName)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "nerf",
          category: "support",
          subject: rawName,
          detail: "Supercritical grants +75% increased Critical Damage Bonus in PoE2 1.0.0 (nerfed from +100%) with -20% Critical Hit Chance.",
          action: "Recalculate crit DPS with the +75% Critical Damage Bonus value.",
          source: "PoE2 1.0.0 Support Balance (POE2_SUPPORT_CATALOG)",
        });
      } else if (/^controlled\s+destruction$/i.test(cleanName)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "buff",
          category: "support",
          subject: rawName,
          detail: "Controlled Destruction was buffed in PoE2 1.0.0 to +30% more Spell Hit Damage (up from +25%, non-crit).",
          action: "Verify updated +30% more Spell Hit multiplier in PoB.",
          source: "PoE2 1.0.0 Support Balance (POE2_SUPPORT_CATALOG)",
        });
      } else if (/^rakiata'?s\s+flow$/i.test(cleanName)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "changed",
          category: "support",
          subject: "Rakiata's Flow",
          detail: "PoE2 1.0.0 drift warning: Rakiata's Flow supports Empowered Spells or Attacks only and inverts target Elemental Resistances. Pairing it with Exposure, Elemental curses, or Elemental Penetration wastes or reduces damage, and PoB sheet DPS may mis-model uptime.",
          action: "Drop conflicting Elemental Exposure/curses/penetration on the inverted element and verify Empowered uptime in PoB.",
          source: "PoE2 1.0.0 Lineage Support Drift",
        });
      } else if (/^uhtred'?s\s+constellation$/i.test(cleanName)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "changed",
          category: "support",
          subject: "Uhtred's Constellation",
          detail: "PoE2 1.0.0 drift warning: Uhtred's Constellation has 1.0 scaling/interaction drift that PoB2 sheet DPS may not model accurately against Pinnacle bosses.",
          action: "Verify current 1.0.0 gem/item wording and live PoB2 calculation output instead of relying on pre-1.0 assumptions.",
          source: "PoE2 1.0.0 Drift Warning",
        });
      } else if (/^brutality(?:\s+(?:i|ii))?$/i.test(cleanName)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "changed",
          category: "support",
          subject: rawName,
          detail: "PoE2 1.0.0 drift warning: Brutality I/II grants 25–30% of Damage as Extra Physical Damage with 50% less Elemental Damage (no longer a pure 'deal no Elemental Damage' multiplier; Tier III renamed Pure Brutality).",
          action: "Check physical/elemental split scaling and PoB2 support tier naming against 1.0.0 values.",
          source: "PoE2 1.0.0 Support Balance (POE2_SUPPORT_CATALOG)",
        });
      } else if (/^muster(?:\s+(?:i|ii|iii))?$/i.test(cleanName)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "changed",
          category: "support",
          subject: "Muster",
          detail: "PoE2 1.0.0 drift warning: Muster scales with distinct active Reviving Minion types — PoB2 sheet DPS can drift when minions die, despawn, or overlap differently in Pinnacle arenas.",
          action: "Confirm the exact count of distinct persistent Reviving Minions active during boss fights.",
          source: "PoE2 1.0.0 Minion Support Drift",
        });
      } else if (/^explosive\s+shot$/i.test(cleanName)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "changed",
          category: "gem",
          subject: rawName,
          detail: "In Patch 1.0.0c, Explosive Shot quality changed to 0–20% more Reload Speed (previously 0–30% more Ignite Magnitude).",
          action: "Review quality investment if scaling Ignite rather than Reload Speed.",
          source: "PoE2 1.0.0c Patch Notes (patch-1-0-0c-changes)",
        });
      } else if (/^(?:tornado\s+shot|blazing\s+vortex|tempest\s+of\s+the\s+snowy\s+peaks)$/i.test(cleanName)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "changed",
          category: "gem",
          subject: rawName,
          detail: "In Patches 1.0.0b/1.0.0c, Tornados and Blazing Vortex can no longer copy Returning Projectiles.",
          action: "Do not rely on Returning Projectiles copying via Tornados or Blazing Vortex.",
          source: "PoE2 1.0.0b / 1.0.0c Patch Notes",
        });
      } else if (/^(?:living\s+bomb|untether|the\s+master'?s\s+reach|ruzhan'?s\s+brand)$/i.test(cleanName)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "buff",
          category: "gem",
          subject: rawName,
          detail: "Patch 1.0.0c enabled Spell Cascade support for Living Bomb, The Master's Reach (Untether), and Ruzhan's Brand.",
          action: "Consider testing Spell Cascade for AoE overlap or clear.",
          source: "PoE2 1.0.0c Patch Notes",
        });
      } else if (/^cyclone$/i.test(cleanName)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "buff",
          category: "gem",
          subject: rawName,
          detail: "Patch 1.0.1 increased Cyclone base damage by ~28% and shortened its minimum channel time.",
          action: "Re-import or update PoB2 to 0.28.1+ to reflect 1.0.1 Cyclone scaling.",
          source: "PoE2 1.0.1 Patch Notes (patch-1-0-1-notable-updates)",
        });
      } else if (/^herald\s+of\s+plague$/i.test(cleanName)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "buff",
          category: "gem",
          subject: rawName,
          detail: "Patch 1.0.1 buffed Herald of Plague to spread Poison to 3–5 targets (up from 1).",
          action: "Verify updated Herald of Plague clear coverage in 1.0.1.",
          source: "PoE2 1.0.1 Patch Notes (patch-1-0-1-notable-updates)",
        });
      }
    }
  }

  if (volatilityConfigHit) {
    addUniqueFinding(findings, seenKeys, {
      severity: "breaking",
      category: "mechanic",
      subject: "Volatility (Config / Custom Mods)",
      detail: "Volatility is enabled in PoB config or custom mods, but all Volatility mechanics were removed in PoE2 1.0.0.",
      action: "Remove Volatility config flags / custom modifiers so PoB DPS is not artificially inflated.",
      source: "PoE2 1.0.0 Patch Notes (ailments-exposure-atlas-1-0)",
    });
  }
}

function scanRunesAndCores(
  build: ParsedPobBuild,
  findings: PatchImpactFinding[],
  seenKeys: Set<string>,
): void {
  const quipolatlSlots: string[] = [];

  for (const item of build.items) {
    const runes = item.runes ?? [];
    for (const rawRune of runes) {
      const rune = rawRune.trim();
      if (!rune) continue;

      // Exact legacy "Vision Rune" ONLY — never flag Perfect/Greater/Lesser Vision Rune.
      if (/^vision\s+rune$/i.test(rune)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "breaking",
          category: "rune",
          subject: "Vision Rune",
          detail: `Legacy "Vision Rune" in ${item.slot} (${item.name}) is no longer obtainable in PoE2 1.0.0 (Perfect/Greater/Lesser Vision Runes are separate tiers).`,
          action: `Replace legacy Vision Rune in ${item.slot} with a valid 1.0.0 Rune or Soul Core.`,
          source: "PoE2 1.0.0 Socketables (removed-ritual-omens-abyss-1-0)",
        });
      } else if (/^(?:lesser\s+|greater\s+)?tempered\s+rune$/i.test(rune)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "breaking",
          category: "rune",
          subject: rune,
          detail: `${rune} in ${item.slot} (${item.name}) is not in Path of Exile 2 1.0 and is no longer obtainable.`,
          action: `Remove ${rune} from ${item.slot} and replace it with a valid 1.0 rune (for physical weapons: Lesser Iron Rune / Iron Rune / Greater Iron Rune / Perfect Iron Rune).`,
          source: "PoE2 1.0.0 Socketables (POE2_REMOVED_RUNES)",
        });
      } else if (/^legacy\s+of\s+kingsguard(?:\s+rune)?$/i.test(rune)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "breaking",
          category: "rune",
          subject: rune,
          detail: `${rune} in ${item.slot} is disabled in PoE2 1.0.0.`,
          action: `Replace ${rune} in ${item.slot}.`,
          source: "PoE2 1.0.0 Socketables",
        });
      } else if (/^rune\s+of\s+the\s+ancients$/i.test(rune)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "breaking",
          category: "rune",
          subject: rune,
          detail: `Rune of the Ancients in ${item.slot} was removed in PoE2 1.0.0.`,
          action: `Replace Rune of the Ancients in ${item.slot}.`,
          source: "PoE2 1.0.0 Socketables (POE2_REMOVED_RUNES)",
        });
      } else if (/^rune\s+of\s+acrobatics$/i.test(rune)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "changed",
          category: "rune",
          subject: "Rune of Acrobatics",
          detail: `Rune of Acrobatics in ${item.slot} was renamed to Rune of Liberation (+1 Charm Slot in Weapons; max 6 Charm Slots) in PoE2 1.0.0.`,
          action: "Update reference to Rune of Liberation.",
          source: "PoE2 1.0.0 Socketables",
        });
      } else if (/^fox\s+idol$/i.test(rune)) {
        const inBody = /^body\s+armour$/i.test(item.slot);
        addUniqueFinding(findings, seenKeys, {
          severity: inBody ? "nerf" : "changed",
          category: "rune",
          subject: "Fox Idol",
          detail: inBody
            ? `Fox Idol socketed in ${item.slot} (${item.name}) no longer grants the benefits of its own Bonded Modifier when socketed into Body Armour in PoE2 1.0.0.`
            : `Fox Idol in ${item.slot} cannot grant its own Bonded Modifier if moved into Body Armour in PoE2 1.0.0.`,
          action: inBody
            ? "Replace Fox Idol in Body Armour or rely only on non-Bonded effects."
            : "Keep Fox Idol out of Body Armour.",
          source: "PoE2 1.0.0 Idol Changes (POE2_RUNES_AND_CORES)",
        });
      } else if (/^idol\s+of\s+thruldana$/i.test(rune)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "changed",
          category: "rune",
          subject: "Idol of Thruldana",
          detail: `Idol of Thruldana in ${item.slot} grants +1 maximum Poison on target, and Poisons you inflict deal Damage 10% slower in PoE2 1.0.0 (previously 25% reduced Poison Duration).`,
          action: "Update Poison DPS/duration math to 10% slower Poison damage.",
          source: "PoE2 1.0.0 Idol Changes (POE2_RUNES_AND_CORES)",
        });
      } else if (/^idol\s+of\s+maxarius$/i.test(rune)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "buff",
          category: "rune",
          subject: "Idol of Maxarius",
          detail: `Idol of Maxarius in ${item.slot} was buffed in PoE2 1.0.0 to +0.30 Flask Charges per second on Sceptres (up from +0.20).`,
          action: "Account for +0.30 Flask Charges/sec sustain in 1.0.0.",
          source: "PoE2 1.0.0 Idol Changes (POE2_RUNES_AND_CORES)",
        });
      } else if (/^legacy\s+of\s+lifesprig(?:\s+rune)?$/i.test(rune)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "nerf",
          category: "rune",
          subject: "Legacy of Lifesprig Rune",
          detail: `Legacy of Lifesprig Rune in ${item.slot} no longer grants +2 to Level of all Spell Skills in PoE2 1.0.0; it is Socket-Bound and makes your next plant skill Overgrown after spending 200 Mana.`,
          action: "Recalculate Spell skill levels and replace if not using a plant skill.",
          source: "PoE2 1.0.0 Socketables (removed-ritual-omens-abyss-1-0)",
        });
      } else if (/^soul\s+core\s+of\s+quipolatl$/i.test(rune)) {
        quipolatlSlots.push(item.slot);
      } else if (/^warding\s+rune\s+of\s+equinox$/i.test(rune)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "nerf",
          category: "rune",
          subject: "Warding Rune of Equinox",
          detail: `Warding Rune of Equinox in ${item.slot} applies 60% less Mana Regeneration Rate in PoE2 1.0.0 (up from 40%).`,
          action: "Verify Mana Regeneration sustain after the 60% penalty.",
          source: "PoE2 1.0.0 Socketables",
        });
      } else if (/^medved'?s\s+tending$/i.test(rune)) {
        addUniqueFinding(findings, seenKeys, {
          severity: "nerf",
          category: "rune",
          subject: "Medved's Tending",
          detail: `Medved's Tending in ${item.slot} rolls 1–15% increased Life/Mana/Spirit in PoE2 1.0.0 (down from 1–20%).`,
          action: "Verify expected Life/Mana/Spirit scaling on 1.0.0 copies.",
          source: "PoE2 1.0.0 Socketables",
        });
      }
    }
  }

  if (quipolatlSlots.length > 1) {
    addUniqueFinding(findings, seenKeys, {
      severity: "breaking",
      category: "rune",
      subject: "Soul Core of Quipolatl",
      detail: `Soul Core of Quipolatl is socketed ${quipolatlSlots.length} times (${quipolatlSlots.join(", ")}), but PoE2 1.0.0 enforces "Limited to: 1".`,
      action: "Keep only 1 Soul Core of Quipolatl socketed across all gear and replace the extras.",
      source: "PoE2 1.0.0 Socketable Limits (POE2_SOCKETABLE_LIMITS)",
    });
  } else if (quipolatlSlots.length === 1) {
    addUniqueFinding(findings, seenKeys, {
      severity: "info",
      category: "rune",
      subject: "Soul Core of Quipolatl",
      detail: `Soul Core of Quipolatl in ${quipolatlSlots[0]} is Limited to 1 in PoE2 1.0.0 (valid single copy).`,
      action: "Do not socket a second Soul Core of Quipolatl.",
      source: "PoE2 1.0.0 Socketable Limits (POE2_SOCKETABLE_LIMITS)",
    });
  }
}

interface UniqueRule {
  match: RegExp;
  subject: string;
  severity: (modText: string, item: PobItemSlot) => PatchImpactSeverity;
  detail: (slot: string, modText: string) => string;
  action: string;
  source: string;
}

const UNIQUE_IMPACT_RULES: readonly UniqueRule[] = [
  {
    match: /aerisvane'?s\s+wings/i,
    subject: "Aerisvane's Wings -> Pledge of Absolution",
    severity: () => "changed",
    detail: (slot) => `Aerisvane's Wings (${slot}) was renamed to Pledge of Absolution in 1.0.0 (lost Decimating Strike and +20–30 Int; reworked around Armour Break and Deflection Rating).`,
    action: "Check Int requirements and rework around Armour Break / Deflection.",
    source: "PoE2 1.0.0 Unique Reworks (unique-items-1-0)",
  },
  {
    match: /infernoclasp/i,
    subject: "Infernoclasp -> Molten Tenet",
    severity: () => "changed",
    detail: (slot) => `Infernoclasp (${slot}) was renamed and reworked to Molten Tenet in 1.0.0 (Fire Res, Armour applies to Fire, 10% Physical as Extra Fire).`,
    action: "Review updated Molten Tenet modifiers.",
    source: "PoE2 1.0.0 Unique Reworks (unique-items-1-0)",
  },
  {
    match: /kingsguard/i,
    subject: "Kingsguard -> The Biting Gale",
    severity: () => "changed",
    detail: (slot) => `Kingsguard (${slot}) was renamed and reworked to The Biting Gale in 1.0.0 (Deflect all Hits while you have Endurance Charges, losing 1 charge per deflected hit).`,
    action: "Verify Endurance Charge sustain for deflection uptime.",
    source: "PoE2 1.0.0 Unique Reworks (unique-items-1-0)",
  },
  {
    match: /the\s+dancing\s+mirage/i,
    subject: "The Dancing Mirage -> Vow of Noama",
    severity: () => "changed",
    detail: (slot) => `The Dancing Mirage (${slot}) was renamed and reworked to Vow of Noama in 1.0.0 (grants Dancing Mirages skill and 10 Tailwind stacks).`,
    action: "Update item reference to Vow of Noama.",
    source: "PoE2 1.0.0 Unique Reworks (unique-items-1-0)",
  },
  {
    match: /sacred\s+flame/i,
    subject: "Sacred Flame",
    severity: (modText) => (/50%\s+reduced\s+spirit/i.test(modText) ? "info" : "nerf"),
    detail: (slot, modText) =>
      /50%\s+reduced\s+spirit/i.test(modText)
        ? `Sacred Flame (${slot}) reflects the 1.0.0 50% reduced Spirit roll.`
        : `Sacred Flame (${slot}) lacks "50% reduced Spirit": newly dropped 1.0.0 copies roll 50% reduced Spirit (pre-1.0 legacy copies retain full Spirit).`,
    action: "Verify Spirit budget if buying a 1.0.0 league copy of Sacred Flame.",
    source: "PoE2 1.0.0 Unique Balance (unique-items-1-0)",
  },
  {
    match: /alpha'?s\s+howl/i,
    subject: "Alpha's Howl",
    severity: (modText) => (/\+(?:6[1-9]|[7-9]\d|1\d\d)\s+(?:to\s+)?spirit/i.test(modText) ? "nerf" : "info"),
    detail: (slot, modText) =>
      /\+(?:6[1-9]|[7-9]\d|1\d\d)\s+(?:to\s+)?spirit/i.test(modText)
        ? `Alpha's Howl (${slot}) lists >60 legacy Spirit; 1.0.0 rolls +60 Spirit (down from +100) and adds Werewolf Pack & Packleader.`
        : `Alpha's Howl (${slot}) updated in 1.0.0 to +60 Spirit plus Werewolf Pack & Packleader.`,
    action: "Budget for +60 Spirit rather than +100 Spirit in 1.0.0.",
    source: "PoE2 1.0.0 Unique Balance (unique-items-1-0)",
  },
  {
    match: /melting\s+maelstrom/i,
    subject: "Melting Maelstrom",
    severity: () => "nerf",
    detail: (slot) => `Melting Maelstrom (${slot}) is capped at 1 active Flask Effect instance at a time in PoE2 1.0.0 (previously unlimited), and deals unblockable Chaos self-damage (cannot be mitigated by Block or Evasion; requires Chaos Resistance or Chaos Inoculation).`,
    action: "Do not stack multiple Melting Maelstrom activations and ensure Chaos Resistance or CI mitigates its unblockable Chaos self-damage.",
    source: "PoE2 1.0.0 Unique Balance (unique-items-1-0)",
  },
  {
    match: /uhtred'?s\s+constellation/i,
    subject: "Uhtred's Constellation",
    severity: () => "changed",
    detail: (slot) => `PoE2 1.0.0 drift warning: Uhtred's Constellation (${slot}) has 1.0 scaling/interaction drift that PoB2 sheet DPS may not model accurately against Pinnacle bosses.`,
    action: "Verify current 1.0.0 modifier wording and live PoB2 calculation output.",
    source: "PoE2 1.0.0 Drift Warning",
  },
  {
    match: /olroth'?s\s+resolve/i,
    subject: "Olroth's Resolve",
    severity: () => "changed",
    detail: (slot) => `Olroth's Resolve (${slot}) was reworked in 1.0.0: loses 50% of Current Runic Ward when the effect ends to gain 200% of that amount as Guard for 10s.`,
    action: "Adjust Guard/Ward recovery expectations for the 1.0.0 rework.",
    source: "PoE2 1.0.0 Unique Reworks (unique-items-1-0)",
  },
  {
    match: /brass\s+dome/i,
    subject: "The Brass Dome",
    severity: () => "nerf",
    detail: (slot) => `The Brass Dome (${slot}) rolls -10% to -5% to all Maximum Elemental Resistances in PoE2 1.0.0 (nerfed from -5% to -1%).`,
    action: "Account for lower maximum elemental resistance cap.",
    source: "PoE2 1.0.0 Unique Balance (unique-items-1-0)",
  },
  {
    match: /rathpith\s+globe/i,
    subject: "Rathpith Globe",
    severity: () => "changed",
    detail: (slot) => `Rathpith Globe (${slot}) grants 1% increased Spell Critical Hit Chance (down from 3%) and 7% increased Spell Damage (up from 6%) per 100 Maximum Life in 1.0.0.`,
    action: "Recalculate Spell Crit Chance vs Spell Damage scaling.",
    source: "PoE2 1.0.0 Unique Balance (unique-items-1-0)",
  },
  {
    match: /doryani'?s\s+prototype/i,
    subject: "Doryani's Prototype",
    severity: () => "nerf",
    detail: (slot) => `Doryani's Prototype (${slot}) rolls -20% to -40% Lightning Resistance in 1.0.0 (existing copies unaffected; cannot gain cultivated Lightning Res).`,
    action: "Verify enemy Lightning Resistance floor and Lightning damage mitigation.",
    source: "PoE2 1.0.0 Unique Balance (unique-items-1-0)",
  },
  {
    match: /tangletongue/i,
    subject: "Tangletongue",
    severity: () => "nerf",
    detail: (slot) => `Tangletongue (${slot}) rolls +4–6% Critical Hit Chance in PoE2 1.0.0 (down from +5–8%).`,
    action: "Check crit cap with updated 1.0.0 base crit rolls.",
    source: "PoE2 1.0.0 Unique Balance (unique-items-1-0)",
  },
  {
    match: /blackflame/i,
    subject: "Blackflame",
    severity: () => "nerf",
    detail: (slot) => `Blackflame (${slot}) Withered now only increases Fire Hit Damage Taken (previously all Fire Damage Taken, reducing Ignite scaling).`,
    action: "Re-evaluate Ignite DPS if scaling Fire DoT via Blackflame Withered.",
    source: "PoE2 1.0.0 Unique Balance (unique-items-1-0)",
  },
  {
    match: /cadiro'?s\s+gambit/i,
    subject: "Cadiro's Gambit",
    severity: () => "nerf",
    detail: (slot) => `Cadiro's Gambit (${slot}) removed +60% increased Damage per Chain on Crescendo Arrows and changed Diamond Arrows from guaranteed Crits to Lucky Critical Hit Chance in 1.0.0.`,
    action: "Recalculate effective crit and chain scaling on Cadiro's Gambit.",
    source: "PoE2 1.0.0 Unique Balance (unique-items-1-0)",
  },
  {
    match: /atsak'?s\s+sight/i,
    subject: "Atsak's Sight",
    severity: () => "changed",
    detail: (slot) => `Atsak's Sight (${slot}) was changed in 1.0.0c to "Ambushing Hits inflict Poison" (no longer Critical Hits Poison).`,
    action: "Verify Poison application method if relying on crits rather than Ambushing Hits.",
    source: "PoE2 1.0.0c Patch Notes (patch-1-0-0c-changes)",
  },
  {
    match: /prism\s+of\s+belief/i,
    subject: "Prism of Belief",
    severity: () => "info",
    detail: (slot) => `Prism of Belief (${slot}) was updated in Patch 1.0.0b so new 1.0 skills and Rhoa Mount can roll on it.`,
    action: "No breaking change for existing rolls; 1.0 skills are now available on new drops.",
    source: "PoE2 1.0.0b Patch Notes (patch-1-0-0b-changes)",
  },
  {
    match: /against\s+the\s+darkness/i,
    subject: "Against the Darkness",
    severity: (modText) => (/\+(?:9|10|11|12)\s+(?:to\s+)?spirit/i.test(modText) ? "nerf" : "changed"),
    detail: (slot) => `Against the Darkness (${slot}) Notable Spirit is capped at +6–8 in 1.0.0 (down from +8–12) and all Radius Jewel radii decreased by 30%.`,
    action: "Verify which Notables remain inside the 30% smaller radius and adjust Spirit budget.",
    source: "PoE2 1.0.0 Jewel Overhaul (crit-jewels-gloves-armour-overhaul-1-0)",
  },
  {
    match: /headhunter/i,
    subject: "Headhunter",
    severity: () => "changed",
    detail: (slot) => `Headhunter (${slot}) grants +10–20 Str/Dex in 1.0.0 (down from +20–40) and can roll a Corruption Enchantment replacing one stolen modifier.`,
    action: "Check Str/Dex attribute requirements if relying on Headhunter's implicit/explicit attributes.",
    source: "PoE2 1.0.0 Unique Balance (skills-totems-minions-qol-1-0)",
  },
  {
    match: /igniferis/i,
    subject: "Igniferis",
    severity: () => "changed",
    detail: (slot) => `Igniferis (${slot}) was updated in Patch 1.0.0c (recovers 4 Life per 0.5 Life Regen/s every 4s; Warmth quality grants 0–10% increased speed of Recoup Effects).`,
    action: "Review Life recovery / Recoup expectations.",
    source: "PoE2 1.0.0c Patch Notes (patch-1-0-0c-changes)",
  },
  {
    match: /winter'?s\s+bite/i,
    subject: "Winter's Bite",
    severity: () => "nerf",
    detail: (slot) => `Winter's Bite (${slot}) was nerfed in Patch 1.0.1 so its guaranteed Freeze on Opening Blows can only trigger once per enemy.`,
    action: "Do not rely on Winter's Bite for permanent boss-freeze loops; re-evaluate defensive freeze layers.",
    source: "PoE2 1.0.1 Patch Notes (patch-1-0-1-notable-updates)",
  },
];

function scanItemsAndUniques(
  build: ParsedPobBuild,
  findings: PatchImpactFinding[],
  seenKeys: Set<string>,
): void {
  const allEntries: Array<{ slot: string; item: PobItemSlot }> = [
    ...build.items.map((item) => ({ slot: item.slot, item })),
    ...(build.jewels ?? []).map((j) => ({
      slot: `Jewel #${j.nodeId}`,
      item: {
        slot: `Jewel #${j.nodeId}`,
        name: j.name,
        base: j.base,
        rarity: j.rarity,
        raw: j.raw,
        implicits: j.implicits,
        explicits: j.explicits,
      } satisfies PobItemSlot,
    })),
  ];

  for (const { slot, item } of allEntries) {
    const modText = collectItemText(item);
    for (const rule of UNIQUE_IMPACT_RULES) {
      if (rule.match.test(item.name)) {
        addUniqueFinding(findings, seenKeys, {
          severity: rule.severity(modText, item),
          category: "unique",
          subject: rule.subject,
          detail: rule.detail(slot, modText),
          action: rule.action,
          source: rule.source,
        });
      }
    }

    if (item.rarity === "unique" && /\bruneforged\b/i.test(`${item.name} ${item.base}`)) {
      addUniqueFinding(findings, seenKeys, {
        severity: "changed",
        category: "unique",
        subject: `${item.name} (${item.base})`,
        detail: `Runeforged Unique upgrade bases in ${slot} were renamed to Runemastered in PoE2 1.0.0.`,
        action: "Search Trade2 / PoB using the Runemastered base name.",
        source: "PoE2 1.0.0 Unique Renames (unique-items-1-0)",
      });
    }

    if (/quiver/i.test(`${slot} ${item.base}`) && /\+\s*([2-9])\s+to\s+Level\s+of\s+all\s+Projectile\s+Skills/i.test(modText)) {
      addUniqueFinding(findings, seenKeys, {
        severity: "breaking",
        category: "mechanic",
        subject: `Quiver +2 Projectile Skills (${slot})`,
        detail: `${item.name} in ${slot} lists +2+ to Level of all Projectile Skills, which is disabled on Quivers in PoE2 1.0.0 (capped at +1).`,
        action: "Adjust Quiver mod to +1 to Level of all Projectile Skills for 1.0.0 league planning.",
        source: "PoE2 1.0.0 Slot Caps (herald-of-ice-granted-skills-quivers-1-0)",
      });
    }

    if (/blood\s+marked/i.test(modText)) {
      addUniqueFinding(findings, seenKeys, {
        severity: "buff",
        category: "mechanic",
        subject: `Blood Marked (${slot})`,
        detail: `Patch 1.0.0c buffed the Blood Marked Physical Attack Damage Leeched as Life on Opening Blow modifier from 1% to 30% (Divine-updateable).`,
        action: "Use a Divine Orb on pre-1.0.0c Blood Marked gear if still rolling 1%.",
        source: "PoE2 1.0.0c Patch Notes (patch-1-0-0c-changes)",
      });
    }
  }
}

function scanAscendancyAndKeystones(
  build: ParsedPobBuild,
  tree: PobTreeAnalysis | null,
  findings: PatchImpactFinding[],
  seenKeys: Set<string>,
): void {
  const keystoneNames = new Set<string>(tree?.keystones.map((k) => k.name) ?? []);
  const notableNames = new Set<string>([
    ...(tree?.notables.map((n) => n.name) ?? []),
    ...(tree?.ascendancy_notables.map((a) => a.name) ?? []),
  ]);
  for (const mod of build.customMods ?? []) {
    if (/pain\s+attunement/i.test(mod)) keystoneNames.add("Pain Attunement");
    if (/unwavering\s+stance/i.test(mod)) keystoneNames.add("Unwavering Stance");
    if (/dance\s+with\s+death/i.test(mod)) keystoneNames.add("Dance with Death");
  }

  for (const ks of keystoneNames) {
    if (/^pain\s+attunement$/i.test(ks)) {
      addUniqueFinding(findings, seenKeys, {
        severity: "changed",
        category: "keystone",
        subject: "Pain Attunement",
        detail: "Pain Attunement was reworked in 1.0.0: grants 20% more Damage for 8s when Hit on Low Life, and Hits against you have 50% more Critical Damage Bonus (replaces old 30% more Spell Damage on Low Life).",
        action: "Verify Low Life hit recovery / crit mitigation with the reworked Pain Attunement.",
        source: "PoE2 1.0.0 Keystone Reworks (passive-tree-keystones-1-0)",
      });
    } else if (/^unwavering\s+stance$/i.test(ks)) {
      addUniqueFinding(findings, seenKeys, {
        severity: "changed",
        category: "keystone",
        subject: "Unwavering Stance",
        detail: "Unwavering Stance was reworked in 1.0.0: cannot be Light Stunned, Sprinting hits build 35% Heavy Stun instead of Heavy Stunning, and Sprint bonus is halved.",
        action: "Account for halved Sprint bonus and Heavy Stun buildup.",
        source: "PoE2 1.0.0 Keystone Reworks (passive-tree-keystones-1-0)",
      });
    } else if (/^dance\s+with\s+death$/i.test(ks)) {
      addUniqueFinding(findings, seenKeys, {
        severity: "changed",
        category: "keystone",
        subject: "Dance with Death",
        detail: "Dance with Death moved to Duelist in 1.0.0 with updated Parry / Heavy Stun mechanics.",
        action: "Check passive tree pathing and Parry timings.",
        source: "PoE2 1.0.0 Keystone Reworks (passive-tree-keystones-1-0)",
      });
    }
  }

  const asc = build.ascendancy.trim();
  const hasNotable = (re: RegExp) => [...notableNames].some((n) => re.test(n));

  if (/blood\s+mage/i.test(asc)) {
    if (hasNotable(/gore\s+spike/i)) {
      addUniqueFinding(findings, seenKeys, {
        severity: "breaking",
        category: "ascendancy",
        subject: "Blood Mage — Gore Spike",
        detail: "Gore Spike was removed from Blood Mage in PoE2 1.0.0.",
        action: "Respec out of Gore Spike into Blood Barbs (Exsanguinate), Sanguine Tides (Blood Reservoir), or Dominion of Blood.",
        source: "PoE2 1.0.0 Ascendancy Reworks (ascendancy-reworks-1-0)",
      });
    } else {
      addUniqueFinding(findings, seenKeys, {
        severity: "info",
        category: "ascendancy",
        subject: "Blood Mage",
        detail: "Blood Mage was updated in 1.0.0 (Gore Spike removed; Blood Barbs grants Exsanguinate, Sanguine Tides reworked to Blood Reservoir, added Dominion of Blood).",
        action: "Confirm ascendancy notables match 1.0.0 tree.",
        source: "PoE2 1.0.0 Ascendancy Reworks (ascendancy-reworks-1-0)",
      });
    }
  } else if (/infernalist/i.test(asc)) {
    const removedNodes = ["Bringer of Flame", "Grinning Immolation", "Seething Body"].filter((n) =>
      hasNotable(new RegExp(`^${n}$`, "i")),
    );
    if (removedNodes.length > 0) {
      addUniqueFinding(findings, seenKeys, {
        severity: "breaking",
        category: "ascendancy",
        subject: `Infernalist (${removedNodes.join(", ")})`,
        detail: `Removed Infernalist ascendancy notable(s) detected: ${removedNodes.join(", ")} were removed in PoE2 1.0.0.`,
        action: "Respec into Loyal Pack, Vassal of K'Tash, or Infernal Covenant.",
        source: "PoE2 1.0.0 Ascendancy Reworks (ascendancy-reworks-1-0)",
      });
    }
    if (hasNotable(/beidat/i)) {
      addUniqueFinding(findings, seenKeys, {
        severity: "nerf",
        category: "ascendancy",
        subject: "Infernalist — Beidat's Reservation",
        detail: "Beidat's Gaze, Beidat's Hand, and Beidat's Will each reserve 33% of Maximum Life in 1.0.0 (up from 25%).",
        action: "Verify unreserved Life pool after the 33% reservation change.",
        source: "PoE2 1.0.0 Ascendancy Reworks (ascendancy-reworks-1-0)",
      });
    }
  } else if (/witch\s*hunter/i.test(asc)) {
    addUniqueFinding(findings, seenKeys, {
      severity: "nerf",
      category: "ascendancy",
      subject: "Witch Hunter — Sorcery Ward",
      detail: "Sorcery Ward (Obsessive Rituals) absorbs Elemental Damage equal to 30% of Armour and Evasion Rating, capped at 5,000 in 1.0.0 (down from 32,000).",
      action: "Do not scale Armour/Evasion expecting >5,000 Sorcery Ward barrier.",
      source: "PoE2 1.0.0 Ascendancy Reworks (ascendancy-reworks-1-0)",
    });
  } else if (/acolyte\s+of\s+chayula/i.test(asc)) {
    if (hasNotable(/inner\s+turmoil/i)) {
      addUniqueFinding(findings, seenKeys, {
        severity: "breaking",
        category: "ascendancy",
        subject: "Acolyte of Chayula — Inner Turmoil",
        detail: "Inner Turmoil was removed from Acolyte of Chayula in PoE2 1.0.0.",
        action: "Respec into Herald of the Dreamer, Order of the Keepers, Shared Teachings, or Unravelling.",
        source: "PoE2 1.0.0 Ascendancy Reworks (ascendancy-reworks-1-0)",
      });
    } else {
      addUniqueFinding(findings, seenKeys, {
        severity: "changed",
        category: "ascendancy",
        subject: "Acolyte of Chayula",
        detail: "Acolyte of Chayula was reworked in 1.0.0 (Inner Turmoil removed; Herald of the Dreamer, Order of the Keepers, Shared Teachings, Unravelling, and Chayula's Gift added).",
        action: "Review updated 1.0.0 Chayula ascendancy pathing.",
        source: "PoE2 1.0.0 Ascendancy Reworks (ascendancy-reworks-1-0)",
      });
    }
  } else if (/martial\s+artist/i.test(asc)) {
    addUniqueFinding(findings, seenKeys, {
      severity: "nerf",
      category: "ascendancy",
      subject: "Martial Artist",
      detail: "Martial Artist updated in 1.0.0: Hollow Form cannot gain Power Charges while active, and Fist of Stone crit/AoE/ES recharge bonuses were nerfed.",
      action: "Verify Power Charge generation and crit/ES breakpoints.",
      source: "PoE2 1.0.0 Ascendancy Reworks (ascendancy-reworks-1-0)",
    });
  }

  if (tree && tree.empty_jewel_sockets > 0) {
    addUniqueFinding(findings, seenKeys, {
      severity: "info",
      category: "mechanic",
      subject: `Passive Tree Jewel Sockets (${tree.empty_jewel_sockets} empty)`,
      detail: "PoE2 1.0.0 moved 63 Jewel Sockets behind Notables/connectors instead of main attribute highways (use /reclaimjewels in-game if migrating).",
      action: "Re-socket displaced jewels into allocated 1.0.0 Jewel Sockets.",
      source: "PoE2 1.0.0 Passive Tree Overhaul (passive-tree-keystones-1-0)",
    });
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function scanMechanicsKb(
  build: ParsedPobBuild,
  tree: PobTreeAnalysis | null,
  findings: PatchImpactFinding[],
  seenKeys: Set<string>,
): void {
  const candidates: Array<{ category: PatchImpactCategory; name: string }> = [];
  if (build.ascendancy && !/^(?:none|unknown)$/i.test(build.ascendancy.trim())) {
    candidates.push({ category: "ascendancy", name: build.ascendancy.trim() });
  }
  for (const item of build.items) {
    if (item.rarity === "unique" && item.name.trim().length >= 4) {
      candidates.push({ category: "unique", name: item.name.trim() });
    }
  }
  for (const j of build.jewels ?? []) {
    if (j.rarity === "unique" && j.name.trim().length >= 4) {
      candidates.push({ category: "unique", name: j.name.trim() });
    }
  }
  for (const ks of tree?.keystones ?? []) {
    if (ks.name.trim().length >= 4) candidates.push({ category: "keystone", name: ks.name.trim() });
  }

  const coveredSubjects = new Set(findings.map((f) => f.subject.toLowerCase()));

  for (const { category, name } of candidates) {
    const lower = name.toLowerCase();
    // Skip if already covered by a curated finding mentioning this subject (exact or word-boundary match).
    const lowerBoundaryRe = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(lower)}(?:$|[^a-z0-9])`, "i");
    if ([...coveredSubjects].some((s) => s === lower || lowerBoundaryRe.test(s))) continue;

    const re = new RegExp(`\\b${escapeRegExp(name)}\\b`, "i");
    for (const entry of POE2_MECHANICS_1_0) {
      const kwMatch = entry.keywords.some((kw) => kw.toLowerCase() === lower);
      const textMatch = kwMatch || re.test(entry.summary) || entry.rules.some((r) => re.test(r));
      if (!textMatch) continue;

      const matchedRule = entry.rules.find((r) => re.test(r)) ?? entry.summary;
      const severity: PatchImpactSeverity =
        entry.patch === "1.0.0b" || entry.patch === "1.0.0c" || entry.patch === "1.0.1" ? "changed" : "info";
      addUniqueFinding(findings, seenKeys, {
        severity,
        category,
        subject: name,
        detail: `${entry.topic} (${entry.patch}): ${matchedRule}`,
        action: `Verify ${name} interaction against ${entry.patch} rules.`,
        source: `POE2_MECHANICS_1_0:${entry.id}`,
      });
      coveredSubjects.add(lower);
      break;
    }
  }
}

const SEVERITY_ORDER: Record<PatchImpactSeverity, number> = {
  breaking: 0,
  nerf: 1,
  changed: 2,
  buff: 3,
  info: 4,
};

/**
 * Analyzes a parsed PoB2 build's gems, supports, runes, uniques, ascendancy, and keystones
 * against curated PoE2 1.0.0 / 1.0.0c / 1.0.1 patch changes and `POE2_MECHANICS_1_0`.
 */
export function analyzeBuildPatchImpact(
  build: ParsedPobBuild,
  opts: AnalyzeBuildPatchImpactOptions = {},
): PatchImpactResult {
  const patch = opts.patch?.trim() || "1.0.1";
  const findings: PatchImpactFinding[] = [];
  const seenKeys = new Set<string>();

  let tree: PobTreeAnalysis | null = null;
  if (build.passiveNodeIds.length > 0 || (build.jewels?.length ?? 0) > 0) {
    try {
      tree = analyzePobTree(build);
    } catch {
      tree = null;
    }
  }

  scanGemsAndSupports(build, findings, seenKeys);
  scanRunesAndCores(build, findings, seenKeys);
  scanItemsAndUniques(build, findings, seenKeys);
  scanAscendancyAndKeystones(build, tree, findings, seenKeys);
  scanMechanicsKb(build, tree, findings, seenKeys);

  findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);

  const breaking_count = findings.filter((f) => f.severity === "breaking").length;
  const warning_count = findings.filter((f) => f.severity === "nerf" || f.severity === "changed").length;

  const topSubjects = findings
    .slice(0, 4)
    .map((f) => f.subject)
    .join(", ");
  const summary =
    findings.length === 0
      ? `No breaking or notable PoE2 ${patch} patch impacts detected for ${build.ascendancy || build.className}.`
      : `PoE2 ${patch} patch impact check found ${breaking_count} breaking issue(s) and ${warning_count} nerf/change warning(s) (${findings.length} total findings: ${topSubjects}${findings.length > 4 ? ", ..." : ""}).`;

  return {
    patch,
    summary,
    breaking_count,
    warning_count,
    findings,
  };
}
