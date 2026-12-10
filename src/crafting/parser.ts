import type { AffixSide, ItemRarity, ModTierSpec, ParsedPoe2Item } from "../types.js";

/**
 * Parses a raw Path of Exile 2 `Ctrl+C` or `Ctrl+Alt+C` item tooltip into structured fields.
 * Tracks per-mod `(fractured)`, `(desecrated)`, unrevealed Desecrated slots, `Sanctified` / `Twice Corrupted`,
 * and `Ctrl+Alt+C` `{ Prefix/Suffix Modifier ... (Tier: N) }` headers.
 */
export function parsePoe2Item(raw: string): ParsedPoe2Item {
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
  let sockets = 0;
  let corrupted = false;
  let sanctified = false;
  let fractured = false;
  let mirrored = false;
  let unrevealedDesecrated = false;
  const implicits: string[] = [];
  const explicits: string[] = [];
  const desecrated: string[] = [];
  const fracturedMods: string[] = [];
  const defences: { armour?: number; evasion?: number; energyShield?: number } = {};
  const affixHints: Record<string, { side: AffixSide; tier?: number }> = {};

  if (sections[0]) {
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

  const META_LINE = /^(Item Class:|Rarity:|Quality:|Physical Damage:|Elemental Damage:|Fire Damage:|Cold Damage:|Lightning Damage:|Chaos Damage:|Critical Hit Chance:|Attacks per Second:|Weapon Range:|Armour:|Evasion Rating:|Energy Shield:|Block chance:|Spirit:|Requirements:|Level:|Str:|Dex:|Int:|Sockets:|Item Level:|Note:|Unidentified|Place into|Right click|Stack Size:|Area Level:|Waystone Tier:)/i;

  for (const lines of sections.slice(1)) {
    let isMetaSection = false;
    for (const line of lines) {
      const ilvlM = line.match(/^Item Level:\s*(\d+)/i);
      if (ilvlM) { ilvl = Number(ilvlM[1]); isMetaSection = true; continue; }
      const qM = line.match(/^Quality:\s*\+?(\d+)%/i);
      if (qM) { quality = Number(qM[1]); isMetaSection = true; continue; }
      const sockM = line.match(/^Sockets:\s*(.+)$/i);
      if (sockM) { sockets = (sockM[1]!.match(/[SRGBW]/gi) ?? []).length; isMetaSection = true; continue; }
      const armM = line.match(/^Armour:\s*(\d+)/i);
      if (armM) { defences.armour = Number(armM[1]); isMetaSection = true; continue; }
      const evaM = line.match(/^Evasion Rating:\s*(\d+)/i);
      if (evaM) { defences.evasion = Number(evaM[1]); isMetaSection = true; continue; }
      const esM = line.match(/^Energy Shield:\s*(\d+)/i);
      if (esM) { defences.energyShield = Number(esM[1]); isMetaSection = true; continue; }
      if (/^(?:Corrupted|Twice Corrupted)$/i.test(line)) { corrupted = true; isMetaSection = true; continue; }
      if (/^Sanctified$/i.test(line)) { sanctified = true; corrupted = true; isMetaSection = true; continue; }
      if (/^Mirrored$/i.test(line)) { mirrored = true; isMetaSection = true; continue; }
      if (/^Split$/i.test(line)) { isMetaSection = true; continue; }
      if (META_LINE.test(line)) { isMetaSection = true; }
    }
    if (isMetaSection) continue;

    let pendingHint: { side: AffixSide; tier?: number } | null = null;
    for (const line of lines) {
      // Ctrl+Alt+C advanced mod description header line: { Prefix Modifier "Merciless" (Tier: 1) — Damage, Physical }
      const advM = line.match(/^\{\s*(Prefix|Suffix)\s+Modifier\b/i);
      if (advM) {
        const tierM = line.match(/\(Tier:\s*(\d+)\)/i);
        pendingHint = {
          side: advM[1]!.toLowerCase() as AffixSide,
          tier: tierM ? Number(tierM[1]) : undefined,
        };
        continue;
      }
      if (/^\{.*\}$/.test(line)) {
        // Other Ctrl+Alt+C header (Implicit/Rune/Enchant/etc.)
        pendingHint = null;
        continue;
      }
      if (/^Desecrated Modifier$/i.test(line) || /^Unrevealed Desecrated/i.test(line)) {
        unrevealedDesecrated = true;
        desecrated.push("Unrevealed Desecrated Modifier");
        if (pendingHint) {
          affixHints["Unrevealed Desecrated Modifier"] = pendingHint;
          pendingHint = null;
        }
        continue;
      }

      const isFracturedLine = /\(fractured\)/i.test(line);
      if (isFracturedLine) fractured = true;

      if (/\(implicit\)/i.test(line)) {
        implicits.push(line.replace(/\s*\(implicit\)/i, "").trim());
        pendingHint = null;
      } else if (/\(desecrated\)/i.test(line)) {
        const cleaned = line.replace(/\s*\(desecrated\)/i, "").trim();
        desecrated.push(cleaned);
        if (pendingHint) {
          affixHints[cleaned] = pendingHint;
          pendingHint = null;
        }
      } else if (/\((?:enchant|rune)\)/i.test(line)) {
        pendingHint = null;
        continue;
      } else if (!/^Requirements:/i.test(line) && !/^"/.test(line)) {
        const cleaned = line.replace(/\s*\(fractured\)/i, "").trim();
        explicits.push(cleaned);
        if (isFracturedLine) fracturedMods.push(cleaned);
        if (pendingHint) {
          affixHints[cleaned] = pendingHint;
          pendingHint = null;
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
    sockets,
    corrupted,
    ...(sanctified ? { sanctified } : {}),
    fractured,
    ...(fracturedMods.length > 0 ? { fracturedMods } : {}),
    mirrored,
    ...(unrevealedDesecrated ? { unrevealedDesecrated } : {}),
    implicits,
    explicits,
    desecrated,
    ...(Object.keys(defences).length > 0 ? { defences } : {}),
    ...(Object.keys(affixHints).length > 0 ? { affixHints } : {}),
    raw,
  };
}

function cleanModLine(line: string): string {
  return line
    .replace(/^(\{[^}]+\})+/g, "")
    .replace(/\s*\((?:fractured|desecrated|implicit|crafted|enchant|rune)\)/gi, "")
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
      const re = buildTemplateRegex(tmpl);
      if (!re) continue;
      const m = clean.match(re);
      if (!m) continue;
      const nums = m.slice(1).map(Number).filter(Number.isFinite);
      if (checkRangeValues(tier, nums)) return tier;
      if (!templateFallback) templateFallback = tier;
    }
  }

  return templateFallback;
}
