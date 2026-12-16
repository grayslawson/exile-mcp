/** One entry point for every way a build reaches exile-mcp: PoB code/XML, pobb.in / pob.codes / poe.ninja-pob / maxroll links, a file, or poe.ninja character JSON. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fetchPobImportCode } from "../meta/fetchers.js";
import { decodePobCodeToXml } from "../pob/parser.js";
import { characterFromXml, type Character, type CharacterSource } from "./model.js";
import { isNinjaCharacterJson, ninjaJsonToXml } from "./ninja.js";

const CACHE_TTL_MS = 6 * 3600_000;
const MAX_LOCAL_BUILD_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB
const MAX_CHARACTER_CACHE_ENTRIES = 200;
const STALE_TMP_MS = 10 * 60_000;

export interface ImportedBuild {
  xml: string; source: CharacterSource;
  /** True when the XML was synthesised from poe.ninja JSON. */
  generated: boolean;
  /** True when the XML has PoB class IDs and can be sent to the calc engine. */
  calculable?: boolean;
  cached: boolean;
}
export interface ImportOptions { fetchImpl?: typeof fetch; cacheDir?: string }

export class NinjaCharacterUrlError extends Error {
  constructor(url: string) {
    super(
      `poe.ninja character/profile pages (${url}) load their data from a Cloudflare-protected, internal endpoint that exile-mcp does not call or bypass. ` +
      `Pass either the PoB export code (poe.ninja character page -> "Export to PoB"), or the raw character JSON fetched in your own browser (GET /poe2/api/... profile "model" response) as the input.`,
    );
    this.name = "NinjaCharacterUrlError";
  }
}

export const characterCacheDir = (cacheDir?: string) => join(cacheDir ?? process.env.EXILE_MCP_CACHE_DIR ?? join(homedir(), ".exile-mcp", "cache"), "characters");

const NINJA_CHARACTER_URL = /^https?:\/\/(?:www\.)?poe\.ninja\/(?:poe2\/)?(?:builds\/[^?#]*\/character\/|profile\/|characters?\/)/i;

function safeUnlink(filePath: string): void {
  try {
    unlinkSync(filePath);
  } catch {
    // best-effort cleanup
  }
}

function readCache(file: string): { xml: string; source: CharacterSource; generated?: boolean; calculable?: boolean } | null {
  try {
    const st = statSync(file);
    if (st.size > MAX_LOCAL_BUILD_FILE_BYTES) {
      safeUnlink(file);
      return null;
    }
    if (Date.now() - st.mtimeMs > CACHE_TTL_MS) {
      safeUnlink(file);
      return null;
    }
    return JSON.parse(readFileSync(file, "utf8"));
  } catch { return null; }
}

function pruneCharacterCache(dir: string, nowMs = Date.now()): void {
  try {
    const entries = readdirSync(dir);
    const jsonFiles: Array<{ path: string; mtimeMs: number }> = [];
    for (const name of entries) {
      const full = join(dir, name);
      if (name.includes(".tmp.")) {
        try {
          if (nowMs - statSync(full).mtimeMs > STALE_TMP_MS) safeUnlink(full);
        } catch { /* ignore */ }
        continue;
      }
      if (!name.endsWith(".json")) continue;
      try {
        const st = statSync(full);
        if (nowMs - st.mtimeMs > CACHE_TTL_MS || st.size > MAX_LOCAL_BUILD_FILE_BYTES) {
          safeUnlink(full);
        } else {
          jsonFiles.push({ path: full, mtimeMs: st.mtimeMs });
        }
      } catch {
        safeUnlink(full);
      }
    }
    if (jsonFiles.length > MAX_CHARACTER_CACHE_ENTRIES) {
      jsonFiles.sort((a, b) => a.mtimeMs - b.mtimeMs);
      const excess = jsonFiles.length - MAX_CHARACTER_CACHE_ENTRIES;
      for (let i = 0; i < excess; i++) {
        safeUnlink(jsonFiles[i]!.path);
      }
    }
  } catch {
    // best-effort cache pruning
  }
}

function kindOfUrl(u: string): CharacterSource["kind"] {
  if (/pob\.codes/i.test(u)) return "pob.codes";
  if (/poe\.ninja/i.test(u)) return "poe.ninja-pob";
  if (/maxroll/i.test(u)) return "maxroll";
  return "pobb.in";
}

function fromText(text: string, source: CharacterSource): ImportedBuild {
  const t = text.trim();
  if (t.startsWith("{") || t.startsWith("[")) {
    let json: unknown;
    try { json = JSON.parse(t); } catch { throw new Error("Input looks like JSON but does not parse."); }
    if (!isNinjaCharacterJson(json)) throw new Error("JSON input is not a poe.ninja/GGG character (expected name plus equipment/items/passives).");
    const xml = ninjaJsonToXml(json);
    return { xml, source: { kind: "poe.ninja-json" }, generated: true, calculable: /<Spec\b[^>]*\bclassId="\d+"/i.test(xml), cached: false };
  }
  let xml: string;
  try { xml = decodePobCodeToXml(t); } catch { throw new Error("Input is not a PoB2 export code, XML, share link, file path, or poe.ninja character JSON."); }
  if (!/<PathOfBuilding2?\b/i.test(xml)) throw new Error("Decoded input is not a Path of Building build.");
  return { xml, source, generated: false, calculable: true, cached: false };
}

export async function importBuild(raw: string, opts: ImportOptions = {}): Promise<ImportedBuild> {
  let s = raw.trim();
  if (!s) throw new Error("Empty build input.");
  if (/^https?:\/\//i.test(s)) {
    if (NINJA_CHARACTER_URL.test(s)) throw new NinjaCharacterUrlError(s);
    return fromUrl(s, opts);
  }
  if (s.length <= 512 && !s.includes("\n")) {
    const path = s.startsWith("@") ? s.slice(1).trim() : s;
    if (existsSync(path)) {
      const st = statSync(path);
      if (st.isFile()) {
        if (st.size > MAX_LOCAL_BUILD_FILE_BYTES) {
          throw new Error(`Build file exceeds ${MAX_LOCAL_BUILD_FILE_BYTES} byte safety limit (${st.size} bytes).`);
        }
        return fromText(readFileSync(path, "utf8"), { kind: "file", ref: path });
      }
    }
    if (/^[A-Za-z0-9_-]{6,24}$/.test(s)) return fromUrl(`https://pobb.in/${s}`, opts); // a bare pobb.in id
  }
  return fromText(s, { kind: s.startsWith("<") ? "pob-xml" : "pob-code" });
}

async function fromUrl(url: string, opts: ImportOptions): Promise<ImportedBuild> {
  const dir = characterCacheDir(opts.cacheDir);
  const file = join(dir, `${createHash("sha1").update(url).digest("hex")}.json`);
  const hit = readCache(file);
  if (hit) {
    const generated = Boolean(hit.generated);
    const calculable =
      typeof hit.calculable === "boolean"
        ? hit.calculable
        : !generated || /<Spec\b[^>]*\bclassId="\d+"/i.test(hit.xml);
    return { xml: hit.xml, source: hit.source, generated, calculable, cached: true };
  }
  const res = await fetchPobImportCode(url, { fetchImpl: opts.fetchImpl });
  const out = fromText(res.code, { kind: kindOfUrl(url), ref: res.url });
  const tmpFile = `${file}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(tmpFile, JSON.stringify({ xml: out.xml, source: out.source, generated: out.generated, calculable: out.calculable }), "utf8");
    renameSync(tmpFile, file);
    pruneCharacterCache(dir);
  } catch {
    safeUnlink(tmpFile);
    /* the cache is best-effort */
  }
  return out;
}

/** Import to a canonical Character. */
export async function importCharacter(raw: string, opts: ImportOptions = {}): Promise<{ character: Character; build: ImportedBuild }> {
  const build = await importBuild(raw, opts);
  return { character: characterFromXml(build.xml, build.source), build };
}
