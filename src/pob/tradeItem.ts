/**
 * A Trade2 listing item (the fetch answer's `item`, or GGG's character API item) as Path of Building item text.
 * Ported from Orbweaver packages/pob/src/tradeItem.ts, itself a port of PoB's own FetchResultBlock.
 */
type ModLine = string | { description?: string; flags?: Record<string, boolean> };
type Property = { name?: string; values?: Array<[string, number]> };

export interface TradeItem {
  name?: string; typeLine?: string; baseType?: string; rarity?: string; ilvl?: number;
  properties?: Property[]; requirements?: Property[]; sockets?: unknown[];
  socketedRunes?: string[];
  socketedItems?: Array<{ baseType?: string; typeLine?: string; name?: string }>;
  enchantMods?: ModLine[]; runeMods?: ModLine[]; implicitMods?: ModLine[]; explicitMods?: ModLine[];
  fracturedMods?: ModLine[]; desecratedMods?: ModLine[]; craftedMods?: ModLine[];
  corrupted?: boolean; doubleCorrupted?: boolean; mirrored?: boolean; sanctified?: boolean;
}

/** PoB's escapeGGGString: "<tag>{text}" and "[Tag|Text]" become the text, "[Text]" becomes Text. */
export function escapeGGG(text: string): string {
  return text
    .replace(/<[^>]+>\{([^}]+)\}/g, "$1")
    .replace(/\[([^|\]]+)\]/g, "$1")
    .replace(/\[[^|]+\|([^|\]]+)\]/g, "$1");
}

const WEAPON_BASE_RE =
  /\b(?:bow|crossbow|quarterstaff|staff|warstaff|trap|spear|wand|sceptre|dagger|claw|flail|two[- ]?hand|one[- ]?hand|sword|axe|mace|club|hammer|maul|greathammer|greatblade|greatsword|greataxe|rapier|sabre|cutlass|hatchet|cleaver|kris|dirk|knife|foil|estoc|gladius|broadblade|katana|falchion|scimitar|stiletto|poignard|tanto|sai)\b/i;

function isWeaponItem(item: TradeItem): boolean {
  const baseName = escapeGGG(item.typeLine ?? item.baseType ?? "");
  if (WEAPON_BASE_RE.test(baseName)) return true;
  return Boolean(
    item.properties?.some((p) => /^(?:Physical Damage|Attacks per Second)$/i.test(escapeGGG(p.name ?? ""))),
  );
}

/** Strips display annotations that Trade2 normalization appends (e.g. "Astrid's Creativity (2 crafted mods)"). */
function normalizeRuneName(raw: string): string {
  return escapeGGG(raw).replace(/\s*\([^)]*crafted mods?\)\s*$/i, "").trim();
}

const lineText = (m: ModLine, tag = "") => {
  if (typeof m === "string") return tag + escapeGGG(m);
  const flags = Object.entries(m.flags ?? {}).filter(([, on]) => on).map(([f]) => `{${f}}`).join("");
  return tag + flags + escapeGGG(m.description ?? "");
};

/** A flattened `poe2_trade_search` listing: numeric quality/sockets and `implicits`, with no GGG `properties`. */
export interface SearchListingItem {
  name?: string; baseType: string; rarity?: string; frameType?: number; ilvl?: number | null; levelReq?: number | null;
  quality?: number | null; sockets?: number | null; lockedSockets?: number | null; spirit?: number | null; armour?: number | null; evasion?: number | null; es?: number | null;
  socketedRunes?: string[]; lockedRuneNames?: string[]; enchantMods?: string[]; runeMods?: string[]; implicits?: string[];
  fracturedMods?: string[]; explicitMods?: string[]; craftedMods?: string[]; desecratedMods?: string[];
  corrupted?: boolean; mirrored?: boolean; sanctified?: boolean;
}

// Only the flattened shape has these types; without the conversion its quality, sockets and implicits are silently lost.
const isSearchListing = (item: TradeItem | SearchListingItem): item is SearchListingItem =>
  typeof item.sockets === "number" || "lockedSockets" in item || "quality" in item || "implicits" in item || "levelReq" in item;

function fromSearchListing(item: SearchListingItem): TradeItem {
  const properties: Property[] = [];
  const prop = (name: string, value: number | null | undefined) => { if (value != null) properties.push({ name, values: [[String(value), 0]] }); };
  prop("Spirit", item.spirit);
  prop("Armour", item.armour);
  prop("Evasion Rating", item.evasion);
  prop("Energy Shield", item.es);
  if (item.quality != null) properties.push({ name: "Quality", values: [[`+${item.quality}%`, 1]] });
  const primaryRunes = (item.socketedRunes ?? []).map(normalizeRuneName).filter(Boolean);
  const lockedRunes = (item.lockedRuneNames ?? []).map(normalizeRuneName).filter(Boolean);
  const mergedRunes = [...primaryRunes];
  for (const r of lockedRunes) {
    if (!mergedRunes.some((x) => x.toLowerCase() === r.toLowerCase())) mergedRunes.push(r);
  }
  const socketedRunes = mergedRunes.length ? mergedRunes : undefined;
  const socketCount = Math.max(item.sockets ?? 0, item.lockedSockets ?? 0, socketedRunes?.length ?? 0);
  return {
    rarity: item.rarity ?? (item.frameType === 3 ? "Unique" : item.frameType === 1 ? "Magic" : item.frameType === 0 ? "Normal" : "Rare"),
    name: item.name || undefined,
    typeLine: item.baseType,
    ilvl: item.ilvl ?? undefined,
    properties,
    requirements: item.levelReq != null ? [{ name: "Level", values: [[String(item.levelReq), 0]] }] : undefined,
    sockets: Array.from({ length: socketCount }, () => ({})),
    socketedRunes,
    enchantMods: item.enchantMods,
    runeMods: item.runeMods,
    implicitMods: item.implicits,
    fracturedMods: item.fracturedMods,
    explicitMods: item.explicitMods,
    craftedMods: item.craftedMods,
    desecratedMods: item.desecratedMods,
    corrupted: item.corrupted,
    mirrored: item.mirrored,
    sanctified: item.sanctified,
  };
}

export function tradeItemText(input: TradeItem | SearchListingItem): string {
  const item = isSearchListing(input) ? fromSearchListing(input) : input;
  const prop = (name: string) => item.properties?.find((p) => p.name && escapeGGG(p.name) === name)?.values?.[0]?.[0];
  const lines: string[] = [`Rarity: ${item.rarity ?? "Rare"}`];
  // A magic item's whole name is in typeLine and its name is empty; a rare's typeLine is its base.
  if (item.name) lines.push(item.name);
  lines.push(item.typeLine ?? item.baseType ?? "");
  const charm = prop("Charm Slots"), spirit = prop("Spirit"), armour = prop("Armour"), evasion = prop("Evasion Rating"), es = prop("Energy Shield");
  if (charm) lines.push(`Charm Slots: ${charm}`);
  if (spirit) lines.push(`Spirit: ${spirit}`);
  if (armour) lines.push(`Armour: ${armour}`);
  if (evasion) lines.push(`Evasion: ${evasion}`);
  if (es) lines.push(`Energy Shield: ${es}`);
  if (item.ilvl) lines.push(`Item Level: ${item.ilvl}`);
  const quality = prop("Quality");
  if (quality) lines.push(`Quality: ${quality.replace(/^\+/, "").replace(/%$/, "")}`);
  if (item.sockets?.length) lines.push(`Sockets: ${item.sockets.map(() => "S").join(" ")}`);
  const runeNames = (
    item.socketedRunes?.filter((r) => Boolean(r?.trim())) ??
    (item.socketedItems ?? [])
      .map((s) => (s.baseType ?? s.typeLine ?? s.name ?? "").trim())
      .filter(Boolean)
  )
    .map(normalizeRuneName)
    .filter(Boolean);
  for (const r of runeNames) lines.push(`Rune: ${r}`);
  const level = item.requirements?.find((r) => r.name === "Level")?.values?.[0]?.[0];
  if (level) lines.push(`LevelReq: ${level}`);
  const radius = prop("Radius"), limit = prop("Limited to");
  if (radius) lines.push(`Radius: ${radius}`);
  if (limit) lines.push(`Limited to: ${limit}`);
  const enchant = item.enchantMods ?? [];
  // A socketed rune can also list per-item-type descriptions ("Martial Weapon: ..."): omit those so PoB doesn't misread them.
  const rune = (item.runeMods ?? []).filter((m) => {
    const raw = typeof m === "string" ? m : (m.description ?? "");
    return !/^(?!Bonded)[A-Za-z ]+: /.test(escapeGGG(raw));
  });
  const implicit = item.implicitMods ?? [];
  const isWeapon = isWeaponItem(item);
  // PoB2's UpdateRunes() rebuilds {enchant}{rune} lines from `Rune:` headers whenever `Sockets:` is present.
  // If a weapon has complete `Sockets:` + `Rune:` headers covering every socket, keep `{enchant}{rune}` so PoB2
  // does not double-count both the `Rune:` header AND a plain implicit. When `Sockets:` or `Rune:` headers are
  // missing/partial, emit plain rune lines so PoB2 does not silently wipe local weapon rune damage.
  const weaponRunesCoveredByHeaders =
    isWeapon && Boolean(item.sockets && item.sockets.length > 0 && runeNames.length >= item.sockets.length);
  lines.push(`Implicits: ${enchant.length + rune.length + implicit.length}`);
  for (const m of enchant) lines.push(lineText(m, "{enchant}"));
  for (const m of rune) {
    lines.push(isWeapon && !weaponRunesCoveredByHeaders ? lineText(m) : lineText(m, "{enchant}{rune}"));
  }
  for (const m of implicit) lines.push(lineText(m));
  for (const m of item.fracturedMods ?? []) lines.push(lineText(m, "{fractured}"));
  for (const m of item.explicitMods ?? []) lines.push(lineText(m));
  for (const m of item.desecratedMods ?? []) lines.push(lineText(m, "{desecrated}"));
  for (const m of item.craftedMods ?? []) lines.push(lineText(m, "{crafted}"));
  if (item.mirrored) lines.push("Mirrored");
  if (item.doubleCorrupted) lines.push("Twice Corrupted");
  else if (item.corrupted) lines.push("Corrupted");
  if (item.sanctified) lines.push("Sanctified");
  return lines.join("\n");
}
