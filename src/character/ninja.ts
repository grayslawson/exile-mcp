/**
 * poe.ninja character support. Their character endpoint (/api/protected/characters/...) is Cloudflare-protected and
 * documented as internal, so exile-mcp never calls it. A browser-capable agent can fetch that JSON itself and hand it
 * over; this converts it (GGG character-API item shape, which poe.ninja mirrors) to PoB-shaped XML so the canonical
 * model and the audit tools can read it. That XML has no PoB class ids, so the calc engine cannot run it: use the
 * "Export to PoB" code for what-if calculations.
 */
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
const ASCENDANCY_CLASS: Record<string, string> = {
  infernalist: "Witch", "blood mage": "Witch", lich: "Witch", "abyssal lich": "Witch", deadeye: "Ranger", pathfinder: "Ranger",
  titan: "Warrior", warbringer: "Warrior", "smith of kitava": "Warrior", stormweaver: "Sorceress", chronomancer: "Sorceress", "disciple of varashta": "Sorceress",
  witchhunter: "Mercenary", "gemling legionnaire": "Mercenary", tactician: "Mercenary", invoker: "Monk", "acolyte of chayula": "Monk", "martial artist": "Monk",
  amazon: "Huntress", ritualist: "Huntress", oracle: "Druid", shaman: "Druid",
};

export function isNinjaCharacterJson(v: unknown): boolean {
  const c = obj(v) && (obj((v as J).character) ?? (v as J));
  return Boolean(c && str(c!.name) && (Array.isArray(c!.equipment) || Array.isArray(c!.items) || obj(c!.passives) || Array.isArray(c!.passiveSelection)));
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const prop = (it: J, name: string) => arr(it.properties).map(obj).find((p) => p && str(p.name)?.toLowerCase() === name)?.values;
const firstVal = (v: unknown) => num(Number(String(arr(arr(v)[0])[0] ?? "").replace(/[^\d.]/g, "")));

export function ninjaJsonToXml(json: unknown): string {
  const root = obj(json) ?? {};
  const c = obj(root.character) ?? root;
  const cls = str(c.class) ?? str(c.className) ?? "Unknown";
  const asc = str(c.ascendancyClass) ?? str(c.ascendancy) ?? (ASCENDANCY_CLASS[cls.toLowerCase()] ? cls : "None");
  const className = ASCENDANCY_CLASS[cls.toLowerCase()] ?? cls;
  const level = num(c.level) ?? 1;

  const eq = [...arr(c.equipment), ...arr(c.items)].map((x) => obj(x)).filter((x): x is J => Boolean(x)).map((x) => ({ slotRaw: str(x.inventoryId) ?? str(x.slot) ?? "", item: obj(x.itemData) ?? x }));
  const items: string[] = [], slots: string[] = [], skills: string[] = [];
  eq.forEach(({ slotRaw, item }, i) => {
    const id = i + 1;
    items.push(`<Item id="${id}">\n${esc(tradeItemText(item as TradeItem))}\n</Item>`);
    const slot = SLOTS[slotRaw.toLowerCase()];
    if (slot) slots.push(`<Slot name="${slot}" itemId="${id}"/>`);
    const gems = arr(item.socketedItems).map(obj).filter((g): g is J => Boolean(g)).map((g) => `<Gem nameSpec="${esc(str(g.typeLine) ?? str(g.baseType) ?? "")}" level="${firstVal(g.properties && prop(g, "level")) ?? 20}" quality="${firstVal(prop(g, "quality")) ?? 0}" enabled="true"${g.support === true ? ' skillId="Support"' : ""}/>`);
    if (gems.length) skills.push(`<Skill label="${esc(slotRaw)}" enabled="true"${slot ? ` slot="${slot}"` : ""}>${gems.join("")}</Skill>`);
  });
  // A flat skills list ({ name|typeLine, level, quality, supports: [...] }) when the source has one.
  for (const s of arr(c.skills).map(obj).filter((x): x is J => Boolean(x))) {
    const name = str(s.name) ?? str(s.typeLine);
    if (!name) continue;
    const g = (n: string, l: unknown, q: unknown, sup: boolean) => `<Gem nameSpec="${esc(n)}" level="${num(l) ?? 20}" quality="${num(q) ?? 0}" enabled="true"${sup ? ' skillId="Support"' : ""}/>`;
    const supports = arr(s.supports).map((x) => (typeof x === "string" ? { name: x } : obj(x))).filter((x): x is J => Boolean(x) && Boolean(str(x!.name)));
    skills.push(`<Skill label="${esc(name)}" enabled="true">${g(name, s.level, s.quality, false)}${supports.map((x) => g(str(x.name)!, x.level, x.quality, true)).join("")}</Skill>`);
  }

  const passives = obj(c.passives);
  const nodes = [...arr(passives?.hashes), ...arr(c.passiveSelection), ...arr(c.hashes)].filter((n): n is number => typeof n === "number");
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`, `<PathOfBuilding2>`,
    `<Build level="${level}" className="${esc(className)}" ascendClassName="${esc(asc)}" mainSocketGroup="1"/>`,
    `<Tree activeSpec="1"><Spec treeVersion="1_0" nodes="${nodes.join(",")}"/></Tree>`,
    `<Skills activeSkillSet="1"><SkillSet id="1">${skills.join("")}</SkillSet></Skills>`,
    `<Items activeItemSet="1">${items.join("\n")}<ItemSet id="1">${slots.join("")}</ItemSet></Items>`,
    `</PathOfBuilding2>`,
  ].join("\n");
}
