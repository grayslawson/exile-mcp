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

const lineText = (m: ModLine, tag = "") => {
  if (typeof m === "string") return tag + escapeGGG(m);
  const flags = Object.entries(m.flags ?? {}).filter(([, on]) => on).map(([f]) => `{${f}}`).join("");
  return tag + flags + escapeGGG(m.description ?? "");
};

export function tradeItemText(item: TradeItem): string {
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
  const runeNames =
    item.socketedRunes?.filter((r) => Boolean(r?.trim())) ??
    (item.socketedItems ?? [])
      .map((s) => (s.baseType ?? s.typeLine ?? s.name ?? "").trim())
      .filter(Boolean);
  for (const r of runeNames) lines.push(`Rune: ${escapeGGG(r)}`);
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
  lines.push(`Implicits: ${enchant.length + rune.length + implicit.length}`);
  for (const m of enchant) lines.push(lineText(m, "{enchant}"));
  for (const m of rune) lines.push(lineText(m, "{enchant}{rune}"));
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
