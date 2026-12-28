/** The canonical character: one shape no matter which importer (PoB code/XML, pobb.in, file, poe.ninja JSON) produced it. */
import { parsePobBuild, type ParsedPobBuild } from "../pob/parser.js";

export interface ItemMods {
  implicit: string[]; explicit: string[]; fractured: string[]; desecrated: string[]; crafted: string[]; enchant: string[]; rune: string[];
}
export interface CharacterItem {
  slot: string; name: string; base: string; rarity: string; ilvl?: number; quality?: number; sockets?: number;
  corrupted: boolean; runes: string[]; mods: ItemMods;
}
export interface CharacterGem { name: string; level: number; quality: number; enabled: boolean; support: boolean }
export interface CharacterSkill { label: string; slot?: string; source?: string; enabled: boolean; main: boolean; weaponSets?: Array<1 | 2 | 3>; gems: CharacterGem[] }
export interface CharacterPassives {
  treeVersion?: string; nodeIds: number[];
  weaponSet1NodeIds: number[]; weaponSet2NodeIds: number[];
  weaponSet3NodeIds?: number[];
  /** Attribute passives re-pointed at another attribute: node ids per chosen attribute. */
  attributeOverrides: { str: number[]; dex: number[]; int: number[] };
}
/** PoB's own output names; only what a human decision needs. */
export interface CharacterStats {
  FullDPS?: number; CombinedDPS?: number; TotalDPS?: number; TotalDotDPS?: number; Speed?: number; CritChance?: number;
  Life?: number; EnergyShield?: number; Mana?: number; Spirit?: number; SpiritUnreserved?: number; Armour?: number; Evasion?: number; EvadeChance?: number; BlockChance?: number;
  FireResist?: number; ColdResist?: number; LightningResist?: number; ChaosResist?: number;
  Str?: number; Dex?: number; Int?: number; ReqStr?: number; ReqDex?: number; ReqInt?: number;
  PhysicalMaximumHitTaken?: number; FireMaximumHitTaken?: number; ColdMaximumHitTaken?: number; LightningMaximumHitTaken?: number; ChaosMaximumHitTaken?: number;
  TotalEHP?: number;
}
export interface SkillDps { index: number; label: string; skill: string; main: boolean; CombinedDPS?: number; TotalDPS?: number; TotalDotDPS?: number; Speed?: number }
export interface CharacterSource { kind: "pob-code" | "pob-xml" | "pobb.in" | "pob.codes" | "poe.ninja-pob" | "file" | "poe.ninja-json" | "maxroll"; ref?: string }

export interface Character {
  schema: 1;
  source: CharacterSource;
  className: string; ascendancy: string; level: number; mainSkill: string | null;
  items: CharacterItem[];
  skills: CharacterSkill[];
  passives: CharacterPassives;
  /** Socketed passive-tree jewels. nodeId is 0 when the source does not say which socket. */
  jewels: Array<{ nodeId: number; item: CharacterItem }>;
  config: Record<string, string | boolean | number>;
  /** PoB-computed stats: from the values saved in the PoB export, or recomputed by the calc engine. Absent when neither exists. */
  computed?: { source: "pob-export" | "engine"; stats: CharacterStats; skills?: SkillDps[] };
}

const decode = (s: string) => s.replace(/&apos;|&#39;/gi, "'").replace(/&quot;/gi, '"').replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&amp;/gi, "&");
const META = /^(Rarity|Unique ID|Item Level|LevelReq|Quality|Sockets|Rune|Variant|Selected Variant|Armour|Evasion|Energy Shield|Ward|Spirit|Radius|Limited to|Charm Slots|ArmourBasePercentile|EvasionBasePercentile|EnergyShieldBasePercentile|Crafted|Prefix|Suffix|League|Catalyst|CatalystQuality|Physical Dmg|Elemental Dmg|Chaos Dmg|Crit Chance|Attacks per Second|Weapon Range|Block Chance|Memory Strands):/i;
const STATUS = /^(Corrupted|Twice Corrupted|Mirrored|Split|Unidentified|Sanctified|Fractured Item|Synthesised Item)$/i;

/** Splits PoB item text into mods by kind using PoB's {fractured}/{desecrated}/{crafted}/{enchant}/{rune} tags and the Implicits: N count. */
export function modsFromItemText(raw: string): ItemMods {
  const mods: ItemMods = { implicit: [], explicit: [], fractured: [], desecrated: [], crafted: [], enchant: [], rune: [] };
  const lines = decode(raw.replace(/<ModRange\b[^>]*\/?>/gi, "")).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const at = lines.findIndex((l) => /^Implicits:/i.test(l));
  if (at < 0) return mods;
  const implicitCount = Math.max(0, Number(lines[at]!.replace(/^Implicits:\s*/i, "")) || 0);
  let seen = 0;
  for (const line of lines.slice(at + 1)) {
    if (STATUS.test(line) || META.test(line)) continue;
    const tags = [...line.matchAll(/\{([a-z]+)(?::[^}]*)?\}/gi)].map((m) => m[1]!.toLowerCase());
    const text = line.replace(/\{[^}]*\}/g, "").trim();
    if (!text) continue;
    const isImplicitSlot = seen++ < implicitCount;
    if (tags.includes("rune")) mods.rune.push(text);
    else if (tags.includes("enchant")) mods.enchant.push(text);
    else if (tags.includes("fractured")) mods.fractured.push(text);
    else if (tags.includes("desecrated")) mods.desecrated.push(text);
    else if (tags.includes("crafted")) mods.crafted.push(text);
    else if (isImplicitSlot) mods.implicit.push(text);
    else mods.explicit.push(text);
  }
  return mods;
}

export function itemFromText(slot: string, raw: string, p: { name: string; base: string; rarity: string; ilvl?: number; quality?: number; sockets?: number; corrupted?: boolean; runes?: string[] }): CharacterItem {
  return {
    slot, name: p.name, base: p.base, rarity: p.rarity, ...(p.ilvl ? { ilvl: p.ilvl } : {}), ...(p.quality ? { quality: p.quality } : {}),
    ...(p.sockets ? { sockets: p.sockets } : {}), corrupted: Boolean(p.corrupted), runes: p.runes ?? [], mods: modsFromItemText(raw),
  };
}

const ids = (s: string | undefined) => (s ?? "").split(",").map((x) => Number(x.trim())).filter((n) => Number.isFinite(n) && n > 0);

function computedFromExport(stats: Record<string, number>): CharacterStats | undefined {
  const keys: Array<keyof CharacterStats> = ["FullDPS", "CombinedDPS", "TotalDPS", "TotalDotDPS", "Speed", "CritChance", "Life", "EnergyShield", "Mana", "Spirit", "SpiritUnreserved", "Armour", "Evasion", "EvadeChance", "BlockChance", "FireResist", "ColdResist", "LightningResist", "ChaosResist", "Str", "Dex", "Int", "ReqStr", "ReqDex", "ReqInt", "PhysicalMaximumHitTaken", "FireMaximumHitTaken", "ColdMaximumHitTaken", "LightningMaximumHitTaken", "ChaosMaximumHitTaken", "TotalEHP"];
  const out: CharacterStats = {};
  for (const k of keys) if (typeof stats[k] === "number") out[k] = stats[k];
  return Object.keys(out).length ? out : undefined;
}

export function characterFromParsed(b: ParsedPobBuild, source: CharacterSource, xml?: string): Character {
  const spec = xml?.match(/<Spec\b[\s\S]*?<\/Spec>/i)?.[0] ?? "";
  const ao = spec.match(/<AttributeOverride\b([^>]*)\/?>/i)?.[1] ?? "";
  const attr = (n: string) => ids(ao.match(new RegExp(`${n}="([^"]*)"`))?.[1]);
  const computed = computedFromExport(b.stats);
  return {
    schema: 1, source, className: b.className, ascendancy: b.ascendancy, level: b.level, mainSkill: b.mainSkill,
    items: b.items.map((i) => itemFromText(i.slot, i.raw, i)),
    skills: b.skillGroups.map((g, idx) => ({
      label: g.label,
      ...(g.slot ? { slot: g.slot } : {}),
      ...(g.source ? { source: g.source } : {}),
      enabled: g.enabled,
      main: idx === b.mainSkillGroup,
      ...(g.weaponSets ? { weaponSets: g.weaponSets } : {}),
      gems: g.gems.map((x) => ({ name: x.name, level: x.level, quality: x.quality, enabled: x.enabled, support: x.isSupport })),
    })),
    passives: {
      ...(b.treeVersion ? { treeVersion: b.treeVersion } : {}), nodeIds: b.passiveNodeIds,
      weaponSet1NodeIds: b.weaponSet1NodeIds ?? [], weaponSet2NodeIds: b.weaponSet2NodeIds ?? [],
      ...(b.weaponSet3NodeIds?.length ? { weaponSet3NodeIds: b.weaponSet3NodeIds } : {}),
      attributeOverrides: { str: attr("strNodes"), dex: attr("dexNodes"), int: attr("intNodes") },
    },
    jewels: (b.jewels ?? []).map((j) => ({ nodeId: j.nodeId, item: itemFromText(`Jewel ${j.nodeId}`, j.raw, j) })),
    config: b.config,
    ...(computed ? { computed: { source: "pob-export" as const, stats: computed } } : {}),
  };
}

export function characterFromXml(xml: string, source: CharacterSource): Character {
  return characterFromParsed(parsePobBuild(xml), source, xml);
}
