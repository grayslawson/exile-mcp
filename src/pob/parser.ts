import { inflateSync } from "node:zlib";

export interface PobSkillGroup {
  label: string;
  enabled: boolean;
  gems: Array<{ name: string; level: number; quality: number; enabled: boolean; isSupport: boolean }>;
}

export interface PobItemSlot {
  slot: string;
  name: string;
  base: string;
  rarity: string;
  raw: string;
}

export interface ParsedPobBuild {
  className: string;
  ascendancy: string;
  level: number;
  mainSkill: string | null;
  stats: Record<string, number>;
  config: Record<string, string | boolean | number>;
  items: PobItemSlot[];
  skillGroups: PobSkillGroup[];
  passiveNodeIds: number[];
}

export function decodePobCodeToXml(codeOrXml: string): string {
  const s = codeOrXml.trim();
  if (s.startsWith("<")) return s;
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  return inflateSync(Buffer.from(b64, "base64"), { maxOutputLength: 10 * 1024 * 1024 }).toString("utf8");
}

function xmlAttr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`, "i"));
  return m ? m[1]! : null;
}

/**
 * Parses a Path of Building 2 export code (base64+zlib) or raw XML into a structured build object.
 */
export function parsePobBuild(codeOrXml: string): ParsedPobBuild {
  const xml = decodePobCodeToXml(codeOrXml);
  const buildTag = xml.match(/<Build\b[^>]*>/i)?.[0] ?? "";
  const className = xmlAttr(buildTag, "className") ?? "Unknown";
  const ascendancy = xmlAttr(buildTag, "ascendClassName") ?? "None";
  const level = Number(xmlAttr(buildTag, "level") ?? 1) || 1;

  const stats: Record<string, number> = {};
  for (const m of xml.matchAll(/<(?:PlayerStat|MinionStat)\b([^>]*)\/?>/gi)) {
    const attrs = m[1] ?? "";
    const key = xmlAttr(attrs, "stat");
    const rawVal = xmlAttr(attrs, "value");
    if (!key || rawVal === null) continue;
    const val = Number(rawVal);
    if (!Number.isFinite(val)) continue;
    // Prefer non-zero stat values if both PlayerStat and MinionStat emit the same key
    if (stats[key] === undefined || (stats[key] === 0 && val !== 0)) {
      stats[key] = val;
    }
  }

  const config: Record<string, string | boolean | number> = {};
  for (const m of xml.matchAll(/<Input\b([^>]*)\/?>/gi)) {
    const attrs = m[1] ?? "";
    const k = xmlAttr(attrs, "name");
    if (!k) continue;
    const boolVal = xmlAttr(attrs, "boolean");
    const numVal = xmlAttr(attrs, "number");
    const strVal = xmlAttr(attrs, "string");
    if (boolVal !== null) config[k] = boolVal === "true";
    else if (numVal !== null) config[k] = Number(numVal);
    else if (strVal !== null) config[k] = strVal;
  }

  const skillGroups: PobSkillGroup[] = [];
  let mainSkill: string | null = null;
  for (const sm of xml.matchAll(/<Skill\b([^>]*)>([\s\S]*?)<\/Skill>/gi)) {
    const attrs = sm[1] ?? "";
    const body = sm[2] ?? "";
    const enabled = xmlAttr(attrs, "enabled") !== "false";
    const label = xmlAttr(attrs, "label") ?? "";
    const gems: PobSkillGroup["gems"] = [];
    for (const gm of body.matchAll(/<Gem\b([^>]*)\/?>/gi)) {
      const ga = gm[1] ?? "";
      const name = xmlAttr(ga, "nameSpec") ?? xmlAttr(ga, "skillId") ?? "";
      if (!name) continue;
      const isSupport = /Support/i.test(xmlAttr(ga, "gemId") ?? "") || /Support/i.test(xmlAttr(ga, "skillId") ?? "") || /Support$/i.test(name);
      gems.push({
        name,
        level: Number(xmlAttr(ga, "level") ?? 20) || 20,
        quality: Number(xmlAttr(ga, "quality") ?? 0) || 0,
        enabled: xmlAttr(ga, "enabled") !== "false",
        isSupport,
      });
    }
    if (gems.length) {
      skillGroups.push({ label: label || gems[0]!.name, enabled, gems });
      if (!mainSkill && enabled) {
        const active = gems.find((g) => g.enabled && !g.isSupport);
        if (active) mainSkill = active.name;
      }
    }
  }

  // Parse items + slot assignments (respecting activeItemSet when present)
  const itemById = new Map<string, string>();
  for (const im of xml.matchAll(/<Item\s+id="(\d+)"[^>]*>([\s\S]*?)<\/Item>/gi)) {
    itemById.set(im[1]!, im[2]!.trim());
  }
  const itemsBlockMatch = xml.match(/<Items\b([^>]*)>([\s\S]*?)<\/Items>/i);
  const activeItemSet = itemsBlockMatch ? xmlAttr(itemsBlockMatch[1] ?? "", "activeItemSet") : null;
  const itemsSection = itemsBlockMatch?.[2] ?? xml;
  const itemSets = [...itemsSection.matchAll(/<ItemSet\b([^>]*)>([\s\S]*?)<\/ItemSet>/gi)];
  const slotSource = itemSets.length
    ? (itemSets.find((m) => activeItemSet && xmlAttr(m[1] ?? "", "id") === activeItemSet)?.[2] ?? itemSets[0]![2]!)
    : itemsSection;

  const items: PobItemSlot[] = [];
  for (const sl of slotSource.matchAll(/<Slot\b([^>]*)\/?>/gi)) {
    const attrs = sl[1] ?? "";
    const slot = xmlAttr(attrs, "name");
    const itemId = xmlAttr(attrs, "itemId");
    if (!slot || !itemId) continue;
    const raw = itemById.get(itemId);
    if (!raw) continue;
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const rarLine = lines.find((l) => /^Rarity:/i.test(l));
    const rarity = rarLine ? rarLine.replace(/^Rarity:\s*/i, "").toLowerCase() : "rare";
    const nonMeta = lines.filter((l) => !/^(Rarity:|Unique ID:|Item Level:|Quality:|Sockets:|Implicits:|Variant:|Selected Variant:)/i.test(l));
    const name = nonMeta[0] ?? slot;
    const base = nonMeta[1] ?? name;
    items.push({ slot, name, base, rarity, raw });
  }

  // Parse passive tree (respecting 1-indexed activeSpec on <Tree activeSpec="...">)
  const passiveNodeIds: number[] = [];
  const treeMatch = xml.match(/<Tree\b([^>]*)>([\s\S]*?)<\/Tree>/i);
  const activeSpecIdx = Math.max(1, Number(treeMatch ? (xmlAttr(treeMatch[1] ?? "", "activeSpec") ?? 1) : 1) || 1);
  const treeSection = treeMatch?.[2] ?? xml;
  const specs = [...treeSection.matchAll(/<Spec\b([^>]*)>/gi)];
  const chosenSpec = specs[activeSpecIdx - 1] ?? specs[0];
  const nodesAttr = chosenSpec ? xmlAttr(chosenSpec[1] ?? "", "nodes") : null;
  if (nodesAttr) {
    for (const part of nodesAttr.split(",")) {
      const n = Number(part);
      if (Number.isFinite(n) && n > 0) passiveNodeIds.push(n);
    }
  }

  return { className, ascendancy, level, mainSkill, stats, config, items, skillGroups, passiveNodeIds };
}
