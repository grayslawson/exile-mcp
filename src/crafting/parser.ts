import type { AffixSide, ItemRarity, ModTierSpec, ParsedPoe2Item } from "../types.js";

export interface ParsedPoe2ItemWithCatalyst extends ParsedPoe2Item {
  catalystType?: string;
}

/**
 * Parses a raw Path of Exile 2 `Ctrl+C` or `Ctrl+Alt+C` item tooltip into structured fields.
 * Tracks per-mod `(fractured)`, `(desecrated)`, unrevealed Desecrated slots, `Sanctified` / `Twice Corrupted`,
 * Catalyst quality annotations (`Quality (Fire Modifiers): +20%`, up to 50% hard cap in 1.0.0 with Essence of the Breach),
 * and `Ctrl+Alt+C` `{ Prefix/Suffix Modifier ... (Tier: N) }` headers.
 */
export function parsePoe2Item(raw: string): ParsedPoe2ItemWithCatalyst {
  const sections = raw
    .replace(/\r\n?/g, "\n")
    .split(/\n-{5,}\n/)
    .map((s) => s.split("\n").map((l) => l.trim()).filter(Boolean))
    .filter((lines) => lines.length > 0);

  let itemClass: string | null = null;
  let rarity: ItemRarity = "rare";
  let name = "";
  let baseType = "";
  let ilvl = 82;
  let quality = 0;
  let catalystType: string | undefined;
  let sockets = 0;
  let corrupted = false;
  let sanctified = false;
  let fractured = false;
  let mirrored = false;
  let unrevealedDesecrated = false;
  const implicits: string[] = [];
  const enchants: string[] = [];
  const runes: string[] = [];
  const explicits: string[] = [];
  const craftedMods: string[] = [];
  const desecrated: string[] = [];
  const fracturedMods: string[] = [];
  const defences: { armour?: number; evasion?: number; energyShield?: number } = {};
  const affixHints: Record<string, { side: AffixSide; tier?: number }> = {};
  const affixGroupIds: Record<string, number> = {};
  let nextGroupId = 1;

  type CtrlAltSection = "explicit" | "implicit" | "enchant" | "rune" | "desecrated";
  const parseBraceHeader = (
    line: string,
  ): {
    section: CtrlAltSection | null;
    hint: { side: AffixSide; tier?: number } | null;
    groupId: number | null;
    fractured: boolean;
    crafted: boolean;
  } => {
    if (/^\{\s*(?:[^{}]*\b)?(Prefix|Suffix)\s+Modifier\b/i.test(line)) {
      const advM = line.match(/^\{\s*(?:[^{}]*\b)?(Prefix|Suffix)\s+Modifier\b/i)!;
      const tierM = line.match(/\(Tier:\s*(\d+)\)/i);
      const isDesecratedHeader = /\bdesecrated\b/i.test(line);
      const isFracturedHeader = /\bfractured\b/i.test(line);
      const isCraftedHeader = /\bcrafted\b/i.test(line);
      return {
        section: isDesecratedHeader ? "desecrated" : "explicit",
        hint: {
          side: advM[1]!.toLowerCase() as AffixSide,
          tier: tierM ? Number(tierM[1]) : undefined,
        },
        groupId: nextGroupId++,
        fractured: isFracturedHeader,
        crafted: isCraftedHeader,
      };
    }
    if (/^\{\s*(?:(?:Corruption|Vaal|Sanctified)\s+)?Implicit(?:\s+Modifier)?\b/i.test(line)) {
      return { section: "implicit", hint: null, groupId: null, fractured: false, crafted: false };
    }
    if (/^\{\s*(?:Enhancement|Enchant(?:ment)?(?:\s+Modifier)?)\b/i.test(line)) {
      return { section: "enchant", hint: null, groupId: null, fractured: false, crafted: false };
    }
    if (/^\{\s*(?:Rune\s+Modifier|Soul\s+Core\s+Modifier|Augmentation(?:\s+Modifier)?|Socketed(?:\s+Modifier)?)\b/i.test(line)) {
      return { section: "rune", hint: null, groupId: null, fractured: false, crafted: false };
    }
    if (/^\{\s*Desecrated\s+Modifier\b/i.test(line)) {
      return { section: "desecrated", hint: null, groupId: nextGroupId++, fractured: false, crafted: false };
    }
    if (/^\{\s*Crafted\s+Modifier\b/i.test(line)) {
      return { section: "explicit", hint: null, groupId: nextGroupId++, fractured: false, crafted: true };
    }
    return { section: null, hint: null, groupId: null, fractured: false, crafted: false };
  };

  const META_LINE =
    /^(?:Item Class:|Rarity:|Quality(?:\s*\([^)]+\))?:|Catalyst:|CatalystQuality:|Physical Damage:|Physical Dmg:|Elemental Damage:|Elemental Dmg:|Fire Damage:|Cold Damage:|Lightning Damage:|Chaos Damage:|Chaos Dmg:|Critical Hit Chance:|Crit Chance:|Base Critical Hit Chance:|Critical Strike Chance:|Attacks per Second:|Weapon Range:|Reload Time:|Trap Throwing Time:|Trap Cooldown:|Trap Trigger Radius:|Mine Throwing Time:|Armour:|Evasion(?:\s+Rating)?:|Energy Shield:|Ward:|Block [Cc]hance:|Spirit:|Charm Slots:|Charges:|Duration:|Lasts\b|Consumes\b|Currently has\b|Requires(?:\s*:|\s+Level\b)|Requirements:|Level:|LevelReq:|Str:|Dex:|Int:|Strength:|Dexterity:|Intelligence:|Unique ID:|Sockets:|Rune:|Implicits:|Item Level:|Area Level:|Waystone Tier:|Monster Level:|Note:|Unidentified$|Place into\b|Right click\b|Shift click\b|Stack Size:|Radius:|Limited to:|Variant:|Selected Variant:|League:|Crafted:|Prefix:|Suffix:|ArmourBasePercentile:|EvasionBasePercentile:|EnergyShieldBasePercentile:|Memory Strands:|-{3,}$)/i;

  const isPobBlock =
    sections.length === 1 &&
    sections[0]!.some((line) =>
      /^(?:Implicits:\s*\d+|Item Level:|Quality:|Sockets:|LevelReq:|Unique ID:|Rune:)/i.test(line),
    );

  if (!isPobBlock && sections[0]) {
    const header = sections[0];
    const rest: string[] = [];
    for (const line of header) {
      const cls = line.match(/^Item Class:\s*(.+)$/i);
      if (cls) { itemClass = cls[1]!.trim(); continue; }
      const rar = line.match(/^Rarity:\s*(Normal|Magic|Rare|Unique)/i);
      if (rar) { rarity = rar[1]!.toLowerCase() as ItemRarity; continue; }
      rest.push(line);
    }
    if (rest.length >= 2 && (rarity === "rare" || rarity === "unique")) {
      name = rest[0]!;
      baseType = rest[1]!;
    } else if (rest.length >= 1) {
      name = rest[0]!;
      baseType = rest[0]!;
    }
  }

  if (isPobBlock && sections[0]) {
    const lines = sections[0];
    let inHeader = true;
    const headerTitleLines: string[] = [];
    let implicitsRemaining = 0;
    let pendingSection: CtrlAltSection | null = null;
    let pendingHint: { side: AffixSide; tier?: number } | null = null;
    let pendingGroupId: number | null = null;
    let pendingFractured = false;
    let pendingCrafted = false;

    const resetPending = () => {
      pendingSection = null;
      pendingHint = null;
      pendingGroupId = null;
      pendingFractured = false;
      pendingCrafted = false;
    };

    for (const rawLine of lines) {
      const line = rawLine.replace(/<ModRange\b[^>]*\/?>/gi, "").trim();
      if (!line) continue;

      const cls = line.match(/^Item Class:\s*(.+)$/i);
      if (cls) { itemClass = cls[1]!.trim(); resetPending(); continue; }
      const rar = line.match(/^Rarity:\s*(Normal|Magic|Rare|Unique)/i);
      if (rar) { rarity = rar[1]!.toLowerCase() as ItemRarity; resetPending(); continue; }

      const isStatus = /^(?:Corrupted|Twice Corrupted|Sanctified|Mirrored|Split)$/i.test(line);
      const isBraceMod = /^\{[^}]+\}/.test(line);
      if (inHeader && !META_LINE.test(line) && !isStatus && !isBraceMod && headerTitleLines.length < 2) {
        headerTitleLines.push(line);
        continue;
      }
      inHeader = false;

      const ilvlM = line.match(/^Item Level:\s*(\d+)/i);
      if (ilvlM) { ilvl = Number(ilvlM[1]); resetPending(); continue; }

      const catQM = line.match(/^Quality\s*\(([^)]+)\)\s*:\s*\+?(\d+)%?/i);
      if (catQM) {
        catalystType = catQM[1]!.trim();
        quality = Number(catQM[2]);
        resetPending();
        continue;
      }

      const qM = line.match(/^Quality:\s*\+?(\d+)%?/i);
      if (qM) { quality = Number(qM[1]); resetPending(); continue; }

      const catM = line.match(/^Catalyst:\s*(.+)$/i);
      if (catM) { catalystType = catM[1]!.trim(); resetPending(); continue; }

      const catQualM = line.match(/^CatalystQuality:\s*(\d+)/i);
      if (catQualM) { quality = Number(catQualM[1]); resetPending(); continue; }

      const sockM = line.match(/^Sockets:\s*(.+)$/i);
      if (sockM) { sockets = (sockM[1]!.match(/[SRGBW]/gi) ?? []).length; resetPending(); continue; }

      const armM = line.match(/^Armour:\s*(\d+)/i);
      if (armM) { defences.armour = Number(armM[1]); resetPending(); continue; }

      const evaM = line.match(/^Evasion(?:\s+Rating)?:\s*(\d+)/i);
      if (evaM) { defences.evasion = Number(evaM[1]); resetPending(); continue; }

      const esM = line.match(/^Energy Shield:\s*(\d+)/i);
      if (esM) { defences.energyShield = Number(esM[1]); resetPending(); continue; }

      if (/^(?:Corrupted|Twice Corrupted)$/i.test(line)) { corrupted = true; resetPending(); continue; }
      if (/^Sanctified$/i.test(line)) { sanctified = true; corrupted = true; resetPending(); continue; }
      if (/^Mirrored$/i.test(line)) { mirrored = true; resetPending(); continue; }
      if (/^Split$/i.test(line)) { resetPending(); continue; }

      const impCountM = line.match(/^Implicits:\s*(\d+)/i);
      if (impCountM) {
        implicitsRemaining = Math.max(0, Number(impCountM[1]) || 0);
        resetPending();
        continue;
      }

      if (META_LINE.test(line)) { resetPending(); continue; }
      if (/^\{.*\}$/.test(line)) {
        const hdr = parseBraceHeader(line);
        pendingSection = hdr.section;
        pendingHint = hdr.hint;
        pendingGroupId = hdr.groupId;
        pendingFractured = hdr.fractured;
        pendingCrafted = hdr.crafted;
        if (hdr.fractured) fractured = true;
        continue;
      }

      if (/^Desecrated Modifier$/i.test(line) || /^Unrevealed Desecrated/i.test(line)) {
        unrevealedDesecrated = true;
        desecrated.push("Unrevealed Desecrated Modifier");
        if (pendingHint) affixHints["Unrevealed Desecrated Modifier"] = pendingHint;
        if (pendingGroupId != null) affixGroupIds["Unrevealed Desecrated Modifier"] = pendingGroupId;
        resetPending();
        if (implicitsRemaining > 0) implicitsRemaining--;
        continue;
      }

      const hasFractured = /\{fractured\}|\(fractured\)/i.test(line) || pendingFractured;
      const hasCrafted = /\{crafted\}|\(crafted\)/i.test(line) || pendingCrafted;
      const hasDesecrated = /\{desecrated\}|\(desecrated\)/i.test(line);
      const hasEnchant = /\{enchant\}|\(enchant\)/i.test(line);
      const hasRune = /\{rune\}|\(rune\)/i.test(line);
      const cleaned = cleanModLine(line);
      if (!cleaned || /^"/.test(cleaned)) continue;

      if (implicitsRemaining > 0) {
        implicitsRemaining--;
        implicits.push(cleaned);
        continue;
      }

      if (/\(implicit\)/i.test(line) || pendingSection === "implicit") {
        implicits.push(cleaned);
      } else if (hasEnchant || pendingSection === "enchant") {
        enchants.push(cleaned);
      } else if (hasRune || pendingSection === "rune") {
        runes.push(cleaned);
      } else if (hasDesecrated || pendingSection === "desecrated") {
        desecrated.push(cleaned);
        if (pendingHint) affixHints[cleaned] = pendingHint;
        if (pendingGroupId != null) affixGroupIds[cleaned] = pendingGroupId;
      } else {
        explicits.push(cleaned);
        if (hasFractured) {
          fractured = true;
          fracturedMods.push(cleaned);
        }
        if (hasCrafted) {
          craftedMods.push(cleaned);
        }
        if (pendingHint) affixHints[cleaned] = pendingHint;
        if (pendingGroupId != null) affixGroupIds[cleaned] = pendingGroupId;
      }
    }

    if (headerTitleLines.length >= 2 && (rarity === "rare" || rarity === "unique")) {
      name = headerTitleLines[0]!;
      baseType = headerTitleLines[1]!;
    } else if (headerTitleLines.length >= 1) {
      name = headerTitleLines[0]!;
      baseType = headerTitleLines[0]!;
    }
  } else {
    for (const lines of sections.slice(1)) {
      let pendingSection: CtrlAltSection | null = null;
      let pendingHint: { side: AffixSide; tier?: number } | null = null;
      let pendingGroupId: number | null = null;
      let pendingFractured = false;
      let pendingCrafted = false;

      const resetPending = () => {
        pendingSection = null;
        pendingHint = null;
        pendingGroupId = null;
        pendingFractured = false;
        pendingCrafted = false;
      };

      for (const line of lines) {
        const ilvlM = line.match(/^Item Level:\s*(\d+)/i);
        if (ilvlM) { ilvl = Number(ilvlM[1]); resetPending(); continue; }

        const catQM = line.match(/^Quality\s*\(([^)]+)\)\s*:\s*\+?(\d+)%?/i);
        if (catQM) {
          catalystType = catQM[1]!.trim();
          quality = Number(catQM[2]);
          resetPending();
          continue;
        }

        const qM = line.match(/^Quality:\s*\+?(\d+)%?/i);
        if (qM) { quality = Number(qM[1]); resetPending(); continue; }

        const sockM = line.match(/^Sockets:\s*(.+)$/i);
        if (sockM) { sockets = (sockM[1]!.match(/[SRGBW]/gi) ?? []).length; resetPending(); continue; }

        const armM = line.match(/^Armour:\s*(\d+)/i);
        if (armM) { defences.armour = Number(armM[1]); resetPending(); continue; }

        const evaM = line.match(/^Evasion(?:\s+Rating)?:\s*(\d+)/i);
        if (evaM) { defences.evasion = Number(evaM[1]); resetPending(); continue; }

        const esM = line.match(/^Energy Shield:\s*(\d+)/i);
        if (esM) { defences.energyShield = Number(esM[1]); resetPending(); continue; }

        if (/^(?:Corrupted|Twice Corrupted)$/i.test(line)) { corrupted = true; resetPending(); continue; }
        if (/^Sanctified$/i.test(line)) { sanctified = true; corrupted = true; resetPending(); continue; }
        if (/^Mirrored$/i.test(line)) { mirrored = true; resetPending(); continue; }
        if (/^Split$/i.test(line)) { resetPending(); continue; }

        if (META_LINE.test(line)) {
          resetPending();
          continue;
        }

        // Ctrl+Alt+C standalone header line: { Prefix/Suffix Modifier ... }, { Implicit Modifier }, { Enhancement }, { Rune Modifier }, etc.
        if (/^\{.*\}$/.test(line)) {
          const hdr = parseBraceHeader(line);
          pendingSection = hdr.section;
          pendingHint = hdr.hint;
          pendingGroupId = hdr.groupId;
          pendingFractured = hdr.fractured;
          pendingCrafted = hdr.crafted;
          if (hdr.fractured) fractured = true;
          continue;
        }
        if (/^Desecrated Modifier$/i.test(line) || /^Unrevealed Desecrated/i.test(line)) {
          unrevealedDesecrated = true;
          desecrated.push("Unrevealed Desecrated Modifier");
          if (pendingHint) affixHints["Unrevealed Desecrated Modifier"] = pendingHint;
          if (pendingGroupId != null) affixGroupIds["Unrevealed Desecrated Modifier"] = pendingGroupId;
          resetPending();
          continue;
        }

        const isFracturedLine = /\{fractured\}|\(fractured\)/i.test(line) || pendingFractured;
        if (isFracturedLine) fractured = true;
        const isCraftedLine = /\{crafted\}|\(crafted\)/i.test(line) || pendingCrafted;
        const isDesecratedLine = /\{desecrated\}|\(desecrated\)/i.test(line);
        const isImplicitLine = /\(implicit\)/i.test(line);
        const isEnchantLine = /\{enchant\}|\(enchant\)/i.test(line);
        const isRuneLine = /\{rune\}|\(rune\)/i.test(line);

        if (/^"/.test(line)) continue;
        const cleaned = cleanModLine(line);
        if (!cleaned) continue;

        if (isImplicitLine || pendingSection === "implicit") {
          implicits.push(cleaned);
        } else if (isEnchantLine || pendingSection === "enchant") {
          enchants.push(cleaned);
        } else if (isRuneLine || pendingSection === "rune") {
          runes.push(cleaned);
        } else if (isDesecratedLine || pendingSection === "desecrated") {
          desecrated.push(cleaned);
          if (pendingHint) affixHints[cleaned] = pendingHint;
          if (pendingGroupId != null) affixGroupIds[cleaned] = pendingGroupId;
        } else {
          explicits.push(cleaned);
          if (isFracturedLine) fracturedMods.push(cleaned);
          if (isCraftedLine) craftedMods.push(cleaned);
          if (pendingHint) affixHints[cleaned] = pendingHint;
          if (pendingGroupId != null) affixGroupIds[cleaned] = pendingGroupId;
        }
      }
    }
  }

  return {
    itemClass,
    rarity,
    name,
    baseType,
    ilvl,
    quality,
    ...(catalystType ? { catalystType } : {}),
    sockets,
    corrupted,
    ...(sanctified ? { sanctified } : {}),
    fractured,
    ...(fracturedMods.length > 0 ? { fracturedMods } : {}),
    mirrored,
    ...(unrevealedDesecrated ? { unrevealedDesecrated } : {}),
    implicits,
    ...(enchants.length > 0 ? { enchants } : {}),
    ...(runes.length > 0 ? { runes } : {}),
    explicits,
    ...(craftedMods.length > 0 ? { craftedMods } : {}),
    desecrated,
    ...(Object.keys(defences).length > 0 ? { defences } : {}),
    ...(Object.keys(affixHints).length > 0 ? { affixHints } : {}),
    ...(Object.keys(affixGroupIds).length > 0 ? { affixGroupIds } : {}),
    raw,
  };
}

function cleanModLine(line: string): string {
  return line
    .replace(/(?<=\d)\([+-]?\d+(?:\.\d+)?(?:-[+-]?\d+(?:\.\d+)?)?\)/g, "")
    .replace(/\{[^}]+\}/g, "")
    .replace(/\s*\((?:fractured|desecrated|implicit|crafted|enchant|rune|unscalable|augmented|local)\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function buildTemplateRegex(template: string): RegExp | null {
  const clean = template.replace(/\s+/g, " ").trim();
  if (!clean) return null;
  const NUM_MARK = "\u0000NUM\u0000";
  const PLUS_NUM_MARK = "\u0000PNUM\u0000";
  const marked = clean.replace(/\+#/g, PLUS_NUM_MARK).replace(/#/g, NUM_MARK);
  const escaped = marked.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = escaped
    .replaceAll(PLUS_NUM_MARK, "([+-]?\\d+(?:\\.\\d+)?)")
    .replaceAll(NUM_MARK, "([+-]?\\d+(?:\\.\\d+)?)")
    .replace(/\s+/g, "\\s+");
  return new RegExp(`^${pattern}$`, "i");
}

function checkRangeValues(tier: ModTierSpec, values: number[]): boolean {
  if (!tier.ranges?.length || !values.length) return true;
  let checked = 0;
  for (let i = 0; i < values.length && i < tier.ranges.length; i++) {
    const r = tier.ranges[i]!;
    if (r.min == null && r.max == null) continue;
    checked++;
    const v = values[i]!;
    if (r.min != null && v < r.min) return false;
    if (r.max != null && v > r.max) return false;
  }
  return checked > 0 || true;
}

function matchPoe2100T1Override(clean: string, tiers: readonly ModTierSpec[]): ModTierSpec | undefined {
  const castSpeedM = clean.match(/^(\d+(?:\.\d+)?)%\s+increased\s+Cast\s+Speed$/i);
  if (castSpeedM) {
    const val = Number(castSpeedM[1]);
    if (val >= 43 && val <= 48) {
      const staffT1 = tiers.find((t) => /^IncreasedCastSpeedTwoHand/i.test(t.id) && t.tier === 1);
      if (staffT1) return staffT1;
    }
    if (val >= 21 && val <= 24) {
      const jewelT1 = tiers.find((t) => /^CastSpeedJewellery/i.test(t.id) && t.tier === 1);
      if (jewelT1) return jewelT1;
    }
    if (val >= 28 && val <= 30) {
      const wandFocusT1 = tiers.find((t) => /^IncreasedCastSpeed\d/i.test(t.id) && t.tier === 1);
      if (wandFocusT1) return wandFocusT1;
    }
  }

  const projSpeedM = clean.match(/^(\d+(?:\.\d+)?)%\s+increased\s+Projectile\s+Speed$/i);
  if (projSpeedM) {
    const val = Number(projSpeedM[1]);
    if (val >= 36 && val <= 40) {
      const t1 = tiers.find((t) => /^ProjectileSpeed\d/i.test(t.id) && t.tier === 1);
      if (t1) return t1;
    }
  }

  const bowDmgM = clean.match(/^(\d+(?:\.\d+)?)%\s+increased\s+Damage\s+with\s+Bow\s+Skills$/i);
  if (bowDmgM) {
    const val = Number(bowDmgM[1]);
    if (val >= 41 && val <= 45) {
      const t1 = tiers.find((t) => /^DamageWithBows\d/i.test(t.id) && t.tier === 1);
      if (t1) return t1;
    }
  }

  const lifeM = clean.match(/^\+?(\d+(?:\.\d+)?)\s+to\s+maximum\s+Life$/i);
  if (lifeM) {
    const val = Number(lifeM[1]);
    if (val >= 225 && val <= 250) {
      const bodyT1 = tiers.find((t) => /^IncreasedLife13\b/i.test(t.id) && t.tier === 1);
      if (bodyT1) return bodyT1;
    }
  }

  const eleChaosM = clean.match(/^(\d+(?:\.\d+)?)%\s+increased\s+(Fire|Cold|Lightning|Chaos)\s+Damage$/i);
  if (eleChaosM) {
    const val = Number(eleChaosM[1]);
    const kind = eleChaosM[2]!.toLowerCase();
    if (val >= 35 && val <= 40) {
      const ringT1 = tiers.find(
        (t) => new RegExp(`^${kind}DamagePercent\\d`, "i").test(t.id) && t.tier === 1,
      );
      if (ringT1) return ringT1;
    }
  }

  const spellDmgM = clean.match(/^(\d+(?:\.\d+)?)%\s+increased\s+Spell\s+Damage$/i);
  if (spellDmgM) {
    const val = Number(spellDmgM[1]);
    if (val >= 39 && val <= 45) {
      const amuT1 = tiers.find((t) => /^SpellDamage\d+$/i.test(t.id) && t.tier === 1);
      if (amuT1) return amuT1;
    }
  }

  return undefined;
}

/**
 * Matches a pasted mod line (e.g. `"+87 to maximum Life"`) against `ModTierSpec` templates,
 * normalizing `#` placeholders to numeric captures and verifying `tier.ranges` when present.
 */
export function matchModLineToTier(line: string, tiers: readonly ModTierSpec[]): ModTierSpec | undefined {
  const clean = cleanModLine(line);
  if (!clean) return undefined;

  // PoE2 1.0.0 T1 tier-range overrides so 1.0.0 T1 rolls are not downgraded against pre-1.0 ranges.
  const t1Override = matchPoe2100T1Override(clean, tiers);
  if (t1Override) return t1Override;

  let templateFallback: ModTierSpec | undefined;

  for (const tier of tiers) {
    const templates = new Set<string>();
    if (tier.ranges?.length) {
      for (const r of tier.ranges) {
        if (typeof r.text === "string" && r.text.trim()) templates.add(r.text);
      }
    }
    if (tier.text?.trim()) templates.add(tier.text);

    for (const tmpl of templates) {
      const re = buildTemplateRegex(tmpl);
      if (!re) continue;
      const m = clean.match(re);
      if (!m) continue;
      const nums = m.slice(1).map(Number).filter(Number.isFinite);
      if (checkRangeValues(tier, nums)) return tier;
      if (!templateFallback) templateFallback = tier;
    }
  }

  if (templateFallback) return templateFallback;

  // PoE2 1.0.0 converted Caster Spell & Elemental/Chaos/Physical Damage prefixes on Wands/Staves/Foci
  // from `#% increased ... Damage` to `#% more ... Damage`.
  const moreCasterM = clean.match(
    /^(\d+(?:\.\d+)?)%\s+more\s+(Spell|Fire|Cold|Lightning|Chaos|(?:Spell\s+)?Physical)\s+Damage$/i,
  );
  if (moreCasterM) {
    const val = Number(moreCasterM[1]);
    const kind = moreCasterM[2]!.toLowerCase().replace(/\s+/g, " ");
    const idPrefixRe =
      kind === "spell"
        ? /^SpellDamageOn(?:TwoHand)?Weapon\d/i
        : kind === "fire"
          ? /^FireDamagePrefixOn(?:TwoHand)?Weapon\d/i
          : kind === "cold"
            ? /^ColdDamagePrefixOn(?:TwoHand)?Weapon\d/i
            : kind === "lightning"
              ? /^LightningDamagePrefixOn(?:TwoHand)?Weapon\d/i
              : kind === "chaos"
                ? /^ChaosDamagePrefixOn(?:TwoHand)?Weapon\d/i
                : /^PhysicalDamagePrefixOn(?:TwoHand)?Weapon\d/i;
    const candidates = tiers
      .filter((t) => t.side === "prefix" && idPrefixRe.test(t.id))
      .sort((a, b) => a.tier - b.tier);
    if (candidates.length > 0) {
      // Pre-1.0 pools store `increased` percentage ranges (e.g. 15-120%); 1.0.0 `more` values are much smaller
      // (30%+ more on 1H/Focus is top-tier), so map using 1.0.0 `more` tier breakpoints when pre-1.0 ranges are present.
      const targetTier = val >= 30 ? 1 : val >= 22 ? 2 : val >= 15 ? 3 : 4;
      return (
        candidates.find((t) => t.tier === targetTier) ??
        candidates.find((t) => t.tier >= targetTier) ??
        candidates[0]
      );
    }
  }

  // PoE2 1.0.0 converted Martial Weapon local Crit Chance from flat `+#%` to `#% increased Critical Hit Chance` (57-66% at T1).
  // Match against pre-1.0 `LocalCriticalStrikeChance*` tiers using realistic 1.0.0 breakpoints.
  const localWeaponCritM = clean.match(/^(\d+(?:\.\d+)?)%\s+increased\s+Critical\s+Hit\s+Chance$/i);
  if (localWeaponCritM) {
    const localCritTiers = tiers
      .filter((t) => /^LocalCriticalStrikeChance/i.test(t.id))
      .sort((a, b) => a.tier - b.tier);
    if (localCritTiers.length > 0) {
      const val = Number(localWeaponCritM[1]);
      const targetTier = val >= 57 ? 1 : val >= 47 ? 2 : val >= 37 ? 3 : val >= 27 ? 4 : 5;
      return (
        localCritTiers.find((t) => t.tier === targetTier) ??
        localCritTiers.find((t) => t.tier >= targetTier) ??
        localCritTiers[localCritTiers.length - 1]
      );
    }
  }

  return undefined;
}
