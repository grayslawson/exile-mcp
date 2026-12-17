import { closeSync, existsSync, openSync, readSync, statSync, watch, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { posix as posixPath, resolve, win32 as win32Path } from "node:path";

export type ClientLogEventKind = "zone" | "level_up" | "death" | "whisper_in" | "area_gen";

export interface ClientLogEvent {
  timestamp: string;
  kind: ClientLogEventKind;
  zone?: string;
  areaCode?: string;
  areaLevel?: number;
  character?: string;
  ascendancy?: string;
  level?: number;
  sender?: string;
  message?: string;
  raw: string;
}

export interface ClientLogState {
  currentZone: string | null;
  areaLevel: number | null;
  areaCode: string | null;
  character: string | null;
  ascendancy: string | null;
  level: number | null;
  deaths: number;
  lastDeathAt: string | null;
  lastEventAt: string | null;
  recentEvents: ClientLogEvent[];
}

export interface ClientLogPathOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}

export interface ClientLogTailerOptions {
  pollIntervalMs?: number;
  fromStart?: boolean;
  initialTailBytes?: number;
  onError?: (err: unknown) => void;
}

export interface ClientLogTailer {
  stop(): void;
  getOffset(): number;
  pollNow(): void;
}

const LOG_PREFIX_RE =
  /^(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2})(?:\s+\d+\s+[0-9a-f]+\s+\[[^\]]+\])?\s*(.*)$/i;
const ZONE_ENTER_RE = /^:?\s*You have entered\s+(.+?)\.\s*$/i;
const AREA_GEN_RE = /^:?\s*Generating level\s+(\d+)\s+area\s+"([^"]+)"/i;
const LEVEL_UP_RE = /^:?\s*(.+?)(?:\s+\(([^)]+)\))?\s+is now level\s+(\d+)\.?\s*$/i;
const DEATH_RE = /^:?\s*(.+?)\s+has been slain\.?\s*$/i;
const WHISPER_IN_RE = /^:?\s*@From\s+(?:<[^>]+>\s+)?([^:]+):\s*(.*)$/i;

/**
 * Parses a single PoE 2 `Client.txt` line into a structured event, or returns `null`
 * if the line is empty or not one of the tracked event types.
 * Strictly read-only pure string parsing.
 */
export function parseClientLogLine(line: string): ClientLogEvent | null {
  if (typeof line !== "string") return null;
  const raw = line.replace(/\r?\n$/, "");
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let timestamp = "";
  let body = trimmed;

  const prefixMatch = trimmed.match(LOG_PREFIX_RE);
  if (prefixMatch) {
    timestamp = prefixMatch[1] ?? "";
    body = (prefixMatch[2] ?? "").trim();
  }

  if (!body) return null;

  const zoneMatch = body.match(ZONE_ENTER_RE);
  if (zoneMatch) {
    const zone = zoneMatch[1]!.trim();
    if (!zone) return null;
    return {
      timestamp,
      kind: "zone",
      zone,
      raw,
    };
  }

  const areaGenMatch = body.match(AREA_GEN_RE);
  if (areaGenMatch) {
    const areaLevel = Number(areaGenMatch[1]);
    const areaCode = areaGenMatch[2]!.trim();
    if (!Number.isFinite(areaLevel)) return null;
    return {
      timestamp,
      kind: "area_gen",
      areaLevel,
      areaCode,
      raw,
    };
  }

  const levelMatch = body.match(LEVEL_UP_RE);
  if (levelMatch) {
    const character = levelMatch[1]!.trim();
    const ascendancy = levelMatch[2]?.trim();
    const level = Number(levelMatch[3]);
    if (!character || !Number.isFinite(level)) return null;
    return {
      timestamp,
      kind: "level_up",
      character,
      ...(ascendancy ? { ascendancy } : {}),
      level,
      raw,
    };
  }

  const deathMatch = body.match(DEATH_RE);
  if (deathMatch) {
    const character = deathMatch[1]!.trim();
    if (!character) return null;
    return {
      timestamp,
      kind: "death",
      character,
      raw,
    };
  }

  const whisperMatch = body.match(WHISPER_IN_RE);
  if (whisperMatch) {
    const sender = whisperMatch[1]!.trim();
    const message = (whisperMatch[2] ?? "").trim();
    if (!sender) return null;
    return {
      timestamp,
      kind: "whisper_in",
      character: sender,
      sender,
      message,
      raw,
    };
  }

  return null;
}

/**
 * Returns candidate `Client.txt` paths for PoE 2, prioritizing `EXILE_MCP_CLIENT_TXT`,
 * then platform-specific Steam and Standalone Grinding Gear Games install locations.
 */
export function getDefaultClientLogPaths(opts: ClientLogPathOptions = {}): string[] {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const pathLib = platform === "win32" ? win32Path : posixPath;
  const home =
    opts.homeDir?.trim() ||
    (platform === "win32"
      ? env.USERPROFILE?.trim() || env.HOME?.trim()
      : env.HOME?.trim() || env.USERPROFILE?.trim()) ||
    homedir();

  const candidates: string[] = [];
  const envOverride = env.EXILE_MCP_CLIENT_TXT?.trim();
  if (envOverride) {
    candidates.push(pathLib.resolve(envOverride));
  }

  if (platform === "win32") {
    const pf86 = env["ProgramFiles(x86)"]?.trim() || "C:\\Program Files (x86)";
    const pf64 = env.ProgramFiles?.trim() || "C:\\Program Files";

    candidates.push(
      win32Path.join(pf86, "Steam", "steamapps", "common", "Path of Exile 2", "logs", "Client.txt"),
      "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt",
      win32Path.join(pf86, "Grinding Gear Games", "Path of Exile 2", "logs", "Client.txt"),
      "C:\\Program Files (x86)\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt",
      win32Path.join(pf64, "Grinding Gear Games", "Path of Exile 2", "logs", "Client.txt"),
      "C:\\Program Files\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt",
    );
  } else if (platform === "darwin") {
    candidates.push(
      posixPath.join(home, "Library", "Application Support", "Path of Exile 2", "logs", "Client.txt"),
      posixPath.join(
        home,
        "Library",
        "Application Support",
        "Steam",
        "steamapps",
        "common",
        "Path of Exile 2",
        "logs",
        "Client.txt",
      ),
    );
  } else {
    candidates.push(
      posixPath.join(home, ".local", "share", "Steam", "steamapps", "common", "Path of Exile 2", "logs", "Client.txt"),
      posixPath.join(home, ".steam", "steam", "steamapps", "common", "Path of Exile 2", "logs", "Client.txt"),
      posixPath.join(
        home,
        ".var",
        "app",
        "com.valvesoftware.Steam",
        ".local",
        "share",
        "Steam",
        "steamapps",
        "common",
        "Path of Exile 2",
        "logs",
        "Client.txt",
      ),
    );
  }

  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const p of candidates) {
    const normalized = pathLib.normalize(p);
    const key = platform === "win32" ? normalized.toLowerCase() : normalized;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(normalized);
  }
  return deduped;
}

/**
 * Returns the first existing `Client.txt` file from `getDefaultClientLogPaths(opts)`, or `null`.
 */
export function findExistingClientLogPath(opts: ClientLogPathOptions = {}): string | null {
  for (const candidate of getDefaultClientLogPaths(opts)) {
    try {
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // Ignore inaccessible candidate paths
    }
  }
  return null;
}

export function createInitialClientLogState(): ClientLogState {
  return {
    currentZone: null,
    areaLevel: null,
    areaCode: null,
    character: null,
    ascendancy: null,
    level: null,
    deaths: 0,
    lastDeathAt: null,
    lastEventAt: null,
    recentEvents: [],
  };
}

export function applyClientLogEvent(
  state: ClientLogState,
  event: ClientLogEvent,
  maxRecent = 25,
): ClientLogState {
  const next: ClientLogState = {
    ...state,
    lastEventAt: event.timestamp || new Date().toISOString(),
    recentEvents: [event, ...state.recentEvents].slice(0, Math.max(1, maxRecent)),
  };

  if (event.kind === "zone" && event.zone) {
    next.currentZone = event.zone;
  } else if (event.kind === "area_gen") {
    if (typeof event.areaLevel === "number") next.areaLevel = event.areaLevel;
    if (event.areaCode) next.areaCode = event.areaCode;
  } else if (event.kind === "level_up") {
    if (event.character) next.character = event.character;
    if (event.ascendancy) next.ascendancy = event.ascendancy;
    if (typeof event.level === "number") next.level = event.level;
  } else if (event.kind === "death") {
    if (event.character && !next.character) next.character = event.character;
    next.deaths = state.deaths + 1;
    next.lastDeathAt = event.timestamp || new Date().toISOString();
  }

  return next;
}

const READ_CHUNK_BYTES = 64 * 1024;

/**
 * Creates a strictly read-only tailer for PoE 2's `Client.txt`.
 * Reads only newly appended bytes via `fs.openSync(..., "r")`, handles log
 * rotation/truncation safely, and supports clean shutdown via `stop()`.
 */
export function createClientLogTailer(
  filePath: string,
  onEvent: (event: ClientLogEvent) => void,
  opts: ClientLogTailerOptions = {},
): ClientLogTailer {
  const resolvedPath = resolve(filePath);
  const pollIntervalMs = Math.max(50, Math.floor(opts.pollIntervalMs ?? 400));
  let offset = 0;
  let remainder = "";
  let stopped = false;
  let reading = false;
  let watcher: FSWatcher | null = null;

  const initOffset = () => {
    try {
      if (!existsSync(resolvedPath)) {
        offset = 0;
        return;
      }
      const st = statSync(resolvedPath);
      if (!st.isFile()) {
        offset = 0;
        return;
      }
      if (opts.fromStart) {
        offset = 0;
      } else if (typeof opts.initialTailBytes === "number" && opts.initialTailBytes > 0) {
        offset = Math.max(0, st.size - Math.floor(opts.initialTailBytes));
      } else {
        offset = st.size;
      }
    } catch {
      offset = 0;
    }
  };

  const emitText = (text: string) => {
    const combined = remainder + text;
    const parts = combined.split(/\r?\n/);
    remainder = parts.pop() ?? "";
    for (const line of parts) {
      if (stopped) return;
      const evt = parseClientLogLine(line);
      if (evt) {
        onEvent(evt);
      }
    }
  };

  const pollNow = () => {
    if (stopped || reading) return;
    reading = true;
    try {
      if (!existsSync(resolvedPath)) {
        offset = 0;
        remainder = "";
        return;
      }
      const st = statSync(resolvedPath);
      if (!st.isFile()) return;

      // Handle log rotation or truncation
      if (st.size < offset) {
        offset = 0;
        remainder = "";
      }

      if (st.size === offset) return;

      const bytesToRead = st.size - offset;
      const fd = openSync(resolvedPath, "r");
      try {
        let remaining = bytesToRead;
        let currentOffset = offset;
        let collected = "";
        const buf = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, Math.max(1, remaining)));

        while (remaining > 0 && !stopped) {
          const toRead = Math.min(buf.length, remaining);
          const bytesRead = readSync(fd, buf, 0, toRead, currentOffset);
          if (bytesRead <= 0) break;
          collected += buf.subarray(0, bytesRead).toString("utf8");
          currentOffset += bytesRead;
          remaining -= bytesRead;
        }

        offset = currentOffset;
        if (collected) {
          emitText(collected);
        }
      } finally {
        closeSync(fd);
      }
    } catch (err) {
      opts.onError?.(err);
    } finally {
      reading = false;
    }
  };

  initOffset();

  if (opts.fromStart || (typeof opts.initialTailBytes === "number" && opts.initialTailBytes > 0)) {
    pollNow();
  }

  const attachWatcher = () => {
    if (stopped || watcher) return;
    try {
      if (existsSync(resolvedPath)) {
        watcher = watch(resolvedPath, { persistent: false }, () => {
          pollNow();
        });
        watcher.on("error", () => {
          try {
            watcher?.close();
          } catch {
            // Ignore watcher close errors
          }
          watcher = null;
        });
      }
    } catch {
      watcher = null;
    }
  };

  attachWatcher();

  const timer = setInterval(() => {
    if (stopped) return;
    if (!watcher) attachWatcher();
    pollNow();
  }, pollIntervalMs);
  timer.unref();

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      if (watcher) {
        try {
          watcher.close();
        } catch {
          // Ignore watcher close errors
        }
        watcher = null;
      }
    },
    getOffset() {
      return offset;
    },
    pollNow,
  };
}
