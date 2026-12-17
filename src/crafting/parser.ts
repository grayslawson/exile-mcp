import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { lruGet, lruSet } from "../net/httpLimits.js";
import type { AffixSide, ItemRarity, ModTierSpec, ParsedPoe2Item } from "../types.js";

let cachedKnownBaseNames: Map<string, string> | null = null;

function getKnownBaseNames(): Map<string, string> {
  if (cachedKnownBaseNames) return cachedKnownBaseNames;
  const map = new Map<string, string>();
  const envPath = process.env.EXILE_MCP_DATA_PATH?.trim();
  const bundledPath = fileURLToPath(new URL("../../data/mod-pools-1.0.json.gz", import.meta.url));
  const candidates = [
    envPath,
    bundledPath,
    resolve(process.cwd(), "data/mod-pools-1.0.json.gz"),
    resolve(process.cwd(), "packages/exile-mcp/data/mod-pools-1.0.json.gz"),
  ].filter((p): p is string => Boolean(p));
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    try {
      const buf = readFileSync(/*turbopackIgnore: true*/ p);
      const jsonStr = p.endsWith(".gz") ? gunzipSync(buf).toString("utf8") : buf.toString("utf8");
      const raw = JSON.parse(jsonStr) as { baseClassByName?: Record<string, string> };
      for (const baseName of Object.keys(raw.baseClassByName ?? {})) {
        map.set(baseName.toLowerCase(), baseName);
      }
      break;
    } catch {
      // Try next candidate
    }
  }
  cachedKnownBaseNames = map;
  return map;
}

/** Resolves a Magic item's title line (e.g. "Heavy Warden Bow of the Fox") to its canonical base type without stripping real base adjectives like "Heavy Belt". */
function resolveMagicBaseType(rawLine: string): string {
  const trimmed = rawLine.trim();
  if (!trimmed) return trimmed;
  const bases = getKnownBaseNames();
  if (!bases.size) return trimmed;

  const exact = bases.get(trimmed.toLowerCase());
  if (exact) return exact;

  const suffixVariants: string[] = [trimmed];
  const ofIndices: number[] = [];
  for (const m of trimmed.matchAll(/\s+of\s+/gi)) {
    if (m.index != null) ofIndices.push(m.index);
  }
  for (let i = ofIndices.length - 1; i >= 0; i--) {
    const sub = trimmed.slice(0, ofIndices[i]!).trim();
    if (sub) suffixVariants.push(sub);
  }

  for (let prefixStrip = 0; prefixStrip <= 2; prefixStrip++) {
    for (const variant of suffixVariants) {
      const words = variant.split(/\s+/);
      if (words.length <= prefixStrip) continue;
      const candidate = words.slice(prefixStrip).join(" ");
      const matched = bases.get(candidate.toLowerCase());
      if (matched) return matched;
    }
  }
  return trimmed;
}

/** Maximum accepted item tooltip length (64 KiB) to prevent CPU/memory DoS on giant pastes. */
export const MAX_ITEM_TEXT_BYTES = 64 * 1024;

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
  if (typeof raw !== "string") {
    throw new Error("Item text must be a string");
  }
  if (Buffer.byteLength(raw, "utf8") > MAX_ITEM_TEXT_BYTES) {
    throw new Error(`Item text exceeds ${MAX_ITEM_TEXT_BYTES} byte safety limit`);
  }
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
    if (/^\{\s*(?:Rune\s+Modifier|Soul\s+Core\s+Modifier|Augmentation(?:\s+Modifier)?|Socketed(?:\s+Modifier)?|Bonded(?:\s+(?:Rune|Modifier))?)\b/i.test(line)) {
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
      baseType = rarity === "magic" ? resolveMagicBaseType(rest[0]!) : rest[0]!;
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

      const isStatus = /^(?:Corrupted|Twice Corrupted|Sanctified|Mirrored|Split|Fractured(?:\s+Item)?|Synthesised\s+Item|Unidentified)$/i.test(line);
      const isBraceMod = /^\{[^}]+\}/.test(line);
      const isSocketedLine = /^Socketed:/i.test(line);
      if (inHeader && !META_LINE.test(line) && !isStatus && !isBraceMod && !isSocketedLine && headerTitleLines.length < 2) {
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

      const socketedM = line.match(/^Socketed:\s*(.+)$/i);
      if (socketedM) {
        const sockVal = cleanModLine(socketedM[1]!);
        if (sockVal) runes.push(sockVal);
        resetPending();
        continue;
      }

      const armM = line.match(/^Armour:\s*(\d+)/i);
      if (armM) { defences.armour = Number(armM[1]); resetPending(); continue; }

      const evaM = line.match(/^Evasion(?:\s+Rating)?:\s*(\d+)/i);
      if (evaM) { defences.evasion = Number(evaM[1]); resetPending(); continue; }

      const esM = line.match(/^Energy Shield:\s*(\d+)/i);
      if (esM) { defences.energyShield = Number(esM[1]); resetPending(); continue; }

      if (/^(?:Corrupted|Twice Corrupted)$/i.test(line)) { corrupted = true; resetPending(); continue; }
      if (/^Sanctified$/i.test(line)) { sanctified = true; corrupted = true; resetPending(); continue; }
      if (/^Mirrored$/i.test(line)) { mirrored = true; resetPending(); continue; }
      if (/^Fractured(?:\s+Item)?$/i.test(line)) { fractured = true; resetPending(); continue; }
      if (/^(?:Split|Synthesised\s+Item|Shaper\s+Item|Elder\s+Item|Unidentified)$/i.test(line)) { resetPending(); continue; }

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
      baseType = rarity === "magic" ? resolveMagicBaseType(headerTitleLines[0]!) : headerTitleLines[0]!;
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

        const socketedM = line.match(/^Socketed:\s*(.+)$/i);
        if (socketedM) {
          const sockVal = cleanModLine(socketedM[1]!);
          if (sockVal) runes.push(sockVal);
          resetPending();
          continue;
        }

        const armM = line.match(/^Armour:\s*(\d+)/i);
        if (armM) { defences.armour = Number(armM[1]); resetPending(); continue; }

        const evaM = line.match(/^Evasion(?:\s+Rating)?:\s*(\d+)/i);
        if (evaM) { defences.evasion = Number(evaM[1]); resetPending(); continue; }

        const esM = line.match(/^Energy Shield:\s*(\d+)/i);
        if (esM) { defences.energyShield = Number(esM[1]); resetPending(); continue; }

        if (/^(?:Corrupted|Twice Corrupted)$/i.test(line)) { corrupted = true; resetPending(); continue; }
        if (/^Sanctified$/i.test(line)) { sanctified = true; corrupted = true; resetPending(); continue; }
        if (/^Mirrored$/i.test(line)) { mirrored = true; resetPending(); continue; }
        if (/^Fractured(?:\s+Item)?$/i.test(line)) { fractured = true; resetPending(); continue; }
        if (/^(?:Split|Synthesised\s+Item|Shaper\s+Item|Elder\s+Item|Unidentified)$/i.test(line)) { resetPending(); continue; }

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

const templateRegexCache = new Map<string, RegExp | null>();
const MAX_TEMPLATE_REGEX_CACHE = 4096;

function buildTemplateRegex(template: string): RegExp | null {
  const cached = lruGet(templateRegexCache, template);
  if (cached !== undefined) return cached;
  const clean = template.replace(/\s+/g, " ").trim();
  if (!clean) {
    lruSet(templateRegexCache, template, null, MAX_TEMPLATE_REGEX_CACHE);
    return null;
  }
  const NUM_MARK = "\u0000NUM\u0000";
  const PLUS_NUM_MARK = "\u0000PNUM\u0000";
  const marked = clean.replace(/\+#/g, PLUS_NUM_MARK).replace(/#/g, NUM_MARK);
  const escaped = marked.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = escaped
    .replaceAll(PLUS_NUM_MARK, "([+-]?\\d+(?:\\.\\d+)?)")
    .replaceAll(NUM_MARK, "([+-]?\\d+(?:\\.\\d+)?)")
    .replace(/\s+/g, "\\s+");
  const re = new RegExp(`^${pattern}$`, "i");
  lruSet(templateRegexCache, template, re, MAX_TEMPLATE_REGEX_CACHE);
  return re;
}

function matchLineToTemplateNumbers(line: string, template: string): number[] | null {
  const clean = cleanModLine(line);
  if (!clean) return null;
  const re = buildTemplateRegex(template);
  if (!re) return null;
  const m = clean.match(re);
  if (!m) return null;
  const nums = m.slice(1).map(Number);
  return nums.every(Number.isFinite) ? nums : null;
}

/** Returns true if `line` structurally matches the `#`-placeholder template (ignoring range bounds). */
export function matchesModTemplate(line: string, template: string): boolean {
  return matchLineToTemplateNumbers(line, template) !== null;
}

function checkRangeList(
  ranges: ReadonlyArray<{ min?: number | null; max?: number | null }>,
  values: number[],
): boolean {
  if (!ranges.length || !values.length) return true;
  let checked = 0;
  for (let i = 0; i < values.length && i < ranges.length; i++) {
    const r = ranges[i]!;
    if (r.min == null && r.max == null) continue;
    checked++;
    const v = values[i]!;
    if (r.min != null && v < r.min) return false;
    if (r.max != null && v > r.max) return false;
  }
  return checked > 0 || true;
}

function checkRangeValues(tier: ModTierSpec, values: number[], matchedTemplate?: string): boolean {
  if (!tier.ranges?.length || !values.length) return true;
  if (matchedTemplate) {
    const normTmpl = matchedTemplate.replace(/\s+/g, " ").trim().toLowerCase();
    const matchingRanges = tier.ranges.filter(
      (r) => typeof r.text === "string" && r.text.replace(/\s+/g, " ").trim().toLowerCase() === normTmpl,
    );
    if (matchingRanges.length > 0) {
      return checkRangeList(matchingRanges, values);
    }
  }
  return checkRangeList(tier.ranges, values);
}

/**
 * Matches a pasted mod line (e.g. `"+87 to maximum Life"`) against `ModTierSpec` templates,
 * normalizing `#` placeholders to numeric captures and verifying `tier.ranges` when present.
 */
export function matchModLineToTier(line: string, tiers: readonly ModTierSpec[]): ModTierSpec | undefined {
  const clean = cleanModLine(line);
  if (!clean) return undefined;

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
      const nums = matchLineToTemplateNumbers(clean, tmpl);
      if (!nums) continue;
      if (checkRangeValues(tier, nums, tmpl)) return tier;
      if (!templateFallback) templateFallback = tier;
    }
  }

  return templateFallback;
}

interface HybridTemplateGroup {
  text: string;
  ranges: Array<{ min?: number | null; max?: number | null }>;
}

function getHybridTemplateGroups(tier: ModTierSpec): HybridTemplateGroup[] | null {
  if (!tier.ranges || tier.ranges.length < 2) return null;
  const groups = new Map<string, HybridTemplateGroup>();
  for (const r of tier.ranges) {
    if (typeof r.text !== "string") continue;
    const norm = r.text.replace(/\s+/g, " ").trim();
    if (!norm) continue;
    const key = norm.toLowerCase();
    const existing = groups.get(key);
    if (existing) {
      existing.ranges.push({ min: r.min, max: r.max });
    } else {
      groups.set(key, { text: norm, ranges: [{ min: r.min, max: r.max }] });
    }
  }
  if (groups.size < 2) return null;
  return [...groups.values()];
}

function matchEntriesToHybridTier(
  entries: ReadonlyArray<{ line: string; sideHint?: AffixSide; tierHint?: number }>,
  tier: ModTierSpec,
  groups: HybridTemplateGroup[],
  usedIndices: ReadonlySet<number>,
  ignoreRanges: boolean,
): number[] | null {
  const picked: number[] = [];
  const localUsed = new Set<number>(usedIndices);

  for (const grp of groups) {
    let foundIdx = -1;
    for (let i = 0; i < entries.length; i++) {
      if (localUsed.has(i)) continue;
      const entry = entries[i]!;
      if (entry.sideHint && entry.sideHint !== tier.side) continue;
      const nums = matchLineToTemplateNumbers(entry.line, grp.text);
      if (!nums) continue;
      if (!ignoreRanges && !checkRangeList(grp.ranges, nums)) continue;
      foundIdx = i;
      break;
    }
    if (foundIdx === -1) return null;
    localUsed.add(foundIdx);
    picked.push(foundIdx);
  }
  return picked;
}

/**
 * Matches an explicit multi-line group (such as lines under a single `Ctrl+Alt+C` header)
 * to a multi-line hybrid `ModTierSpec` (e.g. `LocalIncreasedPhysicalDamagePercentAndAccuracyRating`).
 */
export function matchHybridModLinesToTier(
  lines: readonly string[],
  tiers: readonly ModTierSpec[],
  options?: { ignoreRanges?: boolean; side?: AffixSide; tierNum?: number },
): ModTierSpec | undefined {
  if (lines.length < 2) return undefined;
  const entries = lines.map((line) => ({ line }));
  const candidates: Array<{ tier: ModTierSpec; groups: HybridTemplateGroup[] }> = [];
  for (const tier of tiers) {
    if (options?.side && tier.side !== options.side) continue;
    const groups = getHybridTemplateGroups(tier);
    if (!groups || groups.length !== lines.length) continue;
    candidates.push({ tier, groups });
  }
  candidates.sort((a, b) => {
    const aHint = options?.tierNum != null && a.tier.tier === options.tierNum ? 0 : 1;
    const bHint = options?.tierNum != null && b.tier.tier === options.tierNum ? 0 : 1;
    if (aHint !== bHint) return aHint - bHint;
    return a.tier.tier - b.tier.tier;
  });
  const emptyUsed = new Set<number>();
  for (const { tier, groups } of candidates) {
    if (matchEntriesToHybridTier(entries, tier, groups, emptyUsed, Boolean(options?.ignoreRanges))) {
      return tier;
    }
  }
  return undefined;
}

/**
 * Detects multi-line hybrid affixes among ungrouped explicit/desecrated lines in a single
 * fracture/desecration bucket by requiring every template of a hybrid `ModTierSpec` to match
 * distinct lines within that tier's numeric ranges.
 */
export function findHybridModMatches(
  entries: ReadonlyArray<{ line: string; sideHint?: AffixSide; tierHint?: number }>,
  tiers: readonly ModTierSpec[],
): Array<{ tier: ModTierSpec; indices: number[] }> {
  if (entries.length < 2) return [];
  const candidates: Array<{ tier: ModTierSpec; groups: HybridTemplateGroup[] }> = [];
  for (const tier of tiers) {
    const groups = getHybridTemplateGroups(tier);
    if (!groups || groups.length > entries.length) continue;
    candidates.push({ tier, groups });
  }
  candidates.sort((a, b) => {
    if (b.groups.length !== a.groups.length) return b.groups.length - a.groups.length;
    return a.tier.tier - b.tier.tier;
  });

  const used = new Set<number>();
  const matches: Array<{ tier: ModTierSpec; indices: number[] }> = [];
  for (const { tier, groups } of candidates) {
    const picked = matchEntriesToHybridTier(entries, tier, groups, used, false);
    if (!picked) continue;
    for (const idx of picked) used.add(idx);
    matches.push({ tier, indices: picked });
  }
  return matches;
}
