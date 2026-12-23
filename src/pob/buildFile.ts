import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import type { IndexedBuildEntry, IndexedBuildSource, IndexedBuildStage } from "../data/builds.js";

const MAX_ZIP_ENTRIES = 60;
const MAX_ZIP_ENTRY_BYTES = 2 * 1024 * 1024; // 2 MiB per .build file
const MAX_ZIP_TOTAL_BYTES = 16 * 1024 * 1024; // 16 MiB total uncompressed

export interface RawPoe2BuildSkill {
  id: string;
  level_interval?: [number, number];
  support_skills?: Array<{ id: string; level_interval?: [number, number] }>;
}

export interface RawPoe2BuildInventorySlot {
  additional_text?: string;
  inventory_id?: string;
  item_id?: string;
  name?: string;
  base_type?: string;
  level_interval?: [number, number];
  slot_x?: number;
  slot_y?: number;
}

export interface RawPoe2BuildPassive {
  id: string;
  weapon_set?: number;
}

export interface RawPoe2BuildJson {
  author?: string;
  link?: string;
  ascendancy?: string;
  name?: string;
  inventory_slots?: RawPoe2BuildInventorySlot[];
  passives?: RawPoe2BuildPassive[];
  skills?: RawPoe2BuildSkill[];
}

export interface ParsedBuildSkillGroup {
  rawId: string;
  name: string;
  levelInterval: [number, number] | null;
  supports: Array<{ rawId: string; name: string; levelInterval: [number, number] | null }>;
}

export interface ParsedBuildGearSlot {
  slot: string;
  item: string;
  levelInterval: [number, number] | null;
}

export interface ParsedPoe2BuildStage {
  filename: string;
  rawName: string;
  stageLabel: string;
  minLevel: number | null;
  maxLevel: number | null;
  author: string | null;
  link: string | null;
  rawAscendancy: string | null;
  className: string | null;
  ascendancy: string | null;
  passiveCount: number;
  jewelSockets: number;
  passiveIds: string[];
  passiveThemes: string[];
  skills: ParsedBuildSkillGroup[];
  gear: ParsedBuildGearSlot[];
}

export interface ParsedPoe2BuildBundle {
  id: string;
  title: string;
  author: string | null;
  link: string | null;
  source: IndexedBuildSource;
  patch: string;
  className: string | null;
  ascendancy: string | null;
  mainSkill: string | null;
  tags: string[];
  stageCount: number;
  stages: ParsedPoe2BuildStage[];
  keyBases: string[];
  allSkills: string[];
  allSupports: string[];
  passiveThemes: string[];
}

/**
 * Authoritative Path of Exile 2 GGG internal Ascendancy IDs (used in official `.build` exports)
 * mapped to `{ className, ascendancy }`.
 */
export const POE2_ASCENDANCY_ID_MAP: Record<string, { className: string; ascendancy: string }> = {
  // Ranger
  Ranger1: { className: "Ranger", ascendancy: "Deadeye" },
  Ranger2: { className: "Ranger", ascendancy: "Pathfinder" },
  // Huntress
  Huntress1: { className: "Huntress", ascendancy: "Amazon" },
  Huntress2: { className: "Huntress", ascendancy: "Spirit Walker" },
  Huntress3: { className: "Huntress", ascendancy: "Ritualist" },
  // Warrior
  Warrior1: { className: "Warrior", ascendancy: "Titan" },
  Warrior2: { className: "Warrior", ascendancy: "Warbringer" },
  Warrior3: { className: "Warrior", ascendancy: "Smith of Kitava" },
  // Mercenary
  Mercenary1: { className: "Mercenary", ascendancy: "Tactician" },
  Mercenary2: { className: "Mercenary", ascendancy: "Witchhunter" },
  Mercenary3: { className: "Mercenary", ascendancy: "Gemling Legionnaire" },
  // Druid
  Druid1: { className: "Druid", ascendancy: "Oracle" },
  Druid2: { className: "Druid", ascendancy: "Shaman" },
  // Witch
  Witch1: { className: "Witch", ascendancy: "Infernalist" },
  Witch2: { className: "Witch", ascendancy: "Blood Mage" },
  Witch3: { className: "Witch", ascendancy: "Lich" },
  Witch4: { className: "Witch", ascendancy: "Abyssal Lich" },
  // Sorceress
  Sorceress1: { className: "Sorceress", ascendancy: "Stormweaver" },
  Sorceress2: { className: "Sorceress", ascendancy: "Chronomancer" },
  Sorceress3: { className: "Sorceress", ascendancy: "Disciple of Varashta" },
  // Monk
  Monk1: { className: "Monk", ascendancy: "Martial Artist" },
  Monk2: { className: "Monk", ascendancy: "Invoker" },
  Monk3: { className: "Monk", ascendancy: "Acolyte of Chayula" },
  // Shadow (1.0)
  Shadow1: { className: "Shadow", ascendancy: "Assassin" },
  Shadow2: { className: "Shadow", ascendancy: "Infiltrator" },
  Shadow3: { className: "Shadow", ascendancy: "Saboteur" },
  // Duelist / Knight (1.0)
  Duelist1: { className: "Duelist", ascendancy: "Master-at-Arms" },
  Duelist2: { className: "Duelist", ascendancy: "Gladiator" },
  Knight1: { className: "Knight", ascendancy: "Master-at-Arms" },
};

const ASCENDANCY_TO_CLASS = new Map<string, { className: string; ascendancy: string }>(
  Object.values(POE2_ASCENDANCY_ID_MAP).map((v) => [v.ascendancy.toLowerCase(), v]),
);

export function resolvePoe2AscendancyId(raw?: string | null, fallbackText = ""): { className: string | null; ascendancy: string | null } {
  const clean = raw?.trim() ?? "";
  if (clean) {
    const exact = POE2_ASCENDANCY_ID_MAP[clean];
    if (exact) return exact;
    const ci = Object.entries(POE2_ASCENDANCY_ID_MAP).find(([k]) => k.toLowerCase() === clean.toLowerCase());
    if (ci) return ci[1];
    const byName = ASCENDANCY_TO_CLASS.get(clean.toLowerCase());
    if (byName) return byName;
    // Strip trailing digit if unknown ascendancy number (e.g., "Shadow4" -> class Shadow)
    const clsMatch = clean.match(/^([A-Za-z]+)\d*$/);
    if (clsMatch?.[1]) {
      return { className: clsMatch[1], ascendancy: clean };
    }
  }
  if (fallbackText) {
    const lc = fallbackText.toLowerCase();
    for (const [name, info] of ASCENDANCY_TO_CLASS) {
      if (lc.includes(name)) return info;
    }
    if (/\bchayula\b/i.test(lc)) return { className: "Monk", ascendancy: "Acolyte of Chayula" };
  }
  return { className: null, ascendancy: clean || null };
}

/**
 * Converts GGG `.build` gem metadata paths into readable PoE2 gem names.
 * Examples:
 * - `Metadata/Items/Gem/SkillGemNullTrap` -> `"Null Trap"`
 * - `Metadata/Items/Gems/SupportGemMagnifiedEffectTwo` -> `"Magnified Effect II"`
 * - `Metadata/Items/Gem/SkillGemAscendancyIntoTheBreach` -> `"Into the Breach"`
 * - `Metadata/Items/Gem/SkillGemWhispersoftheDamned` -> `"Whispers of the Damned"`
 */
export function humanizeGemId(rawId: string): string {
  const tail = rawId.trim().split("/").pop() ?? rawId.trim();
  let stem = tail
    .replace(/^(?:SkillGemAscendancy|SkillGem|SupportGem|MetaGem|SpiritGem)/, "")
    .replace(/^Gem/, "");

  // Handle tiered support suffixes: Two -> II, Three -> III, II/III preserved
  let tierSuffix = "";
  if (/(?:Three|III)$/.test(stem) && stem.length > 5) {
    stem = stem.replace(/(?:Three|III)$/, "");
    tierSuffix = " III";
  } else if (/(?:Two|II)$/.test(stem) && stem.length > 4) {
    stem = stem.replace(/(?:Two|II)$/, "");
    tierSuffix = " II";
  } else if (/One$/.test(stem) && stem.length > 4) {
    stem = stem.replace(/One$/, "");
    tierSuffix = " I";
  }

  // Split CamelCase and glued lowercase prepositions ("WhispersoftheDamned")
  let spaced = stem
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-z])(ofthe|ofthese|inthe|onthe|tothe)\b/gi, "$1 $2")
    .replace(/\bofthe\b/gi, "of the")
    .replace(/\binthe\b/gi, "in the")
    .replace(/\btothe\b/gi, "to the")
    .replace(/([a-z])of([A-Z])/g, "$1 of $2")
    .replace(/([a-z])the([A-Z])/g, "$1 the $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!spaced) return rawId.trim();
  // Lowercase minor connectors except first word
  spaced = spaced
    .split(" ")
    .map((w, idx) => (idx > 0 && /^(of|the|to|in|and|for|on|with)$/i.test(w) ? w.toLowerCase() : w))
    .join(" ");
  return `${spaced}${tierSuffix}`;
}

/**
 * Pure zero-dependency ZIP archive reader using Node built-in `zlib.inflateRawSync`.
 * Supports Stored (method 0) and Deflate (method 8) with zip-bomb and traversal guards.
 */
export function extractZipEntries(buf: Buffer): Array<{ filename: string; content: Buffer }> {
  if (buf.length < 22) throw new Error("Invalid ZIP file: too small");

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from end (max comment 65535)
  const minOffset = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid ZIP file: End of Central Directory signature not found");
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP archive has ${totalEntries} entries (max ${MAX_ZIP_ENTRIES})`);
  }

  const entries: Array<{ filename: string; content: Buffer }> = [];
  let offset = cdOffset;
  let totalUncompressed = 0;

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error("Invalid ZIP Central Directory header");
    }
    const compressionMethod = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const uncompressedSize = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);

    const rawName = buf.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    offset += 46 + nameLen + extraLen + commentLen;

    // Skip directories and macOS resource forks
    if (rawName.endsWith("/") || rawName.startsWith("__MACOSX/")) continue;

    // Sanitize entry path against traversal
    const safeName = rawName.replace(/\\/g, "/").replace(/^\/+/, "");
    if (safeName.split("/").includes("..")) continue;

    if (uncompressedSize > MAX_ZIP_ENTRY_BYTES) {
      throw new Error(`ZIP entry "${safeName}" exceeds 2 MiB limit`);
    }

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local file header for "${safeName}"`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) {
      throw new Error(`Truncated ZIP entry data for "${safeName}"`);
    }

    const compressedSlice = buf.subarray(dataStart, dataEnd);
    let content: Buffer;
    if (compressionMethod === 0) {
      if (compressedSlice.length > MAX_ZIP_ENTRY_BYTES) {
        throw new Error(`ZIP entry "${safeName}" exceeds 2 MiB limit`);
      }
      content = Buffer.from(compressedSlice);
    } else if (compressionMethod === 8) {
      content = inflateRawSync(compressedSlice, { maxOutputLength: MAX_ZIP_ENTRY_BYTES });
    } else {
      throw new Error(`Unsupported ZIP compression method ${compressionMethod} for "${safeName}"`);
    }

    // Enforce total uncompressed cap against actual inflated byte length (headers can lie).
    if (content.length > MAX_ZIP_ENTRY_BYTES) {
      throw new Error(`ZIP entry "${safeName}" exceeds 2 MiB limit`);
    }
    totalUncompressed += content.length;
    if (totalUncompressed > MAX_ZIP_TOTAL_BYTES) {
      throw new Error("ZIP archive uncompressed size exceeds 16 MiB safety cap");
    }

    entries.push({ filename: safeName, content });
  }

  return entries;
}

function extractStageLabelAndLevels(name: string, filename: string): { stageLabel: string; minLevel: number | null; maxLevel: number | null } {
  const src = (name || filename).replace(/\.build$/i, "").trim();
  // Common Mobalytics/PoE2 pattern: "1-13 - [1.0] ...", "41 (Null Trap Pivot) - [1.0] ...", "60+ (3 Ascendancy/Flames Pivot) - [1.0]"
  // Fubgun-style "lvl  15-30 - [1.0] ..." prefixes the range with "lvl".
  const beforeDash = (src.split(/\s+-\s+/)[0]?.trim() || src).replace(/^(?:lvl|level|lv)\.?\s*(?=\d)/i, "");
  const rangeM = beforeDash.match(/^(\d{1,3})\s*-\s*(\d{1,3})\b/);
  if (rangeM) {
    return { stageLabel: beforeDash, minLevel: Number(rangeM[1]), maxLevel: Number(rangeM[2]) };
  }
  const plusM = beforeDash.match(/^(\d{1,3})\+/);
  if (plusM) {
    return { stageLabel: beforeDash, minLevel: Number(plusM[1]), maxLevel: 100 };
  }
  const singleM = beforeDash.match(/^(\d{1,3})\b/);
  if (singleM) {
    return { stageLabel: beforeDash, minLevel: Number(singleM[1]), maxLevel: null };
  }
  if (/endgame|uber|pinnacle|t15|t16/i.test(src)) {
    return { stageLabel: beforeDash, minLevel: 80, maxLevel: 100 };
  }
  if (/leveling|campaign|act\s*1/i.test(src)) {
    return { stageLabel: beforeDash, minLevel: 1, maxLevel: 65 };
  }
  return { stageLabel: beforeDash.slice(0, 60) || "Main", minLevel: null, maxLevel: null };
}

function summarizePassiveThemes(passiveIds: string[]): string[] {
  const counts = new Map<string, number>();
  const buckets: Array<[string, RegExp]> = [
    ["Traps & Mines", /trap|mine/i],
    ["Attack Speed / Damage", /attack_speed|attack_damage|attack\d/i],
    ["Spell / Cast Speed", /spell|cast_speed/i],
    ["Chaos / Poison", /chaos|poison|wither/i],
    ["Critical Strike", /crit/i],
    ["Energy Shield", /energy_shield|\bes\b/i],
    ["Evasion / Deflection", /evasion|deflect/i],
    ["Armour / Block", /armour|armor|block/i],
    ["Minions / Spirit", /minion|spirit/i],
    ["Elemental / Penetration", /elemental|lightning|cold|fire/i],
    ["Projectile / Bow", /projectile|bow|crossbow/i],
    ["Dagger / Claw / Melee", /dagger|claw|melee|quarterstaff|mace/i],
  ];
  for (const id of passiveIds) {
    for (const [label, re] of buckets) {
      if (re.test(id)) {
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
    }
  }
  return [...counts.entries()]
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([label, c]) => `${label} (${c} nodes)`);
}

function detectSource(link: string | null): IndexedBuildSource {
  if (!link) return "community";
  const lc = link.toLowerCase();
  if (lc.includes("mobalytics.gg")) return "mobalytics";
  if (lc.includes("maxroll.gg")) return "maxroll";
  if (lc.includes("poe.ninja")) return "poe_ninja";
  if (lc.includes("youtube.com") || lc.includes("youtu.be") || lc.includes("pobb.in")) return "youtube_pob";
  return "community";
}

function inferBundleTitle(stages: ParsedPoe2BuildStage[], bundleName?: string): string {
  if (bundleName?.trim()) {
    return bundleName
      .trim()
      .replace(/\.(?:zip|build)$/i, "")
      .replace(/^\[?\d+(?:\.\d+)*\]?\s*/, "")
      .trim();
  }
  const link = stages.find((s) => s.link)?.link;
  if (link) {
    try {
      const segs = new URL(link).pathname.split("/").filter(Boolean);
      const slug = segs[segs.length - 1];
      if (slug) {
        return decodeURIComponent(slug)
          .replace(/[-_]+/g, " ")
          .replace(/\b\w/g, (c) => c.toUpperCase())
          .trim();
      }
    } catch {
      // fall through
    }
  }
  const rawName = stages[0]?.rawName || stages[0]?.filename || "PoE2 Build";
  return rawName.replace(/\.build$/i, "").trim();
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/**
 * Parses a single PoE2 1.0 `.build` JSON file.
 */
export function parsePoe2BuildFile(raw: string | Buffer | RawPoe2BuildJson, filename = "build.build"): ParsedPoe2BuildStage {
  const obj: RawPoe2BuildJson =
    typeof raw === "string" || Buffer.isBuffer(raw)
      ? (JSON.parse(raw.toString("utf8")) as RawPoe2BuildJson)
      : raw;

  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new Error(`Invalid .build JSON in "${filename}"`);
  }

  const rawName = typeof obj.name === "string" ? obj.name.trim() : basename(filename, extname(filename));
  const link = typeof obj.link === "string" && /^https?:\/\//i.test(obj.link.trim()) ? obj.link.trim() : null;
  const author = typeof obj.author === "string" && obj.author.trim() ? obj.author.trim() : null;
  const rawAsc = typeof obj.ascendancy === "string" && obj.ascendancy.trim() ? obj.ascendancy.trim() : null;
  const { className, ascendancy } = resolvePoe2AscendancyId(rawAsc, `${rawName} ${filename} ${link ?? ""}`);

  const { stageLabel, minLevel, maxLevel } = extractStageLabelAndLevels(rawName, filename);

  const skills: ParsedBuildSkillGroup[] = Array.isArray(obj.skills)
    ? obj.skills
        .filter((s): s is RawPoe2BuildSkill => Boolean(s && typeof s.id === "string"))
        .map((s) => ({
          rawId: s.id,
          name: humanizeGemId(s.id),
          levelInterval: Array.isArray(s.level_interval) && s.level_interval.length === 2 ? [Number(s.level_interval[0]), Number(s.level_interval[1])] : null,
          supports: Array.isArray(s.support_skills)
            ? s.support_skills
                .filter((sup) => Boolean(sup && typeof sup.id === "string"))
                .map((sup) => ({
                  rawId: sup.id,
                  name: humanizeGemId(sup.id),
                  levelInterval:
                    Array.isArray(sup.level_interval) && sup.level_interval.length === 2
                      ? [Number(sup.level_interval[0]), Number(sup.level_interval[1])]
                      : null,
                }))
            : [],
        }))
    : [];

  const gear: ParsedBuildGearSlot[] = Array.isArray(obj.inventory_slots)
    ? obj.inventory_slots
        .filter((g): g is RawPoe2BuildInventorySlot => Boolean(g && typeof g === "object"))
        .map((g) => ({
          slot: String(g.inventory_id || "Slot"),
          item: String(g.additional_text || g.name || g.base_type || g.item_id || "").trim(),
          levelInterval:
            Array.isArray(g.level_interval) && g.level_interval.length === 2
              ? ([Number(g.level_interval[0]), Number(g.level_interval[1])] as [number, number])
              : null,
        }))
        .filter((g) => g.item.length > 0)
    : [];

  const passiveIds = Array.isArray(obj.passives)
    ? obj.passives.filter((p): p is RawPoe2BuildPassive => Boolean(p && typeof p.id === "string")).map((p) => p.id)
    : [];
  const jewelSockets = passiveIds.filter((id) => /jewel_slot/i.test(id)).length;

  return {
    filename: basename(filename),
    rawName,
    stageLabel,
    minLevel,
    maxLevel,
    author,
    link,
    rawAscendancy: rawAsc,
    className,
    ascendancy,
    passiveCount: passiveIds.length,
    jewelSockets,
    passiveIds,
    passiveThemes: summarizePassiveThemes(passiveIds),
    skills,
    gear,
  };
}

/**
 * Combines 1 or more `.build` stage files (e.g. from a Mobalytics `.zip` download)
 * into a unified multi-stage `ParsedPoe2BuildBundle`.
 */
export function parsePoe2BuildBundle(
  files: Array<{ filename: string; content: string | Buffer }>,
  bundleName?: string,
): ParsedPoe2BuildBundle {
  const buildFiles = files.filter((f) => /\.build$/i.test(f.filename) || files.length === 1);
  if (buildFiles.length === 0) {
    throw new Error("No .build files found in bundle");
  }

  const stages = buildFiles
    .map((f) => parsePoe2BuildFile(f.content, f.filename))
    .sort((a, b) => (a.minLevel ?? 999) - (b.minLevel ?? 999) || a.filename.localeCompare(b.filename));

  const title = inferBundleTitle(stages, bundleName);
  const author = stages.find((s) => s.author)?.author ?? null;
  const link = stages.find((s) => s.link)?.link ?? null;
  const source = detectSource(link);
  const className = stages.find((s) => s.className)?.className ?? null;
  const ascendancy = stages.find((s) => s.ascendancy)?.ascendancy ?? null;

  const combinedText = `${bundleName ?? ""} ${title} ${stages.map((s) => s.rawName).join(" ")} ${link ?? ""}`;
  const patchMatch = combinedText.match(/\b(1\.\d+(?:\.\d+)?|0\.\d+(?:\.\d+)?)\b/);
  const patch = patchMatch?.[1] === "1.0" ? "1.0.0" : patchMatch?.[1] ?? "1.0.0";

  // Pick main skill: highest-linked non-herald/non-curse/non-presence skill from the latest stage
  const endgameStage = stages[stages.length - 1]!;
  const sortedEndgameSkills = [...endgameStage.skills].sort((a, b) => {
    const aUtility = /^(Herald|Despair|Withering|Shroud|Into the|Freezing Mark|Whispers)/i.test(a.name) ? 1 : 0;
    const bUtility = /^(Herald|Despair|Withering|Shroud|Into the|Freezing Mark|Whispers)/i.test(b.name) ? 1 : 0;
    if (aUtility !== bUtility) return aUtility - bUtility;
    return b.supports.length - a.supports.length;
  });
  const mainSkill = sortedEndgameSkills[0]?.name ?? null;

  const keyBasesSet = new Set<string>();
  const allSkillsSet = new Set<string>();
  const allSupportsSet = new Set<string>();
  for (const s of stages) {
    for (const g of s.gear) {
      if (g.item) keyBasesSet.add(g.item);
      if (/shank|dagger/i.test(g.item)) keyBasesSet.add("Daggers");
      if (/bow/i.test(g.item)) keyBasesSet.add("Bows");
      if (/wand/i.test(g.item)) keyBasesSet.add("Wands");
      if (/staff|quarterstaff/i.test(g.item)) keyBasesSet.add("Quarterstaves");
      if (/sceptre/i.test(g.item)) keyBasesSet.add("Sceptres");
      if (/crossbow/i.test(g.item)) keyBasesSet.add("Crossbows");
    }
    for (const sk of s.skills) {
      allSkillsSet.add(sk.name);
      for (const sup of sk.supports) allSupportsSet.add(sup.name);
    }
  }

  const tags = new Set<string>();
  const lc = combinedText.toLowerCase();
  if (/league[- ]?start|starter/.test(lc)) tags.add("league-starter");
  if (/leveling|1-\d+/.test(lc) || stages.some((s) => (s.minLevel ?? 99) <= 15)) tags.add("leveling");
  if (/endgame|60\+|80\+|pinnacle/.test(lc)) tags.add("endgame");
  if (/boss|uber/.test(lc)) tags.add("boss-killer");
  if (/ssf/.test(lc)) tags.add("ssf");
  if (/trap/.test(lc)) tags.add("traps");
  if (/chaos/.test(lc)) tags.add("chaos");
  if (stages.length > 1) tags.add("multi-stage-build-file");

  return {
    id: slugify(`${source}-${title}`),
    title,
    author,
    link,
    source,
    patch,
    className,
    ascendancy,
    mainSkill,
    tags: [...tags],
    stageCount: stages.length,
    stages,
    keyBases: [...keyBasesSet].slice(0, 16),
    allSkills: [...allSkillsSet],
    allSupports: [...allSupportsSet],
    passiveThemes: endgameStage.passiveThemes,
  };
}

/**
 * Parses a `.zip` Buffer containing one or more PoE2 `.build` files.
 */
export function parsePoe2BuildZipBuffer(zipBuf: Buffer, bundleName?: string): ParsedPoe2BuildBundle {
  const entries = extractZipEntries(zipBuf);
  const buildEntries = entries.filter((e) => /\.build$/i.test(e.filename));
  if (buildEntries.length === 0) {
    throw new Error("ZIP archive does not contain any .build files");
  }
  return parsePoe2BuildBundle(buildEntries, bundleName);
}

/**
 * Loads and parses a `.zip` archive, a single `.build` file, or a directory of `.build` files from disk.
 */
export function importPoe2BuildFromPath(fileOrDirPath: string): ParsedPoe2BuildBundle {
  const abs = resolve(fileOrDirPath);
  if (!existsSync(abs)) {
    throw new Error(`Path not found: ${abs}`);
  }
  const stat = statSync(abs);
  if (stat.isDirectory()) {
    const names = readdirSync(abs)
      .filter((f) => /\.build$/i.test(f))
      .sort();
    if (names.length === 0) throw new Error(`No .build files found in directory: ${abs}`);
    if (names.length > MAX_ZIP_ENTRIES) {
      throw new Error(`Directory contains ${names.length} .build files (max ${MAX_ZIP_ENTRIES})`);
    }
    let totalBytes = 0;
    const files: Array<{ filename: string; content: Buffer }> = [];
    for (const f of names) {
      const fp = join(abs, f);
      const fStat = statSync(fp);
      if (!fStat.isFile()) continue;
      if (fStat.size > MAX_ZIP_ENTRY_BYTES) {
        throw new Error(`Build file "${f}" exceeds 2 MiB safety limit (${fStat.size} bytes)`);
      }
      totalBytes += fStat.size;
      if (totalBytes > MAX_ZIP_TOTAL_BYTES) {
        throw new Error(`Directory .build files exceed 16 MiB total safety limit`);
      }
      files.push({ filename: f, content: readFileSync(fp) });
    }
    if (files.length === 0) throw new Error(`No .build files found in directory: ${abs}`);
    return parsePoe2BuildBundle(files, basename(abs));
  }
  const isZipPath = /\.zip$/i.test(abs);
  const maxFileBytes = isZipPath ? MAX_ZIP_TOTAL_BYTES : MAX_ZIP_ENTRY_BYTES;
  if (stat.size > maxFileBytes) {
    throw new Error(`Build file "${basename(abs)}" exceeds ${Math.round(maxFileBytes / (1024 * 1024))} MiB safety limit (${stat.size} bytes)`);
  }
  const buf = readFileSync(abs);
  if (isZipPath || (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50)) {
    return parsePoe2BuildZipBuffer(buf, basename(abs, ".zip"));
  }
  return parsePoe2BuildBundle([{ filename: basename(abs), content: buf }], basename(abs, ".build"));
}

/**
 * Converts a parsed `.build` / `.zip` bundle into an `IndexedBuildEntry` ready for `builds-1.0.json`
 * or `~/.exile-mcp/builds-custom.json` (factual metadata + stage progression + creator link).
 */
export function buildBundleToIndexedBuild(bundle: ParsedPoe2BuildBundle): IndexedBuildEntry {
  const stages: IndexedBuildStage[] = bundle.stages.map((s) => ({
    label: s.stageLabel,
    minLevel: s.minLevel,
    maxLevel: s.maxLevel,
    passiveCount: s.passiveCount,
    skills: s.skills.map((sk) => ({
      name: sk.name,
      supports: sk.supports.map((sup) => sup.name),
    })),
    gear: s.gear.map((g) => ({ slot: g.slot, item: g.item })),
  }));

  const desiredMods: string[] = [];
  for (const theme of bundle.passiveThemes) {
    if (/Traps/i.test(theme)) desiredMods.push("+Level of Trap Skills", "Trap Cooldown Recovery", "Trap Limit");
    if (/Attack Speed/i.test(theme)) desiredMods.push("Attack Speed", "Physical Damage");
    if (/Chaos/i.test(theme)) desiredMods.push("Chaos Damage", "Chaos Resistance");
    if (/Critical/i.test(theme)) desiredMods.push("Critical Hit Chance", "Critical Damage");
    if (/Energy Shield/i.test(theme)) desiredMods.push("Energy Shield");
    if (/Evasion/i.test(theme)) desiredMods.push("Evasion");
    if (/Spell/i.test(theme)) desiredMods.push("Spell Damage", "Cast Speed");
    if (/Minions/i.test(theme)) desiredMods.push("Spirit", "+ to Level of all Minion Skills");
  }
  if (bundle.allSkills.some((s) => /Trap/i.test(s))) {
    desiredMods.push("Trap Damage", "Attack Speed", "Movement Speed");
  }

  const stageSummary = bundle.stages.map((s) => s.stageLabel).join(" -> ");
  const why = `${bundle.stageCount}-stage official PoE2 .build progression (${stageSummary})${bundle.mainSkill ? ` featuring ${bundle.mainSkill}` : ""}${bundle.author ? ` by ${bundle.author}` : ""}.`.slice(0, 240);

  return {
    id: bundle.id,
    title: bundle.title,
    creator: bundle.author,
    source: bundle.source,
    url: bundle.link,
    pobUrl: null,
    videoUrl: null,
    patch: bundle.patch,
    provenance: /^1\./.test(bundle.patch) ? "confirmed_1_0" : "provisional_pre_launch",
    className: bundle.className,
    ascendancy: bundle.ascendancy,
    mainSkill: bundle.mainSkill,
    tier: null,
    rank: null,
    tags: bundle.tags,
    keyBases: bundle.keyBases,
    keyUniques: [],
    desiredMods: [...new Set(desiredMods)].slice(0, 16),
    why,
    stages,
    updatedAt: new Date().toISOString(),
  };
}
