/**
 * poe.ninja character support. Their character endpoint (/api/protected/characters/...) is Cloudflare-protected and
 * documented as internal, so exile-mcp never calls it. A browser-capable agent can fetch that JSON itself and hand it
 * over; this converts it (GGG character-API item shape, which poe.ninja mirrors) to PoB-shaped XML so the canonical
 * model, audit tools, and (when class IDs resolve) the PoB calc engine can read it.
 */
import { resolveTreePack } from "../pob/tree.js";
import { tradeItemText, type TradeItem } from "../pob/tradeItem.js";

type J = Record<string, unknown>;
const obj = (v: unknown): J | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as J) : undefined);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

const SLOTS: Record<string, string> = {
  weapon: "Weapon 1", weapon1: "Weapon 1", offhand: "Weapon 2", offhand1: "Weapon 2", weapon2: "Weapon 1 Swap", offhand2: "Weapon 2 Swap",
  helm: "Helmet", helmet: "Helmet", bodyarmour: "Body Armour", gloves: "Gloves", boots: "Boots", amulet: "Amulet", ring: "Ring 1", ring1: "Ring 1", ring2: "Ring 2", belt: "Belt",
};

const FALLBACK_CLASSES: Record<string, { integerId: number; ascendancies: string[] }> = {
  Witch: { integerId: 1, ascendancies: ["Infernalist", "Blood Mage", "Lich", "Abyssal Lich"] },
  Ranger: { integerId: 2, ascendancies: ["Deadeye", "Pathfinder"] },
  Duelist: { integerId: 3, ascendancies: ["Master at Arms", "Knight"] },
  Shadow: { integerId: 4, ascendancies: ["Assassin", "Infiltrator"] },
  Warrior: { integerId: 6, ascendancies: ["Titan", "Warbringer", "Smith of Kitava"] },
  Sorceress: { integerId: 7, ascendancies: ["Stormweaver", "Chronomancer", "Disciple of Varashta"] },
  Huntress: { integerId: 8, ascendancies: ["Amazon", "Spirit Walker", "Ritualist"] },
  Mercenary: { integerId: 9, ascendancies: ["Tactician", "Witchhunter", "Gemling Legionnaire"] },
  Monk: { integerId: 10, ascendancies: ["Martial Artist", "Invoker", "Acolyte of Chayula"] },
  Druid: { integerId: 11, ascendancies: ["Oracle", "Shaman"] },
};

function getClassesMap(): Record<string, { integerId: number; ascendancies: string[] }> {
  try {
    const pack = resolveTreePack();
    if (pack.raw.classes && Object.keys(pack.raw.classes).length > 0) return pack.raw.classes;
  } catch {
    // Fall back to static PoE2 1.0 class table if tree pack is unavailable
  }
  return FALLBACK_CLASSES;
}

const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export function resolveNinjaClassIds(
  className: string,
  ascendancy: string,
): { className: string; ascendancy: string; classId?: number; ascendClassId?: number } {
  const classes = getClassesMap();
  const ascNorm = normName(ascendancy);
  const clsNorm = normName(className);

  // Match by ascendancy first (poe.ninja often puts the ascendancy name in `character.class`)
  for (const [canonClass, info] of Object.entries(classes)) {
    const idx = info.ascendancies.findIndex((a) => normName(a) === ascNorm || normName(a) === clsNorm);
    if (idx >= 0) {
      return {
        className: canonClass,
        ascendancy: info.ascendancies[idx]!,
        classId: info.integerId,
        ascendClassId: idx + 1,
      };
    }
  }

  // Match by base class name
  for (const [canonClass, info] of Object.entries(classes)) {
    if (normName(canonClass) === clsNorm) {
      return {
        className: canonClass,
        ascendancy: ascendancy && ascendancy !== "None" ? ascendancy : "None",
        classId: info.integerId,
        ascendClassId: 0,
      };
    }
  }

  return { className, ascendancy };
}

export function isNinjaCharacterJson(v: unknown): boolean {
  const c = obj(v) && (obj((v as J).character) ?? (v as J));
  return Boolean(c && str(c!.name) && (Array.isArray(c!.equipment) || Array.isArray(c!.items) || obj(c!.passives) || Array.isArray(c!.passiveSelection)));
}

/**
 * Unwraps a raw poe.ninja `pob-export` JSON payload (`{"pob":"..."}` or `{"code":"..."}`)
 * into the contained PoB2 export code or XML string. Returns null if the JSON is not a wrapper.
 */
export function extractNinjaPobExportCode(v: unknown): string | null {
  const root = obj(v);
  if (!root) return null;
  const nested = obj(root.data);
  const candidates = [root.pob, root.code, nested?.pob, nested?.code];
  for (const cand of candidates) {
    if (typeof cand !== "string") continue;
    const trimmed = cand.trim();
    if (!trimmed) continue;
    // Accept raw <PathOfBuilding XML or base64-like PoB export codes (avoid unwrapping short error codes).
    if (/^<PathOfBuilding2?\b/i.test(trimmed)) return trimmed;
    const compact = trimmed.replace(/\s+/g, "");
    if (/^(?:eN|eJ)[A-Za-z0-9+/_-]{24,}={0,2}$/.test(compact) || /^[A-Za-z0-9+/_=-]{64,}$/.test(compact)) {
      return compact;
    }
  }
  return null;
}

const SOCKETABLE_AUGMENT_RE = /\b(?:Rune|Soul Core|Talisman|Idol)\b/i;

/**
 * Returns true when a `socketedItems` entry is a PoE2 socketable augment (Rune, Soul Core, Talisman, Idol)
 * or a non-gem item (GGG `frameType !== 4` when `frameType` is present and not a support gem).
 */
export function isSocketableAugment(g: Record<string, unknown>): boolean {
  if (g.isRune === true || g.socketable === true) return true;
  const typeLine = str(g.typeLine) ?? "";
  const baseType = str(g.baseType) ?? "";
  const name = str(g.name) ?? "";
  const cls = str(g.class) ?? str(g.category) ?? "";
  if (
    SOCKETABLE_AUGMENT_RE.test(typeLine) ||
    SOCKETABLE_AUGMENT_RE.test(baseType) ||
    SOCKETABLE_AUGMENT_RE.test(name) ||
    SOCKETABLE_AUGMENT_RE.test(cls)
  ) {
    return true;
  }
  if (typeof g.frameType === "number" && g.frameType !== 4 && g.support !== true) {
    return true;
  }
  return false;
}

/** Returns true when a `socketedItems` entry is a skill or support gem (not a Rune/Soul Core/Talisman/Idol). */
export function isSkillGem(g: Record<string, unknown>): boolean {
  if (isSocketableAugment(g)) return false;
  return Boolean(str(g.typeLine) ?? str(g.baseType) ?? str(g.name));
}

function formatItemTextWithRunes(item: J, socketedRunes: string[]): string {
  // Pass filtered `socketedRunes` explicitly so `tradeItemText` emits only real runes/soul cores (never skill gems).
  return tradeItemText({ ...(item as TradeItem), socketedRunes });
}

function extractNumArray(v: unknown): number[] {
  return arr(v).filter((n): n is number => typeof n === "number" && Number.isFinite(n) && n > 0);
}

function getTreeJewelSocketIds(): Set<number> {
  try {
    const pack = resolveTreePack();
    const out = new Set<number>();
    for (const [idStr, node] of Object.entries(pack.raw.nodes)) {
      if (node.k === "jewel") {
        const id = Number(idStr);
        if (Number.isFinite(id) && id > 0) out.add(id);
      }
    }
    return out;
  } catch {
    return new Set<number>();
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const prop = (it: J, name: string) => arr(it.properties).map(obj).find((p) => p && str(p.name)?.toLowerCase() === name)?.values;
const firstVal = (v: unknown) => num(Number(String(arr(arr(v)[0])[0] ?? "").replace(/[^\d.]/g, "")));

const STAT_KEY_MAP: Record<string, string> = {
  dps: "CombinedDPS",
  combinedDps: "CombinedDPS",
  totalDps: "TotalDPS",
  fullDps: "FullDPS",
  ehp: "TotalEHP",
  totalEhp: "TotalEHP",
  life: "Life",
  energyShield: "EnergyShield",
  es: "EnergyShield",
  mana: "Mana",
  spirit: "Spirit",
  armour: "Armour",
  evasion: "Evasion",
  fireRes: "FireResist",
  coldRes: "ColdResist",
  lightningRes: "LightningResist",
  chaosRes: "ChaosResist",
};

export function ninjaJsonToXml(json: unknown): string {
  const root = obj(json) ?? {};
  const c = obj(root.character) ?? root;
  const rawCls = str(c.class) ?? str(c.className) ?? "Unknown";
  const rawAsc = str(c.ascendancyClass) ?? str(c.ascendancy) ?? rawCls;
  const resolved = resolveNinjaClassIds(rawCls, rawAsc);
  const className = resolved.className;
  const asc = resolved.ascendancy || "None";
  const level = num(c.level) ?? 1;

  const eq = [...arr(c.equipment), ...arr(c.items)]
    .map((x) => obj(x))
    .filter((x): x is J => Boolean(x))
    .map((x) => ({
      slotRaw: str(x.inventoryId) ?? str(x.slot) ?? "",
      nodeId: num(x.nodeId) ?? num(x.socketNodeId),
      item: obj(x.itemData) ?? x,
    }));

  const passives = obj(c.passives);
  const nodes = [...arr(passives?.hashes), ...arr(c.passiveSelection), ...arr(c.hashes)].filter(
    (n): n is number => typeof n === "number" && Number.isFinite(n) && n > 0,
  );
  const weaponSetHashesObj = obj(passives?.weapon_set_hashes) ?? obj(passives?.weaponSetHashes);
  const weaponSet1Nodes = [
    ...new Set([
      ...extractNumArray(passives?.weaponSet1),
      ...extractNumArray(passives?.weaponSet1Hashes),
      ...extractNumArray(passives?.weaponSet1NodeIds),
      ...extractNumArray(c.weaponSet1NodeIds),
      ...extractNumArray(c.passiveSelectionWeaponSet1),
      ...extractNumArray(weaponSetHashesObj?.["1"]),
    ]),
  ];
  const weaponSet2Nodes = [
    ...new Set([
      ...extractNumArray(passives?.weaponSet2),
      ...extractNumArray(passives?.weaponSet2Hashes),
      ...extractNumArray(passives?.weaponSet2NodeIds),
      ...extractNumArray(c.weaponSet2NodeIds),
      ...extractNumArray(c.passiveSelectionWeaponSet2),
      ...extractNumArray(weaponSetHashesObj?.["2"]),
    ]),
  ];
  const weaponSet3Nodes = [
    ...new Set([
      ...extractNumArray(passives?.weaponSet3),
      ...extractNumArray(passives?.weaponSet3Hashes),
      ...extractNumArray(passives?.weaponSet3NodeIds),
      ...extractNumArray(c.weaponSet3NodeIds),
      ...extractNumArray(c.passiveSelectionWeaponSet3),
      ...extractNumArray(weaponSetHashesObj?.["3"]),
    ]),
  ];

  const items: string[] = [];
  const slots: string[] = [];
  const skills: string[] = [];
  const jewelSockets: string[] = [];
  const usedJewelNodeIds = new Set<number>();
  const unassignedJewelItemIds: number[] = [];
  let nextId = 1;

  for (const { slotRaw, nodeId, item } of eq) {
    const socketedObjs = arr(item.socketedItems).map(obj).filter((g): g is J => Boolean(g));
    const socketedRunes = socketedObjs
      .filter(isSocketableAugment)
      .map((r) => str(r.typeLine) ?? str(r.baseType) ?? str(r.name) ?? "")
      .filter(Boolean);
    const id = nextId++;
    items.push(`<Item id="${id}">\n${esc(formatItemTextWithRunes(item, socketedRunes))}\n</Item>`);
    const slotLower = slotRaw.toLowerCase();
    if (slotLower === "passivejewels" || slotLower.startsWith("jewel")) {
      if (nodeId && nodeId > 0) {
        usedJewelNodeIds.add(nodeId);
        jewelSockets.push(`<Socket nodeId="${nodeId}" itemId="${id}"/>`);
      } else {
        unassignedJewelItemIds.push(id);
      }
    } else {
      const slot = SLOTS[slotLower];
      if (slot) slots.push(`<Slot name="${slot}" itemId="${id}"/>`);
    }
    const gems = socketedObjs
      .filter(isSkillGem)
      .map(
        (g) =>
          `<Gem nameSpec="${esc(str(g.typeLine) ?? str(g.baseType) ?? str(g.name) ?? "")}" level="${firstVal(g.properties && prop(g, "level")) ?? 20}" quality="${firstVal(prop(g, "quality")) ?? 0}" enabled="true"${g.support === true ? ' skillId="Support"' : ""}/>`,
      );
    if (gems.length) {
      const slot = SLOTS[slotLower];
      skills.push(`<Skill label="${esc(slotRaw)}" enabled="true"${slot ? ` slot="${slot}"` : ""}>${gems.join("")}</Skill>`);
    }
  }

  for (const j of arr(c.jewels).map(obj).filter((x): x is J => Boolean(x))) {
    const nodeId = num(j.nodeId) ?? num(j.socketNodeId) ?? 0;
    const item = obj(j.itemData) ?? obj(j.item) ?? j;
    const id = nextId++;
    items.push(`<Item id="${id}">\n${esc(tradeItemText(item as TradeItem))}\n</Item>`);
    if (nodeId > 0) {
      usedJewelNodeIds.add(nodeId);
      jewelSockets.push(`<Socket nodeId="${nodeId}" itemId="${id}"/>`);
    } else {
      unassignedJewelItemIds.push(id);
    }
  }

  // Assign jewels without explicit nodeId to unused allocated tree jewel sockets, or fall back to Jewel N ItemSet slots.
  if (unassignedJewelItemIds.length > 0) {
    const treeJewelIds = getTreeJewelSocketIds();
    const freeAllocatedSockets = nodes.filter((n) => treeJewelIds.has(n) && !usedJewelNodeIds.has(n));
    let fallbackIdx = 1;
    for (const itemId of unassignedJewelItemIds) {
      const freeNode = freeAllocatedSockets.shift();
      if (freeNode !== undefined) {
        usedJewelNodeIds.add(freeNode);
        jewelSockets.push(`<Socket nodeId="${freeNode}" itemId="${itemId}"/>`);
      } else {
        slots.push(`<Slot name="Jewel ${fallbackIdx++}" itemId="${itemId}"/>`);
      }
    }
  }

  // A flat skills list ({ name|typeLine, level, quality, supports: [...] }) when the source has one.
  for (const s of arr(c.skills).map(obj).filter((x): x is J => Boolean(x))) {
    const name = str(s.name) ?? str(s.typeLine);
    if (!name) continue;
    const g = (n: string, l: unknown, q: unknown, sup: boolean) =>
      `<Gem nameSpec="${esc(n)}" level="${num(l) ?? 20}" quality="${num(q) ?? 0}" enabled="true"${sup ? ' skillId="Support"' : ""}/>`;
    const supports = arr(s.supports)
      .map((x) => (typeof x === "string" ? { name: x } : obj(x)))
      .filter((x): x is J => Boolean(x) && Boolean(str(x!.name)));
    skills.push(
      `<Skill label="${esc(name)}" enabled="true">${g(name, s.level, s.quality, false)}${supports.map((x) => g(str(x.name)!, x.level, x.quality, true)).join("")}</Skill>`,
    );
  }

  const playerStats: string[] = [];
  const rawStats = obj(c.stats) ?? {};
  const emitStat = (stat: string, v: unknown) => {
    const n = num(v);
    if (n !== undefined) playerStats.push(`<PlayerStat stat="${esc(stat)}" value="${n}"/>`);
  };
  for (const [k, v] of Object.entries(rawStats)) {
    emitStat(STAT_KEY_MAP[k] ?? k, v);
  }
  if (rawStats.CombinedDPS === undefined && rawStats.dps === undefined) emitStat("CombinedDPS", c.dps);
  if (rawStats.TotalEHP === undefined && rawStats.ehp === undefined) emitStat("TotalEHP", c.ehp);
  if (rawStats.Life === undefined && rawStats.life === undefined) emitStat("Life", c.life);
  if (rawStats.EnergyShield === undefined && rawStats.energyShield === undefined) emitStat("EnergyShield", c.energyShield);

  const specAttrs = [
    `treeVersion="1_0"`,
    ...(resolved.classId !== undefined ? [`classId="${resolved.classId}"`] : []),
    ...(resolved.ascendClassId !== undefined ? [`ascendClassId="${resolved.ascendClassId}"`] : []),
    `nodes="${nodes.join(",")}"`,
  ].join(" ");
  const weaponSetBlocks = [
    weaponSet1Nodes.length ? `<WeaponSet1 nodes="${weaponSet1Nodes.join(",")}"/>` : "",
    weaponSet2Nodes.length ? `<WeaponSet2 nodes="${weaponSet2Nodes.join(",")}"/>` : "",
    weaponSet3Nodes.length ? `<WeaponSet3 nodes="${weaponSet3Nodes.join(",")}"/>` : "",
  ].join("");
  const socketsBlock = jewelSockets.length ? `<Sockets>${jewelSockets.join("")}</Sockets>` : "";
  const buildBlock = playerStats.length
    ? `<Build level="${level}" className="${esc(className)}" ascendClassName="${esc(asc)}" mainSocketGroup="1">${playerStats.join("")}</Build>`
    : `<Build level="${level}" className="${esc(className)}" ascendClassName="${esc(asc)}" mainSocketGroup="1"/>`;

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<PathOfBuilding2>`,
    buildBlock,
    `<Tree activeSpec="1"><Spec ${specAttrs}>${weaponSetBlocks}${socketsBlock}</Spec></Tree>`,
    `<Skills activeSkillSet="1"><SkillSet id="1">${skills.join("")}</SkillSet></Skills>`,
    `<Items activeItemSet="1">${items.join("\n")}<ItemSet id="1">${slots.join("")}</ItemSet></Items>`,
    `</PathOfBuilding2>`,
  ].join("\n");
}
