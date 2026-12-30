import { loadBasesPack10 } from "../data/gamedata.js";
import { detectRadiusJewel } from "./jewelRadius.js";
import { isSinisterJewelSocket } from "./jewels.js";
import type { ParsedPobBuild } from "./parser.js";
import { resolveTreePack, type BundledTreeNode, type BundledTreePack } from "./tree.js";

export interface DeadPassiveEntry {
  node_id: number;
  name: string;
  reason: string;
  weapon_set?: 1 | 2 | 3;
  is_connector: false;
}

export interface RadiusJewelPassiveEntry {
  node_id: number;
  name: string;
  reason: string;
  covered_by_jewel: string;
  socket_id: number;
}

export interface DeadPassivesAnalysis {
  dead_passives: DeadPassiveEntry[];
  dead_passive_count: number;
  radius_jewel_passives: RadiusJewelPassiveEntry[];
  connector_node_ids: number[];
}

type TreeNodeWithGeom = BundledTreeNode & {
  x?: number;
  y?: number;
  g?: number;
};

type TreePackWithGeom = BundledTreePack & {
  groups?: Record<string, [number, number]>;
};

interface ActiveRadiusSource {
  jewelName: string;
  socketId: number;
  x: number;
  y: number;
  radiusUnits: number;
}

interface BuildMechanicContext {
  hasBannerSkill: boolean;
  hasAuraSkill: boolean;
  hasMinionSkill: boolean;
  hasMinionDamageAppliesToYou: boolean;
  hasTotemSkill: boolean;
  hasTrapSkill: boolean;
  hasGrenadeSkill: boolean;
  hasCurseOrMarkSkill: boolean;
  hasEnergyShield: boolean;
  esCheckEnabled: boolean;
  hasEldritchBattery: boolean;
  weaponClasses: Set<WeaponClass>;
}

type WeaponClass =
  | "bow"
  | "crossbow"
  | "wand"
  | "quarterstaff"
  | "spear"
  | "flail"
  | "claw"
  | "dagger"
  | "mace"
  | "axe"
  | "sword"
  | "shield"
  | "focus";

interface DeadCandidate {
  nodeId: number;
  name: string;
  kind: BundledTreeNode["k"];
  reason: string;
  weaponSet?: 1 | 2 | 3;
  coveredBy?: { jewelName: string; socketId: number };
}

// ---------------------------------------------------------------------------
// Skill & mechanic detection regexes (PoE2 1.0)
// ---------------------------------------------------------------------------

const BANNER_SKILL_RE = /\bbanner\b/i;

/**
 * True PoE2 1.0 Aura Skills.
 * Explicitly excludes Persistent Buffs / Heralds such as Berserk, Scavenged Plating,
 * Wind Dancer, Time of Need, Ghost Dance, Archmage, and Herald of Ash/Ice/Thunder/Blood/Plague.
 */
const AURA_SKILL_RE =
  /\b(?:purity\s+of\s+(?:fire|cold|lightning|ice|elements)|discipline|malice|determination|grace|haste|clarity|vitality|precision|zealotry|malevolence|pride|anger|wrath|hatred|envy|overwhelming\s+presence|blasphemy)\b/i;

const NON_AURA_BUFF_RE =
  /\b(?:berserk|scavenged\s+plating|wind\s+dancer|time\s+of\s+need|ghost\s+dance|herald\s+of\s+|grim\s+feast|archmage|combat\s+frenzy|charge\s+infusion|lingering\s+illusion|magma\s+barrier|alchemical\s+boon|convalescence)\b/i;

const MINION_SKILL_RE =
  /\b(?:skeletal|raise\s+zombie|raging\s+spirits|spectre|bind\s+spectre|summon\s+|infernal\s+hound|companion|tame\s+beast|unearth|animate\s+|living\s+lightning|volatile\s+dead|pain\s+offering|soul\s+offering|bone\s+offering|manifest\s+weapon)\b/i;

const MINION_AFFECTS_YOU_RE =
  /minions?\s+(?:damage|increases\s+and\s+reductions\s+to\s+minion\s+damage)\s+also\s+affect\s+you|\bspiritual\s+aid\b|\bmanifest\s+weapon\b|\bsacrifice\s+of\s+loyalty\b/i;

const TOTEM_SKILL_RE =
  /\b(?:totem|ballista|dark\s+effigy|mortar\s+cannon|ancestral\s+warrior)\b/i;

const TRAP_SKILL_RE = /\btrap\b/i;
const GRENADE_SKILL_RE = /\bgrenade\b/i;

const CURSE_OR_MARK_SKILL_RE =
  /\b(?:curse|enfeeble|temporal\s+chains|vulnerability|despair|elemental\s+weakness|flammability|frostbite|conductivity|hypothermia|punishment|mark\s+for\s+death|assassin'?s\s+mark|sniper'?s\s+mark|poacher'?s\s+mark|warlord'?s\s+mark|voltaic\s+mark|freezing\s+mark|bloodhound'?s\s+mark|grim\s+mark|hand\s+of\s+chayula)\b/i;

const CURSE_OR_MARK_MOD_RE =
  /\b(?:curse|cursed)\s+(?:enemies|targets)\s+(?:on\s+hit|with)\b|\b(?:apply|inflict|trigger)s?\s+(?:a\s+)?(?:curse|mark)\b|\bapply\s+(?:enfeeble|temporal\s+chains|vulnerability|despair|elemental\s+weakness|flammability|frostbite|conductivity|hypothermia|punishment)\b|\bmark\s+(?:enemies|targets)\s+on\s+hit\b/i;

// ---------------------------------------------------------------------------
// Passive stat-line matchers (strict, zero false positives)
// ---------------------------------------------------------------------------

const PURE_ATTR_LINE_RE =
  /^[+-]?\d+\s+to\s+(?:Strength|Dexterity|Intelligence|all\s+Attributes|Strength\s+and\s+Dexterity|Strength\s+and\s+Intelligence|Dexterity\s+and\s+Intelligence)$/i;

const BANNER_STAT_RE = /\b(?:banner|banners|valour)\b/i;
const AURA_STAT_RE = /\baura\s+skills?\b|\bauras?\s+from\s+your\s+skills?\b|\byour\s+aura\s+buffs?\b/i;
const MINION_STAT_RE = /\bminions?\b|\bfor\s+command\s+skills?\b/i;
const TOTEM_STAT_RE = /\btotems?\b/i;
const TRAP_STAT_RE = /\btraps?\b/i;
const GRENADE_STAT_RE = /\bgrenades?\b/i;

const CURSE_DEFENSIVE_LINE_RE =
  /\bremove\s+a\s+curse\b|\bcurse[sd]?\s+on\s+you\b|\beffect\s+of\s+curses?\s+on\s+you\b|\bunaffected\s+by\s+curses?\b|\bimmune\s+to\s+curses?\b/i;
const CURSE_OR_MARK_STAT_RE =
  /\b(?:curses?|hex(?:es|ed)?|marks?|marked)\b/i;

const ES_STAT_RE = /\benergy\s+shield\b/i;
const ES_NON_ES_STAT_RE =
  /\b(?:armour|evasion|life|mana|resistances?|deflect(?:ion)?|block|damage|critical|crit|movement\s+speed|attack\s+speed|cast\s+speed|intelligence|strength|dexterity|attributes?|spirit|spell|attack|flask|charm|chaos\s+inoculation|light\s+radius)\b/i;

const WEAPON_STAT_RULES: ReadonlyArray<{
  cls: WeaponClass;
  label: string;
  re: RegExp;
}> = [
  { cls: "bow", label: "Bows", re: /\bbows?\b/i },
  { cls: "crossbow", label: "Crossbows", re: /\bcrossbows?\b/i },
  { cls: "wand", label: "Wands", re: /\bwands?\b/i },
  { cls: "quarterstaff", label: "Quarterstaves", re: /\bquartersta(?:ff|ves)\b/i },
  { cls: "spear", label: "Spears", re: /\bspears?\b/i },
  { cls: "flail", label: "Flails", re: /\bflails?\b/i },
  { cls: "claw", label: "Claws", re: /\bclaws?\b/i },
  { cls: "dagger", label: "Daggers", re: /\bdaggers?\b/i },
  { cls: "mace", label: "Maces", re: /\bmaces?\b/i },
  { cls: "axe", label: "Axes", re: /\baxes?\b/i },
  { cls: "sword", label: "Swords", re: /\bswords?\b/i },
  {
    cls: "shield",
    label: "Shields",
    re: /\b(?:from\s+equipped\s+shield|with\s+shields?|while\s+(?:holding|wielding|carrying)\s+a\s+shield|shield\s+skills?|raised\s+shield)\b/i,
  },
  {
    cls: "focus",
    label: "Foci",
    re: /\b(?:from\s+equipped\s+focus|with\s+foci|while\s+(?:holding|wielding)\s+a\s+focus)\b/i,
  },
];

const FROM_NOTHING_RE = /\bFrom\s+Nothing\b/i;
const FROM_NOTHING_KEYSTONE_RE = /in\s+Radius\s+of\s+(.+?)\s+can\s+be\s+Allocated/i;
const WEAPON_SLOT_RE = /^Weapon\s+[12](?:\s+(?:Swap|Set\s+3))?$/i;
const BASE_TYPE_TO_WEAPON_CLASS: Readonly<Record<string, WeaponClass>> = {
  Bow: "bow",
  Crossbow: "crossbow",
  Wand: "wand",
  Quarterstaff: "quarterstaff",
  Spear: "spear",
  Flail: "flail",
  Claw: "claw",
  Dagger: "dagger",
  "One Hand Mace": "mace",
  "Two Hand Mace": "mace",
  "One Hand Axe": "axe",
  "Two Hand Axe": "axe",
  "One Hand Sword": "sword",
  "Two Hand Sword": "sword",
  Buckler: "shield",
  "Crest Shield": "shield",
  Targe: "shield",
  "Tower Shield": "shield",
  Focus: "focus",
};

const BASE_FALLBACK_MATCHERS: ReadonlyArray<{ cls: WeaponClass; re: RegExp }> = [
  { cls: "crossbow", re: /\bcrossbow\b/i },
  { cls: "bow", re: /\bbow\b/i },
  { cls: "wand", re: /\bwand\b/i },
  { cls: "quarterstaff", re: /\bquarterstaff|warstaff\b/i },
  { cls: "spear", re: /\bspear\b/i },
  { cls: "flail", re: /\bflail\b/i },
  { cls: "claw", re: /\bclaw\b/i },
  { cls: "dagger", re: /\bdagger|kris|dirk|knife|stiletto|poignard|tanto|sai\b/i },
  { cls: "mace", re: /\bmace|club|hammer|maul|sledgehammer\b/i },
  { cls: "axe", re: /\baxe|hatchet|cleaver\b/i },
  { cls: "sword", re: /\bsword|blade|rapier|sabre|cutlass|foil|estoc|gladius|katana|falchion|scimitar|claymore|zweihander\b/i },
  { cls: "shield", re: /\b(?:tower\s+shield|crest\s+shield|buckler|targe|shield)\b/i },
  { cls: "focus", re: /\bfocus\b/i },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getNodeCoords(
  node: TreeNodeWithGeom | undefined,
  pack: TreePackWithGeom,
): { x: number; y: number } | null {
  if (!node) return null;
  if (
    typeof node.x === "number" &&
    Number.isFinite(node.x) &&
    typeof node.y === "number" &&
    Number.isFinite(node.y)
  ) {
    return { x: node.x, y: node.y };
  }
  if (typeof node.g === "number" && pack.groups) {
    const grp = pack.groups[String(node.g)];
    if (Array.isArray(grp) && grp.length >= 2 && Number.isFinite(grp[0]) && Number.isFinite(grp[1])) {
      return { x: grp[0], y: grp[1] };
    }
  }
  return null;
}

function resolveNodeDisplayAndStats(
  nodeId: number,
  node: BundledTreeNode,
  build: ParsedPobBuild,
): { name: string; stats: string[] } {
  const overrideEid = build.variantOverrides?.[nodeId];
  if (overrideEid !== undefined && node.v && node.v.length > 0) {
    const matched = node.v.find((v) => v.eid === overrideEid);
    if (matched) {
      return { name: matched.n || node.n, stats: matched.s ?? node.s ?? [] };
    }
  }

  if (node.o) {
    const ascOpt = build.ascendancy ? node.o[build.ascendancy] : undefined;
    const clsOpt = build.className ? node.o[build.className] : undefined;
    const opt = ascOpt ?? clsOpt;
    if (opt) {
      return { name: opt.n || node.n, stats: opt.s ?? node.s ?? [] };
    }
  }

  return { name: node.n, stats: node.s ?? [] };
}

function collectEquippedWeaponClasses(build: ParsedPobBuild, dataPath?: string): Set<WeaponClass> {
  const classes = new Set<WeaponClass>();
  let basesMap: Record<string, { type: string }> | null = null;
  try {
    basesMap = loadBasesPack10(dataPath).bases;
  } catch {
    basesMap = null;
  }

  for (const item of build.items) {
    if (!WEAPON_SLOT_RE.test(item.slot)) continue;
    const base = item.base?.trim();
    if (!base) continue;

    const entry = basesMap?.[base];
    if (entry) {
      const mapped = BASE_TYPE_TO_WEAPON_CLASS[entry.type];
      if (mapped) classes.add(mapped);
      continue;
    }

    for (const matcher of BASE_FALLBACK_MATCHERS) {
      if (matcher.re.test(base)) {
        classes.add(matcher.cls);
        break;
      }
    }
  }

  return classes;
}

function collectRadiusSources(
  build: ParsedPobBuild,
  pack: TreePackWithGeom,
  dataPath?: string,
): ActiveRadiusSource[] {
  const sources: ActiveRadiusSource[] = [];
  const keystoneCoordsByName = new Map<string, { nodeId: number; x: number; y: number }>();

  const jewels: Array<{
    nodeId: number;
    name: string;
    base: string;
    implicits: string[];
    explicits: string[];
    raw?: string;
  }> = [...(build.jewels ?? [])];

  // Also check items with explicit "Jewel <nodeId>" slots if absent from build.jewels
  const seenSocketIds = new Set(jewels.map((j) => j.nodeId));
  for (const item of build.items) {
    const m = item.slot.match(/^Jewel\s+(\d+)$/i);
    if (!m) continue;
    const nodeId = Number(m[1]);
    if (!Number.isInteger(nodeId) || nodeId <= 0 || seenSocketIds.has(nodeId)) continue;
    seenSocketIds.add(nodeId);
    jewels.push({
      nodeId,
      name: item.name,
      base: item.base,
      implicits: item.implicits ?? [],
      explicits: item.explicits ?? [],
      raw: item.raw,
    });
  }

  const ensureKeystoneCoords = () => {
    if (keystoneCoordsByName.size > 0) return;
    for (const [idStr, node] of Object.entries(pack.nodes)) {
      if (node.k !== "keystone" || !node.n) continue;
      const coords = getNodeCoords(node as TreeNodeWithGeom, pack);
      if (coords) {
        keystoneCoordsByName.set(node.n.trim().toLowerCase(), {
          nodeId: Number(idStr),
          x: coords.x,
          y: coords.y,
        });
      }
    }
  };

  for (const jewel of jewels) {
    if (!Number.isInteger(jewel.nodeId) || jewel.nodeId <= 0) continue;
    const detected = detectRadiusJewel(jewel);
    if (!detected) continue;

    const jewelName = jewel.name?.trim() || jewel.base?.trim() || "Radius Jewel";
    const fullText = [
      jewel.name ?? "",
      jewel.base ?? "",
      ...jewel.implicits,
      ...jewel.explicits,
      jewel.raw ?? "",
    ].join("\n");

    // From Nothing projects its radius around the named Keystone instead of its own socket.
    if (FROM_NOTHING_RE.test(fullText)) {
      const ksMatch = fullText.match(FROM_NOTHING_KEYSTONE_RE);
      if (ksMatch?.[1]) {
        ensureKeystoneCoords();
        const ks = keystoneCoordsByName.get(ksMatch[1].trim().toLowerCase());
        if (ks) {
          sources.push({
            jewelName,
            socketId: jewel.nodeId,
            x: ks.x,
            y: ks.y,
            radiusUnits: detected.radius_units,
          });
          continue;
        }
      }
    }

    const socketNode = pack.nodes[String(jewel.nodeId)] as TreeNodeWithGeom | undefined;
    if (
      isSinisterJewelSocket(jewel.nodeId, {
        socketName: socketNode?.n,
        nodeStats: socketNode?.s,
        dataPath,
      })
    ) {
      continue;
    }

    const coords = getNodeCoords(socketNode, pack);
    if (!coords) continue;

    sources.push({
      jewelName,
      socketId: jewel.nodeId,
      x: coords.x,
      y: coords.y,
      radiusUnits: detected.radius_units,
    });
  }

  return sources;
}

function findCoveringRadiusJewel(
  nodeId: number,
  pack: TreePackWithGeom,
  sources: readonly ActiveRadiusSource[],
): { jewelName: string; socketId: number } | undefined {
  if (sources.length === 0) return undefined;
  const node = pack.nodes[String(nodeId)] as TreeNodeWithGeom | undefined;
  const coords = getNodeCoords(node, pack);
  if (!coords) return undefined;

  let best: { jewelName: string; socketId: number; dist: number } | undefined;
  for (const src of sources) {
    const dist = Math.hypot(coords.x - src.x, coords.y - src.y);
    if (dist > src.radiusUnits) continue;
    if (
      !best ||
      dist < best.dist ||
      (dist === best.dist && src.socketId < best.socketId)
    ) {
      best = { jewelName: src.jewelName, socketId: src.socketId, dist };
    }
  }
  return best ? { jewelName: best.jewelName, socketId: best.socketId } : undefined;
}

function buildMechanicContext(
  build: ParsedPobBuild,
  allocatedNodeIds: ReadonlySet<number>,
  pack: BundledTreePack,
  dataPath?: string,
): BuildMechanicContext {
  let hasBannerSkill = false;
  let hasAuraSkill = false;
  let hasMinionSkill = false;
  let hasTotemSkill = false;
  let hasTrapSkill = false;
  let hasGrenadeSkill = false;
  let hasCurseOrMarkSkill = false;
  let hasEldritchBattery = false;
  let hasMinionDamageAppliesToYou = false;

  for (const group of build.skillGroups) {
    if (!group.enabled) continue;
    const groupText = group.label ?? "";
    const hasBlasphemy = group.gems.some(
      (g) => g.enabled && /\bblasphemy\b/i.test(g.name),
    );
    if (hasBlasphemy) hasAuraSkill = true;

    for (const gem of group.gems) {
      if (!gem.enabled) continue;
      const name = gem.name.trim();
      if (!name) continue;
      if (gem.isSupport) {
        if (/\bblasphemy\b/i.test(name)) hasAuraSkill = true;
        continue;
      }

      if (BANNER_SKILL_RE.test(name)) {
        hasBannerSkill = true;
        hasAuraSkill = true;
      }
      if (!NON_AURA_BUFF_RE.test(name) && AURA_SKILL_RE.test(name)) {
        hasAuraSkill = true;
      }
      if (MINION_SKILL_RE.test(name)) {
        hasMinionSkill = true;
      }
      if (TOTEM_SKILL_RE.test(name)) {
        hasTotemSkill = true;
      }
      if (TRAP_SKILL_RE.test(name)) {
        hasTrapSkill = true;
      }
      if (GRENADE_SKILL_RE.test(name)) {
        hasGrenadeSkill = true;
      }
      if (CURSE_OR_MARK_SKILL_RE.test(name)) {
        hasCurseOrMarkSkill = true;
      }
    }

    if (/\b(?:curse|mark)\b/i.test(groupText) && group.gems.some((g) => g.enabled && !g.isSupport)) {
      hasCurseOrMarkSkill = true;
    }
  }

  // Check allocated nodes for keystones/mods that enable otherwise-dead mechanics
  for (const id of allocatedNodeIds) {
    const node = pack.nodes[String(id)];
    if (!node) continue;
    const { name, stats } = resolveNodeDisplayAndStats(id, node, build);
    const combined = [name, ...stats].join("\n");
    if (/\beldritch\s+battery\b/i.test(name)) {
      hasEldritchBattery = true;
    }
    if (MINION_AFFECTS_YOU_RE.test(combined)) {
      hasMinionDamageAppliesToYou = true;
    }
    if (/totems?\s+you\s+place\s+grant\s+embankment\s+auras/i.test(combined) && hasTotemSkill) {
      hasAuraSkill = true;
    }
  }

  // Check equipped items & jewels for curse/mark on hit, granted aura/minion/banner skills, or Spiritual Aid
  const allModLines: string[] = [...(build.customMods ?? [])];
  for (const item of build.items) {
    allModLines.push(...(item.implicits ?? []), ...(item.explicits ?? []));
  }
  for (const jewel of build.jewels ?? []) {
    allModLines.push(...(jewel.implicits ?? []), ...(jewel.explicits ?? []));
  }
  for (const line of allModLines) {
    if (CURSE_OR_MARK_MOD_RE.test(line)) hasCurseOrMarkSkill = true;
    if (MINION_AFFECTS_YOU_RE.test(line)) hasMinionDamageAppliesToYou = true;
    if (/grants?\s+skill:.*\bbanner\b/i.test(line)) {
      hasBannerSkill = true;
      hasAuraSkill = true;
    }
    if (/grants?\s+skill:.*\b(?:purity\s+of|discipline|malice|determination|grace|haste|clarity|vitality|precision|zealotry|malevolence|pride|anger|wrath|hatred|envy|overwhelming\s+presence)\b/i.test(line)) {
      hasAuraSkill = true;
    }
    if (/grants?\s+skill:.*\b(?:skeletal|summon|zombie|spectre|raging\s+spirits|infernal\s+hound|companion)\b/i.test(line)) {
      hasMinionSkill = true;
    }
  }

  const s = build.stats ?? {};
  const hasExplicitEsStat =
    typeof s.EnergyShield === "number" && Number.isFinite(s.EnergyShield);
  const esVal = hasExplicitEsStat ? s.EnergyShield! : 0;
  const hasDefensiveStats =
    hasExplicitEsStat ||
    (typeof s.Life === "number" && s.Life > 0) ||
    (typeof s.TotalEHP === "number" && s.TotalEHP > 0) ||
    (typeof s.EHP === "number" && s.EHP > 0) ||
    (typeof s.Armour === "number" && s.Armour > 0) ||
    (typeof s.Evasion === "number" && s.Evasion > 0);

  return {
    hasBannerSkill,
    hasAuraSkill,
    hasMinionSkill,
    hasMinionDamageAppliesToYou,
    hasTotemSkill,
    hasTrapSkill,
    hasGrenadeSkill,
    hasCurseOrMarkSkill,
    hasEnergyShield: esVal > 0,
    esCheckEnabled: hasDefensiveStats,
    hasEldritchBattery,
    weaponClasses: collectEquippedWeaponClasses(build, dataPath),
  };
}

/**
 * Classifies a single stat line. Returns the dead mechanic reason if and only if
 * the ENTIRE stat line depends strictly on an unused mechanic in `ctx`.
 * Returns `null` for any generic, active, or hybrid stat line.
 */
function classifyDeadStatLine(line: string, ctx: BuildMechanicContext): string | null {
  const text = line.trim();
  if (!text) return null;

  // 1. Banner (check before Aura because Banner nodes mention "Aura Magnitudes")
  if (BANNER_STAT_RE.test(text)) {
    return ctx.hasBannerSkill ? null : "no Banner skill enabled";
  }

  // 2. Aura Effect / Aura Skill Magnitude
  if (AURA_STAT_RE.test(text)) {
    return ctx.hasAuraSkill ? null : "no Aura or Banner skill enabled";
  }

  // 3. Minion
  if (MINION_STAT_RE.test(text)) {
    if (ctx.hasMinionSkill || ctx.hasMinionDamageAppliesToYou) return null;
    return "no Minion skill enabled";
  }

  // 4. Totem
  if (TOTEM_STAT_RE.test(text)) {
    return ctx.hasTotemSkill ? null : "no Totem skill enabled";
  }

  // 5. Trap
  if (TRAP_STAT_RE.test(text)) {
    return ctx.hasTrapSkill ? null : "no Trap skill enabled";
  }

  // 6. Grenade
  if (GRENADE_STAT_RE.test(text)) {
    return ctx.hasGrenadeSkill ? null : "no Grenade skill enabled";
  }

  // 7. Curse / Mark (skip defensive anti-curse lines such as "Remove a Curse")
  if (!CURSE_DEFENSIVE_LINE_RE.test(text) && CURSE_OR_MARK_STAT_RE.test(text)) {
    return ctx.hasCurseOrMarkSkill ? null : "no Curse or Mark skill/source enabled";
  }

  // 8. Weapon-type-specific
  for (const rule of WEAPON_STAT_RULES) {
    if (rule.re.test(text)) {
      if (ctx.weaponClasses.has(rule.cls)) return null;
      return `no ${rule.label} equipped in any weapon set`;
    }
  }

  // 9. Energy Shield-only (never match hybrid Life/Armour/Evasion/Mana/etc. lines)
  if (
    ctx.esCheckEnabled &&
    !ctx.hasEnergyShield &&
    !ctx.hasEldritchBattery &&
    ES_STAT_RE.test(text) &&
    !ES_NON_ES_STAT_RE.test(text)
  ) {
    return "0 Energy Shield (and no Eldritch Battery)";
  }

  return null;
}

function classifyDeadNode(stats: readonly string[], ctx: BuildMechanicContext): string | null {
  const nonEmpty = stats.map((s) => s.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return null;
  if (nonEmpty.every((line) => PURE_ATTR_LINE_RE.test(line))) return null;

  const reasons = new Set<string>();
  for (const line of nonEmpty) {
    const reason = classifyDeadStatLine(line, ctx);
    if (!reason) return null; // Hybrid or live stat line — never flag as dead.
    reasons.add(reason);
  }

  return [...reasons].join("; ");
}

function bfsReachable(
  subgraph: ReadonlySet<number>,
  excludedNodeId: number,
  roots: readonly number[],
  adj: Readonly<Record<string, number[]>>,
): Set<number> {
  const visited = new Set<number>();
  const queue: number[] = [];
  for (const r of roots) {
    if (r === excludedNodeId || !subgraph.has(r) || visited.has(r)) continue;
    visited.add(r);
    queue.push(r);
  }
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    const nbrs = adj[String(cur)];
    if (!nbrs) continue;
    for (const nbr of nbrs) {
      if (nbr === excludedNodeId || !subgraph.has(nbr) || visited.has(nbr)) continue;
      visited.add(nbr);
      queue.push(nbr);
    }
  }
  return visited;
}

function wouldDisconnectLiveNode(
  candidateId: number,
  subgraph: ReadonlySet<number>,
  liveNodes: ReadonlySet<number>,
  classStartSet: ReadonlySet<number>,
  adj: Readonly<Record<string, number[]>>,
): boolean {
  const rootsInSubgraph: number[] = [];
  for (const id of classStartSet) {
    if (subgraph.has(id) && id !== candidateId) rootsInSubgraph.push(id);
  }

  if (rootsInSubgraph.length > 0) {
    const reachableWith = bfsReachable(subgraph, -1, rootsInSubgraph, adj);
    const reachableWithout = bfsReachable(subgraph, candidateId, rootsInSubgraph, adj);
    for (const id of reachableWith) {
      if (id === candidateId) continue;
      if (liveNodes.has(id) && !reachableWithout.has(id)) {
        return true;
      }
    }
    return false;
  }

  // Fallback for synthetic snippets without a class start node:
  // check if removing candidateId splits two live nodes within its connected component.
  const component = bfsReachable(subgraph, -1, [candidateId], adj);
  const componentLiveRoots: number[] = [];
  for (const id of component) {
    if (id !== candidateId && liveNodes.has(id)) componentLiveRoots.push(id);
  }
  if (componentLiveRoots.length <= 1) return false;

  const reachableWithout = bfsReachable(subgraph, candidateId, [componentLiveRoots[0]!], adj);
  for (let i = 1; i < componentLiveRoots.length; i++) {
    if (!reachableWithout.has(componentLiveRoots[i]!)) return true;
  }
  return false;
}

/**
 * Deterministically detects allocated passive nodes whose base stats belong strictly to unused
 * build mechanics (Banner, Aura, Minion, Totem, Trap, Grenade, Curse/Mark, unequipped weapon
 * classes, ES-only at 0 ES), separating:
 * - `dead_passives`: genuinely refundable wasted points outside all active jewel radii and not
 *   required as pathing connectors for any live node, Keystone, or Jewel Socket.
 * - `radius_jewel_passives`: nodes with dead base stats that lie inside an active radius jewel
 *   (e.g. Against the Darkness, Time-Lost, Controlled Metamorphosis, Heroic Tragedy, Undying Hate).
 * - `connector_node_ids`: dead-base-stat nodes protected because removing them would disconnect
 *   a live node, Keystone, or Jewel Socket from the class start node.
 */
export function analyzeDeadPassives(
  build: ParsedPobBuild,
  opts: { dataPath?: string } = {},
): DeadPassivesAnalysis {
  const empty: DeadPassivesAnalysis = {
    dead_passives: [],
    dead_passive_count: 0,
    radius_jewel_passives: [],
    connector_node_ids: [],
  };

  let pack: TreePackWithGeom;
  try {
    pack = resolveTreePack({ dataPath: opts.dataPath }).raw as TreePackWithGeom;
  } catch {
    return empty;
  }

  const adj = pack.adj ?? {};
  const classStartSet = new Set(pack.classStartIds ?? []);

  const ws1 = new Set((build.weaponSet1NodeIds ?? []).filter((id) => Number.isInteger(id) && id > 0));
  const ws2 = new Set((build.weaponSet2NodeIds ?? []).filter((id) => Number.isInteger(id) && id > 0));
  const ws3 = new Set((build.weaponSet3NodeIds ?? []).filter((id) => Number.isInteger(id) && id > 0));
  const wsUnion = new Set<number>([...ws1, ...ws2, ...ws3]);

  const allocated = new Set<number>();
  for (const id of build.passiveNodeIds ?? []) {
    if (Number.isInteger(id) && id > 0) allocated.add(id);
  }
  for (const id of wsUnion) allocated.add(id);

  if (allocated.size === 0) return empty;

  const globalSet = new Set<number>();
  for (const id of allocated) {
    if (!wsUnion.has(id)) globalSet.add(id);
  }

  const ws1Graph = new Set<number>([...globalSet, ...ws1]);
  const ws2Graph = new Set<number>([...globalSet, ...ws2]);
  const ws3Graph = new Set<number>([...globalSet, ...ws3]);

  const getWeaponSet = (id: number): 1 | 2 | 3 | undefined => {
    if (ws1.has(id)) return 1;
    if (ws2.has(id)) return 2;
    if (ws3.has(id)) return 3;
    return undefined;
  };

  const radiusSources = collectRadiusSources(build, pack, opts.dataPath);
  const ctx = buildMechanicContext(build, allocated, pack, opts.dataPath);

  const radiusJewelPassives: Array<RadiusJewelPassiveEntry & { kind: BundledTreeNode["k"] }> = [];
  const deadCandidateMap = new Map<number, DeadCandidate>();

  for (const nodeId of allocated) {
    if (classStartSet.has(nodeId)) continue;
    const node = pack.nodes[String(nodeId)];
    if (!node) continue;
    if (
      node.q === 1 ||
      Boolean(node.a) ||
      node.k === "ascendancy" ||
      node.k === "keystone" ||
      node.k === "jewel" ||
      node.js === 1
    ) {
      continue;
    }

    const { name, stats } = resolveNodeDisplayAndStats(nodeId, node, build);
    const reason = classifyDeadNode(stats, ctx);
    if (!reason) continue;

    const coveredBy = findCoveringRadiusJewel(nodeId, pack, radiusSources);
    if (coveredBy) {
      radiusJewelPassives.push({
        node_id: nodeId,
        name,
        reason,
        covered_by_jewel: coveredBy.jewelName,
        socket_id: coveredBy.socketId,
        kind: node.k,
      });
      continue;
    }

    deadCandidateMap.set(nodeId, {
      nodeId,
      name,
      kind: node.k,
      reason,
      weaponSet: getWeaponSet(nodeId),
    });
  }

  // Fixed-point pathing-connector protection:
  // A candidate is protected as a connector if removing it disconnects ANY live node
  // (including Keystones, Jewel Sockets, Notables, travel nodes, and radius_jewel_passives).
  const liveNodes = new Set<number>();
  for (const id of allocated) {
    if (!deadCandidateMap.has(id)) liveNodes.add(id);
  }

  const connectorIds = new Set<number>();
  let promoted = true;
  while (promoted && deadCandidateMap.size > 0) {
    promoted = false;
    for (const [nodeId, cand] of deadCandidateMap) {
      const subgraph =
        cand.weaponSet === 1
          ? ws1Graph
          : cand.weaponSet === 2
            ? ws2Graph
            : cand.weaponSet === 3
              ? ws3Graph
              : globalSet.size > 0
                ? globalSet
                : allocated;

      const isConn = wouldDisconnectLiveNode(nodeId, subgraph, liveNodes, classStartSet, adj);
      if (isConn) {
        connectorIds.add(nodeId);
        liveNodes.add(nodeId);
        deadCandidateMap.delete(nodeId);
        promoted = true;
      }
    }
  }

  const kindOrder = (k: BundledTreeNode["k"]): number => (k === "notable" ? 0 : 1);

  const deadPassives: DeadPassiveEntry[] = [...deadCandidateMap.values()]
    .sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind) || a.nodeId - b.nodeId)
    .map((c) => ({
      node_id: c.nodeId,
      name: c.name,
      reason: c.reason,
      ...(c.weaponSet !== undefined ? { weapon_set: c.weaponSet } : {}),
      is_connector: false as const,
    }));

  const sortedRadiusPassives: RadiusJewelPassiveEntry[] = radiusJewelPassives
    .sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind) || a.node_id - b.node_id)
    .map(({ kind: _kind, ...rest }) => rest);

  return {
    dead_passives: deadPassives,
    dead_passive_count: deadPassives.length,
    radius_jewel_passives: sortedRadiusPassives,
    connector_node_ids: [...connectorIds].sort((a, b) => a - b),
  };
}
