/** One entry point for every way a build reaches exile-mcp: PoB code/XML, pobb.in / pob.codes / poe.ninja-pob / maxroll links, a file, or poe.ninja character JSON. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fetchPobImportCode } from "../meta/fetchers.js";
import { decodePobCodeToXml } from "../pob/parser.js";
import { characterFromXml, type Character, type CharacterSource } from "./model.js";
import { extractNinjaPobExportCode, isNinjaCharacterJson, ninjaJsonToXml } from "./ninja.js";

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
      `poe.ninja character/profile pages (${url}) are Cloudflare-protected and cannot be fetched directly (exile-mcp does not bypass Cloudflare). ` +
      `Export instead: open the character in your browser -> click "Export to PoB" (copy the PoB code), ` +
      `or pass the pob-export JSON ({"pob":"..."}) / raw character JSON from your browser.`,
    );
    this.name = "NinjaCharacterUrlError";
  }
}

export class CloudflareBlockedError extends Error {
  constructor(url: string, detail?: string) {
    super(
      `Blocked by Cloudflare/HTTP 403 fetching ${url}${detail ? ` (${detail})` : ""}. ` +
      `exile-mcp does not bypass Cloudflare. Export instead: open the page in your browser -> ` +
      `click "Export to PoB" / "Copy PoB code" (or copy the pob-export JSON {"pob":"..."} response), ` +
      `and pass the copied code, XML, or JSON directly.`,
    );
    this.name = "CloudflareBlockedError";
  }
}

export const characterCacheDir = (cacheDir?: string) => join(cacheDir ?? process.env.EXILE_MCP_CACHE_DIR ?? join(homedir(), ".exile-mcp", "cache"), "characters");

const NINJA_CHARACTER_URL = /^https?:\/\/(?:www\.)?poe2?\.ninja\/(?:poe2\/)?(?:builds\/[^?#]*\/character\/|profile\/|characters?\/)/i;
const NINJA_POB_URL = /^https?:\/\/(?:www\.)?poe2?\.ninja\/(?:poe2\/)?pob\/([A-Za-z0-9_-]+)/i;
const NINJA_ANY_URL = /^https?:\/\/(?:www\.)?poe2?\.ninja\b/i;
const MAXROLL_POB_URL = /^https?:\/\/(?:www\.)?maxroll\.gg\/poe2\/pob\/([A-Za-z0-9_-]+)/i;
const MAXROLL_ANY_URL = /^https?:\/\/(?:www\.)?maxroll\.gg\b/i;
const MOBALYTICS_ANY_URL = /^https?:\/\/(?:www\.)?mobalytics\.gg\b/i;
const SHARE_URL_IN_TEXT = /https?:\/\/(?:www\.)?(?:pobb\.in|pob\.codes|maxroll\.gg|mobalytics\.gg|poe2?\.ninja)[^\s<>()"'\]`]+/i;
const MARKDOWN_LINK_URL = /\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/i;

const SUPPORTED_INPUT_HINT =
  'Pass a PoB2 export code (base64 starting with "eN..."), raw <PathOfBuilding2> XML, ' +
  'poe.ninja pob-export JSON ({"pob":"..."} or {"code":"..."}), ' +
  "a supported share URL (pobb.in, pob.codes, poe.ninja/poe2/pob/<id>, maxroll.gg/poe2/pob/<id>), " +
  "a local .pob/.xml file path, or raw poe.ninja character JSON.";

function stripInputWrappers(raw: string): string {
  let s = raw.trim();
  for (let i = 0; i < 4; i++) {
    const prev = s;
    const fence = s.match(/^```[^\r\n]*\r?\n([\s\S]*?)\r?\n?```$/);
    if (fence) {
      s = fence[1]!.trim();
    } else if (s.startsWith("```") && s.endsWith("```") && s.length > 6) {
      s = s.slice(3, -3).trim();
    } else if (s.startsWith("`") && s.endsWith("`") && s.length > 2) {
      s = s.slice(1, -1).trim();
    } else if (
      (s.startsWith('"') && s.endsWith('"') && s.length > 2) ||
      (s.startsWith("'") && s.endsWith("'") && s.length > 2)
    ) {
      s = s.slice(1, -1).trim();
    } else if (/^<https?:\/\/[^>\s]+>$/i.test(s)) {
      s = s.slice(1, -1).trim();
    }
    if (s === prev) break;
  }
  return s;
}

function cleanTrailingUrlPunctuation(url: string): string {
  return url.replace(/[.,;:!?)\]>]+$/, "");
}

function extractShareUrl(s: string): string | null {
  if (/^https?:\/\//i.test(s)) return cleanTrailingUrlPunctuation(s);
  // Do not scan inside XML or JSON payloads for embedded URLs, while still allowing
  // inputs that start with a markdown link like "[label](https://pobb.in/id)".
  const looksLikeJsonArray = /^\[\s*(?:[\{"\d\-]|true\b|false\b|null\b|\]|\])/i.test(s);
  if (s.startsWith("<") || s.startsWith("{") || looksLikeJsonArray) return null;
  const md = s.match(MARKDOWN_LINK_URL);
  if (md) {
    const url = cleanTrailingUrlPunctuation(md[1]!);
    if (SHARE_URL_IN_TEXT.test(url)) return url;
  }
  if (s.startsWith("[")) return null;
  const match = s.match(SHARE_URL_IN_TEXT);
  if (match) return cleanTrailingUrlPunctuation(match[0]!);
  return null;
}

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
  if (/poe2?\.ninja/i.test(u)) return "poe.ninja-pob";
  if (/maxroll/i.test(u)) return "maxroll";
  return "pobb.in";
}

function formatInvalidInputError(t: string): string {
  if (t.length <= 120 && !/[<>]/.test(t) && (/\s/.test(t) || t.length < 32)) {
    const preview = t.replace(/\s+/g, " ").slice(0, 80);
    return (
      `Input "${preview}" looks like a build name or plain text, not a PoB2 export code, XML, share link, file path, or poe.ninja character JSON. ` +
      `${SUPPORTED_INPUT_HINT} (To browse meta builds by name, use poe2_meta_live or poe2_ninja_builds.)`
    );
  }
  return `Input is not a PoB2 export code, XML, share link, file path, or poe.ninja character JSON. ${SUPPORTED_INPUT_HINT}`;
}

function fromText(text: string, source: CharacterSource): ImportedBuild {
  const t = stripInputWrappers(text);
  if (t.startsWith("{") || t.startsWith("[")) {
    let json: unknown;
    try { json = JSON.parse(t); } catch { throw new Error("Input looks like JSON but does not parse."); }
    const exportedCode = extractNinjaPobExportCode(json);
    if (exportedCode !== null) {
      let xml: string;
      try { xml = decodePobCodeToXml(exportedCode); } catch { throw new Error(formatInvalidInputError(exportedCode)); }
      if (!/<PathOfBuilding2?\b/i.test(xml)) throw new Error(`Decoded input is not a Path of Building build. ${SUPPORTED_INPUT_HINT}`);
      const unwrappedSource: CharacterSource = source.kind === "file" ? source : { kind: "poe.ninja-pob" };
      return { xml, source: unwrappedSource, generated: false, calculable: true, cached: false };
    }
    if (!isNinjaCharacterJson(json)) throw new Error('JSON input is not a poe.ninja/GGG character or pob-export JSON (expected name plus equipment/items/passives, or {"pob":"..."} / {"code":"..."}).');
    const xml = ninjaJsonToXml(json);
    return { xml, source: { kind: "poe.ninja-json" }, generated: true, calculable: /<Spec\b[^>]*\bclassId="\d+"/i.test(xml), cached: false };
  }
  let xml: string;
  try { xml = decodePobCodeToXml(t); } catch { throw new Error(formatInvalidInputError(t)); }
  if (!/<PathOfBuilding2?\b/i.test(xml)) throw new Error(`Decoded input is not a Path of Building build. ${SUPPORTED_INPUT_HINT}`);
  return { xml, source, generated: false, calculable: true, cached: false };
}

export async function importBuild(raw: string, opts: ImportOptions = {}): Promise<ImportedBuild> {
  const s = stripInputWrappers(raw);
  if (!s) throw new Error("Empty build input.");
  const extractedUrl = extractShareUrl(s);
  if (extractedUrl) {
    if (NINJA_CHARACTER_URL.test(extractedUrl)) throw new NinjaCharacterUrlError(extractedUrl);
    if (MOBALYTICS_ANY_URL.test(extractedUrl)) {
      throw new Error(
        `Mobalytics URLs (${extractedUrl}) cannot be fetched directly for PoB2 import. ` +
        `Export or copy the PoB2 code, raw <PathOfBuilding2> XML, or a pobb.in link from the build page and pass that instead.`,
      );
    }
    if (MAXROLL_ANY_URL.test(extractedUrl) && !MAXROLL_POB_URL.test(extractedUrl)) {
      throw new Error(
        `Maxroll guide/planner URLs (${extractedUrl}) are not direct PoB2 export links. ` +
        `Open the Maxroll page, copy the PoB export code (or share a https://maxroll.gg/poe2/pob/<id> or pobb.in link), and pass that instead.`,
      );
    }
    if (NINJA_ANY_URL.test(extractedUrl) && !NINJA_POB_URL.test(extractedUrl)) {
      throw new Error(
        `poe.ninja URL (${extractedUrl}) is not a direct PoB2 export link. ` +
        `Open a specific character and click "Export to PoB" (or pass a https://poe.ninja/poe2/pob/<id> link, or raw character JSON). ` +
        `To browse ladder builds, use poe2_ninja_builds or poe2_meta_live.`,
      );
    }
    const fetchUrl = NINJA_POB_URL.test(extractedUrl)
      ? extractedUrl.replace(/\/\/(?:www\.)?poe2\.ninja/i, "//poe.ninja")
      : extractedUrl;
    return fromUrl(fetchUrl, opts);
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
  let res: Awaited<ReturnType<typeof fetchPobImportCode>>;
  try {
    res = await fetchPobImportCode(url, { fetchImpl: opts.fetchImpl });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/\bHTTP\s+403\b|\bcloudflare\b|\b403\s+forbidden\b/i.test(msg)) {
      throw new CloudflareBlockedError(url, msg);
    }
    throw err;
  }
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
