import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getUserDataDir } from "./pools.js";

export interface QuestRewardEntry {
  act: number;
  description: string;
  area: string;
  info: string;
  areaLevel: number;
  useConfig: boolean;
  configKey?: string;
  stat?: string;
  options?: string[];
  questPoints?: number;
}

export interface QuestsPack10 {
  version: "1_0";
  source: string;
  questCount: number;
  totals: {
    spirit: number;
    weaponSetPoints: number;
    eleResFixed: { fire: number; cold: number; lightning: number };
    eleResFixedSum: number;
    flatLife: number;
  };
  quests: QuestRewardEntry[];
}

export interface RuneSlotEntry10 {
  type: string;
  localMod: boolean;
  limit?: number;
  limitId?: string;
  isSocketBound?: boolean;
  levelReq?: number;
  stats: string[];
  tradeHashes?: Record<string, string[]>;
}

export interface RunesPack10 {
  version: "1_0";
  source: string;
  runeCount: number;
  runes: Record<string, Record<string, RuneSlotEntry10>>;
}

export interface SkillLevelScaling10 {
  baseMultiplier?: number;
  attackSpeedMultiplier?: number;
  critChance?: number;
}

export interface SkillScalingEntry10 {
  skillId: string;
  name: string;
  isAttack?: boolean;
  isSpell?: boolean;
  castTime?: number;
  weaponTypes?: string[];
  damageTypes?: string[];
  physConversion?: {
    fire?: number;
    cold?: number;
    lightning?: number;
    chaos?: number;
  };
  levels: Record<string, SkillLevelScaling10>;
}

export interface SkillScalingPack10 {
  version: "1_0";
  source: string;
  skillCount: number;
  skills: Record<string, SkillScalingEntry10>;
}

export interface BaseItemEntry10 {
  metaId: string;
  name: string;
  type: string;
  subType?: string;
  socketLimit?: number;
  implicit?: string;
  weapon?: {
    PhysicalMin?: number;
    PhysicalMax?: number;
    CritChanceBase?: number;
    AttackRateBase?: number;
    Range?: number;
    ChaosMin?: number;
    ChaosMax?: number;
    FireMin?: number;
    FireMax?: number;
    ColdMin?: number;
    ColdMax?: number;
    LightningMin?: number;
    LightningMax?: number;
  };
  armour?: {
    Armour?: number;
    Evasion?: number;
    EnergyShield?: number;
    Ward?: number;
    BlockChance?: number;
    MovementPenalty?: number;
  };
  req?: { level?: number; str?: number; dex?: number; int?: number };
  tags: string[];
}

export interface BasesPack10 {
  version: "1_0";
  source: string;
  baseCount: number;
  bases: Record<string, BaseItemEntry10>;
}

export interface EmotionEntry10 {
  id: string;
  name: string;
  shortName: string;
  tierLevel: number;
  radiusJewel: boolean;
  mods: Record<string, Record<string, string>>;
}

export interface NotableRecipeEntry10 {
  nodeId: number;
  name: string;
  stats: string[];
  recipe: string[];
  recipeShort: string[];
  recipe_provenance: "confirmed_1_0" | "inherited_from_0_5_verify_in_game";
}

export interface EmotionsPack10 {
  version: "1_0";
  source: string;
  emotionCount: number;
  notableRecipeCount: number;
  emotions: EmotionEntry10[];
  notables: NotableRecipeEntry10[];
}

const jsonCache = new Map<string, unknown>();
const defaultPathCache = new Map<string, string>();

function resolveBundledDataFile(filename: string, explicitPath?: string): string {
  const explicit = explicitPath?.trim();
  if (!explicit) {
    const cachedPath = defaultPathCache.get(filename);
    if (cachedPath) return cachedPath;
  }
  const userPack = join(getUserDataDir(), filename);
  const candidates = [
    explicit,
    existsSync(userPack) ? userPack : undefined,
    fileURLToPath(new URL(`../../data/${filename}`, import.meta.url)),
    resolve(process.cwd(), "data", filename),
    resolve(process.cwd(), "packages/exile-mcp/data", filename),
  ].filter((p): p is string => Boolean(p));

  for (const p of candidates) {
    if (existsSync(p)) {
      if (!explicit) defaultPathCache.set(filename, p);
      return p;
    }
  }
  throw new Error(`Bundled PoE2 data pack "${filename}" not found. Checked: ${candidates.join(", ")}.`);
}

function loadJsonPack<T>(filename: string, explicitPath?: string): T {
  const path = resolveBundledDataFile(filename, explicitPath);
  const cached = jsonCache.get(path);
  if (cached !== undefined) return cached as T;
  const parsed = JSON.parse(readFileSync(path, "utf8")) as T;
  jsonCache.set(path, parsed);
  return parsed;
}

export function loadQuestsPack10(dataPath?: string): QuestsPack10 {
  return loadJsonPack<QuestsPack10>("quests-1.0.json", dataPath);
}

export function loadRunesPack10(dataPath?: string): RunesPack10 {
  return loadJsonPack<RunesPack10>("runes-1.0.json", dataPath);
}

export function loadSkillScalingPack10(dataPath?: string): SkillScalingPack10 {
  return loadJsonPack<SkillScalingPack10>("skill-scaling-1.0.json", dataPath);
}

export function loadBasesPack10(dataPath?: string): BasesPack10 {
  return loadJsonPack<BasesPack10>("bases-1.0.json", dataPath);
}

export function loadEmotionsPack10(dataPath?: string): EmotionsPack10 {
  return loadJsonPack<EmotionsPack10>("emotions-1.0.json", dataPath);
}

export function clearGamedataCache(): void {
  jsonCache.clear();
  defaultPathCache.clear();
}
