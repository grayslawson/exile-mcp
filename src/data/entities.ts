import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { getUserDataDir } from "./pools.js";

/** Compact generated entity tables (`data/entities-1.0.json.gz`, built by `npm run extract:entities`). */
export interface EntitiesPack10 {
  version: "1_0";
  source: {
    repoe: { url: string; commit: string; files: string[] };
    pob: { name: string; version: string; files: string[] };
    generated: string;
  };
  /** n=name, b=base type, c=item class, l=required level, lg=league, i=implicit count (leading entries of m), m=mod lines. */
  uniques: Array<{ n: string; b?: string; c?: string; l?: number; lg?: string; i: number; m: string[] }>;
  /** n=name, c=item class, l=drop level, r=[str,dex,int] req, d=[armour,evasion,es], w=[physMin,physMax,attackTimeMs,crit], m=implicit text. */
  bases: Array<{ n: string; c: string; l: number; r?: number[]; d?: number[]; w?: number[]; m?: string[] }>;
  /** n=name, t=active|support|spirit, g=tags, r=[str,dex,int] attribute weights. */
  gems: Array<{ n: string; t: string; g: string[]; r: number[] }>;
  /** Areas that list boss monsters: lv=area level, pin=pinnacle boss area, bm=boss metadata ids, b=boss labels. */
  areas: Array<{ id: string; n: string; lv: number; act?: number; pin?: 1; bm: string[]; b: string[] }>;
  /** Key items / fragments: x=in-game text, ar=id of the area the text names. */
  keyItems: Array<{ n: string; c: string; x?: string; ar?: string }>;
  /** PoB2 spectre data: lf=life multiplier, r=[fire,cold,lightning,chaos] resist, c=category, a=spawn areas. */
  monsters: Array<{ id: string; n: string; lf?: number; r: number[]; c?: string; a?: string[] }>;
  /** Default base stats per monster level (before boss/rarity multipliers). */
  levelStats: Record<string, { life: number; armour: number; evasion: number; accuracy: number; damage: number }>;
}

const cache = new Map<string, EntitiesPack10>();
let resolvedDefaultPath: string | null = null;

export function clearEntitiesCache(): void {
  cache.clear();
  resolvedDefaultPath = null;
}

/** Loads `entities-1.0.json.gz` (override with `dataPath` or EXILE_MCP_ENTITIES_PATH). */
export function loadEntitiesPack10(dataPath?: string): EntitiesPack10 {
  const explicit = dataPath?.trim();
  const envPath = process.env.EXILE_MCP_ENTITIES_PATH?.trim();
  let path: string | undefined;
  if (!explicit && !envPath && resolvedDefaultPath) {
    path = resolvedDefaultPath;
  } else {
    const user = join(getUserDataDir(), "entities-1.0.json.gz");
    const candidates = [
      explicit,
      envPath,
      existsSync(user) ? user : undefined,
      fileURLToPath(new URL("../../data/entities-1.0.json.gz", import.meta.url)),
      resolve(process.cwd(), "data/entities-1.0.json.gz"),
    ].filter((p): p is string => Boolean(p));
    path = candidates.find((p) => existsSync(p));
    if (!path) throw new Error(`Bundled entity pack not found. Checked: ${candidates.join(", ")}.`);
    if (!explicit && !envPath) resolvedDefaultPath = path;
  }
  let pack = cache.get(path);
  if (!pack) {
    pack = JSON.parse(gunzipSync(readFileSync(path)).toString("utf8")) as EntitiesPack10;
    cache.set(path, pack);
  }
  return pack;
}
