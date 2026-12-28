import { appendFileSync, mkdirSync, mkdtempSync, rmSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyClientLogEvent,
  createClientLogTailer,
  createInitialClientLogState,
  discoverSteamLibraryRoots,
  extractTradeWhisperMeta,
  findExistingClientLogPath,
  getDefaultClientLogPaths,
  parseClientLogLine,
  validateClientLogOverridePath,
  type ClientLogEvent,
} from "./clientLog.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "exile-mcp-clientlog-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("parseClientLogLine", () => {
  it("parses zone entry lines", () => {
    const line = "2026/04/10 18:12:34 9981234 cff94592 [INFO Client 4412] : You have entered The Ziggurat Encampment.";
    expect(parseClientLogLine(line)).toEqual({
      timestamp: "2026/04/10 18:12:34",
      kind: "zone",
      zone: "The Ziggurat Encampment",
      raw: line,
    });
  });

  it("flags hideout zone entries with isHideout: true", () => {
    const line = "2026/04/10 18:15:00 9981234 cff94592 [INFO Client 4412] : You have entered Canal Hideout.";
    expect(parseClientLogLine(line)).toEqual({
      timestamp: "2026/04/10 18:15:00",
      kind: "zone",
      zone: "Canal Hideout",
      isHideout: true,
      raw: line,
    });
  });

  it("parses area_gen lines with or without leading colon", () => {
    const debugLine = '2026/04/10 18:12:30 9981200 cff94592 [DEBUG Client 4412] Generating level 82 area "MapSandspit" with seed 123456';
    expect(parseClientLogLine(debugLine)).toEqual({
      timestamp: "2026/04/10 18:12:30",
      kind: "area_gen",
      areaLevel: 82,
      areaCode: "MapSandspit",
      raw: debugLine,
    });

    const colonLine = '2026/04/10 18:12:31 9981201 cff94592 [INFO Client 4412] : Generating level 79 area "MapOasis"';
    expect(parseClientLogLine(colonLine)).toEqual({
      timestamp: "2026/04/10 18:12:31",
      kind: "area_gen",
      areaLevel: 79,
      areaCode: "MapOasis",
      raw: colonLine,
    });
  });

  it("parses level_up lines with ascendancy", () => {
    const line = "2026/04/10 18:20:00 10001234 cff94592 [INFO Client 4412] : StormTester (Stormweaver) is now level 88";
    expect(parseClientLogLine(line)).toEqual({
      timestamp: "2026/04/10 18:20:00",
      kind: "level_up",
      character: "StormTester",
      ascendancy: "Stormweaver",
      level: 88,
      raw: line,
    });
  });

  it("parses death lines", () => {
    const line = "2026/04/10 18:25:11 10021234 cff94592 [INFO Client 4412] : StormTester has been slain.";
    expect(parseClientLogLine(line)).toEqual({
      timestamp: "2026/04/10 18:25:11",
      kind: "death",
      character: "StormTester",
      raw: line,
    });
  });

  it("parses incoming and outgoing whispers and trade completion lines", () => {
    const whisper = "2026/04/10 18:26:00 10021234 cff94592 [INFO Client 4412] @From <GUILD> BuyerOne: Hi, I would like to buy your Sekhema Sandals";
    expect(parseClientLogLine(whisper)).toEqual({
      timestamp: "2026/04/10 18:26:00",
      kind: "whisper_in",
      character: "BuyerOne",
      sender: "BuyerOne",
      message: "Hi, I would like to buy your Sekhema Sandals",
      raw: whisper,
    });

    const outWhisper = "2026/04/10 18:26:10 10021234 cff94592 [INFO Client 4412] @To SellerOne: Hi, I would like to buy your Headhunter listed for 50 divine in Standard";
    expect(parseClientLogLine(outWhisper)).toEqual({
      timestamp: "2026/04/10 18:26:10",
      kind: "whisper_out",
      recipient: "SellerOne",
      message: "Hi, I would like to buy your Headhunter listed for 50 divine in Standard",
      raw: outWhisper,
    });

    const accepted = "2026/04/10 18:26:30 10021234 cff94592 [INFO Client 4412] : Trade accepted.";
    expect(parseClientLogLine(accepted)).toEqual({
      timestamp: "2026/04/10 18:26:30",
      kind: "trade_complete",
      tradeOutcome: "accepted",
      raw: accepted,
    });

    const meta = extractTradeWhisperMeta("Hi, I would like to buy your Wind Stride listed for 2 divine in Standard");
    expect(meta.isTradeWhisper).toBe(true);
    expect(meta.itemName).toBe("Wind Stride");
    expect(meta.priceNote).toBe("2 divine");

    expect(parseClientLogLine("")).toBeNull();
    expect(parseClientLogLine("2026/04/10 18:26:01 10021235 cff94592 [INFO Client 4412] Connected to Washington, D.C. server.")).toBeNull();
  });

  it("parses locale-agnostic [LOADING SCREEN] zone transitions and skips null/login", () => {
    const mapLine = "2026/04/10 19:10:00 10030000 cff94592 [INFO Client 4412] [LOADING SCREEN] (Sandspit) Duration = 1.423s";
    expect(parseClientLogLine(mapLine)).toEqual({
      timestamp: "2026/04/10 19:10:00",
      kind: "zone",
      zone: "Sandspit",
      isHideout: false,
      raw: mapLine,
    });

    const hideoutLine = "2026/04/10 19:12:00 10031000 cff94592 [INFO Client 4412] [LOADING SCREEN] (Canal Hideout) Duration = 0.88s";
    expect(parseClientLogLine(hideoutLine)).toEqual({
      timestamp: "2026/04/10 19:12:00",
      kind: "zone",
      zone: "Canal Hideout",
      isHideout: true,
      raw: hideoutLine,
    });

    expect(parseClientLogLine("2026/04/10 19:12:01 1 a [INFO Client 1] [LOADING SCREEN] ((null)) Duration = 0.1s")).toBeNull();
    expect(parseClientLogLine("2026/04/10 19:12:01 1 a [INFO Client 1] [LOADING SCREEN] (null) Duration = 0.1s")).toBeNull();
    expect(parseClientLogLine("2026/04/10 19:12:01 1 a [INFO Client 1] [LOADING SCREEN] (login) Duration = 0.1s")).toBeNull();
  });

  it("tracks map timer, deaths per map, hideout return, and trade queue across events", () => {
    let state = createInitialClientLogState();
    state = applyClientLogEvent(state, parseClientLogLine('2026/04/10 18:00:00 1 a [DEBUG Client 1] Generating level 82 area "MapTest"')!);
    state = applyClientLogEvent(state, parseClientLogLine("2026/04/10 18:00:05 2 a [INFO Client 1] : You have entered Sandspit.")!);
    state = applyClientLogEvent(state, parseClientLogLine("2026/04/10 18:01:00 3 a [INFO Client 1] : ExileOne (Invoker) is now level 91")!);
    state = applyClientLogEvent(state, parseClientLogLine("2026/04/10 18:02:00 4 a [INFO Client 1] : ExileOne has been slain.")!);
    state = applyClientLogEvent(state, parseClientLogLine("2026/04/10 18:02:30 5 a [INFO Client 1] @From Buyer: Hi, I would like to buy your Gold Ring listed for 2 divine in Standard")!);
    state = applyClientLogEvent(state, parseClientLogLine("2026/04/10 18:03:05 6 a [INFO Client 1] : You have entered Canal Hideout.")!);
    state = applyClientLogEvent(state, parseClientLogLine("2026/04/10 18:03:20 7 a [INFO Client 1] : Trade accepted.")!);

    expect(state.currentZone).toBe("Canal Hideout");
    expect(state.isInHideout).toBe(true);
    expect(state.hideoutReturns).toBe(1);
    expect(state.areaLevel).toBe(82);
    expect(state.areaCode).toBe("MapTest");
    expect(state.character).toBe("ExileOne");
    expect(state.ascendancy).toBe("Invoker");
    expect(state.level).toBe(91);
    expect(state.deaths).toBe(1);
    expect(state.totalMapsCompleted).toBe(1);
    expect(state.deathsPerMap).toBe(1);
    expect(state.mapTimerSec).toBe(180);
    expect(state.lastMapSummary?.durationSec).toBe(180);
    expect(state.tradesCompleted).toBe(1);
    expect(state.tradeQueue[0]?.status).toBe("accepted");
    expect(state.recentEvents).toHaveLength(7);
  });

  it("blocks chat-spoofed system events while preserving legitimate : prefixed system lines", () => {
    // Player chat lines must NOT spoof death, level_up, zone, or trade_complete
    expect(parseClientLogLine("2026/04/10 18:25:11 1 a [INFO Client 1] #Global: Alice has been slain.")).toBeNull();
    expect(parseClientLogLine("2026/04/10 18:25:11 1 a [INFO Client 1] %Party: Alice has been slain.")).toBeNull();
    expect(parseClientLogLine("2026/04/10 18:25:11 1 a [INFO Client 1] &Guild: You have entered Fake Zone.")).toBeNull();
    expect(parseClientLogLine("2026/04/10 18:25:11 1 a [INFO Client 1] $Trade: Trade accepted.")).toBeNull();
    expect(parseClientLogLine("2026/04/10 18:25:11 1 a [INFO Client 1] #Global: Trade cancelled.")).toBeNull();
    expect(parseClientLogLine("2026/04/10 18:25:11 1 a [INFO Client 1] #Global: Bob (Witch) is now level 99")).toBeNull();
    expect(parseClientLogLine("2026/04/10 18:25:11 1 a [INFO Client 1] Alice: You have entered Canal Hideout.")).toBeNull();
    expect(parseClientLogLine("2026/04/10 18:25:11 1 a [INFO Client 1] : #Global: Alice has been slain.")).toBeNull();

    // Whisper containing fake level-up text must parse as whisper_in, NOT level_up
    const spoofWhisper = parseClientLogLine(
      "2026/04/10 18:20:00 1 a [INFO Client 1] @From Foo: Bar (Witch) is now level 99",
    );
    expect(spoofWhisper?.kind).toBe("whisper_in");
    expect(spoofWhisper?.sender).toBe("Foo");

    // Legitimate system lines with ": " prefix still match
    expect(parseClientLogLine("2026/04/10 18:25:11 1 a [INFO Client 1] : Alice has been slain.")?.kind).toBe("death");
    expect(parseClientLogLine("2026/04/10 18:20:00 1 a [INFO Client 1] : Bar (Witch) is now level 99")?.kind).toBe("level_up");
    expect(parseClientLogLine("2026/04/10 18:21:00 1 a [INFO Client 1] : You have entered Canal Hideout.")?.kind).toBe("zone");
    expect(parseClientLogLine("2026/04/10 18:22:00 1 a [INFO Client 1] : Trade accepted.")?.tradeOutcome).toBe("accepted");
    expect(parseClientLogLine("2026/04/10 18:22:01 1 a [INFO Client 1] : Trade cancelled.")?.tradeOutcome).toBe("cancelled");
  });

  it("parses passive_allocated, passive_unallocated, character_select, and client_opened events and maintains bounded recentPassives + resets stale currentMap", () => {
    const alloc = parseClientLogLine(
      "2026/04/10 19:00:00 1 a [INFO Client 1] Successfully allocated passive skill id: 12345, name: Beef",
    );
    expect(alloc).toMatchObject({
      timestamp: "2026/04/10 19:00:00",
      kind: "passive_allocated",
      passiveId: 12345,
      passiveName: "Beef",
    });

    const unalloc = parseClientLogLine(
      "2026/04/10 19:00:05 2 a [INFO Client 1] Successfully unallocated passive skill id: 12345, name: Beef",
    );
    expect(unalloc).toMatchObject({
      timestamp: "2026/04/10 19:00:05",
      kind: "passive_unallocated",
      passiveId: 12345,
      passiveName: "Beef",
    });

    const charSelect = parseClientLogLine(
      "2026/04/10 19:05:00 3 a [INFO Client 1] Async connecting to was.login.pathofexile2.com",
    );
    expect(charSelect).toMatchObject({
      timestamp: "2026/04/10 19:05:00",
      kind: "character_select",
      loginHost: "was.login.pathofexile2.com",
    });

    const opened = parseClientLogLine("2026/04/10 19:10:00 4 a [INFO Client 1] ***** LOG FILE OPENING *****");
    expect(opened).toMatchObject({
      timestamp: "2026/04/10 19:10:00",
      kind: "client_opened",
    });
    expect(parseClientLogLine("***** LOG FILE OPENING *****")?.kind).toBe("client_opened");

    let state = createInitialClientLogState();
    state = applyClientLogEvent(state, parseClientLogLine('2026/04/10 18:00:00 1 a [DEBUG Client 1] Generating level 82 area "MapTest"')!);
    state = applyClientLogEvent(state, parseClientLogLine("2026/04/10 18:00:05 2 a [INFO Client 1] : You have entered Sandspit.")!);
    expect(state.currentMap).not.toBeNull();

    // Push 25 passive changes and verify ring buffer caps at 20 (newest first)
    for (let i = 1; i <= 25; i++) {
      const evt = parseClientLogLine(
        `2026/04/10 18:01:${String(i).padStart(2, "0")} 3 a [INFO Client 1] Successfully ${i % 2 === 0 ? "un" : ""}allocated passive skill id: ${i}, name: Node ${i}`,
      )!;
      state = applyClientLogEvent(state, evt);
    }
    expect(state.recentPassives).toHaveLength(20);
    expect(state.recentPassives[0]).toMatchObject({
      action: "allocated",
      passiveId: 25,
      passiveName: "Node 25",
    });
    expect(state.recentPassives[19]?.passiveId).toBe(6);

    // character_select resets stale currentMap
    state = applyClientLogEvent(state, charSelect!);
    expect(state.currentMap).toBeNull();
    expect(state.currentMapDeaths).toBe(0);
    expect(state.mapTimerSec).toBeNull();

    // Enter another map, then client_opened resets stale currentMap again
    state = applyClientLogEvent(state, parseClientLogLine("2026/04/10 19:06:00 5 a [INFO Client 1] : You have entered Oasis.")!);
    expect(state.currentMap).not.toBeNull();
    state = applyClientLogEvent(state, opened!);
    expect(state.currentMap).toBeNull();
  });
});

describe("getDefaultClientLogPaths", () => {
  it("covers Steam, Standalone, D-G Windows drives, and EXILE_MCP_CLIENT_TXT on Windows", () => {
    const customPath = "D:\\Games\\PoE2\\logs\\Client.txt";
    const paths = getDefaultClientLogPaths({
      platform: "win32",
      env: { EXILE_MCP_CLIENT_TXT: customPath },
      homeDir: "C:\\Users\\Exile",
    });

    expect(paths[0]).toBe(customPath);
    expect(paths).toContain("C:\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt");
    expect(paths).toContain("C:\\Program Files (x86)\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt");
    expect(paths).toContain("D:\\SteamLibrary\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt");
    expect(paths).toContain("G:\\Games\\Path of Exile 2\\logs\\Client.txt");
  });

  it("discovers Steam library roots from libraryfolders.vdf across Linux/Flatpak and unescapes Windows backslashes", () => {
    const home = makeTempDir();
    const vdfDir = join(home, ".var", "app", "com.valvesoftware.Steam", ".local", "share", "Steam", "steamapps");
    mkdirSync(vdfDir, { recursive: true });
    writeFileSync(
      join(vdfDir, "libraryfolders.vdf"),
      `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"D:\\\\SteamLibrary"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"/mnt/games/Steam"\n\t}\n}\n`,
      "utf8",
    );

    const roots = discoverSteamLibraryRoots({ platform: "linux", homeDir: home, env: {} });
    expect(roots).toContain("D:\\SteamLibrary");
    expect(roots).toContain("/mnt/games/Steam");

    const paths = getDefaultClientLogPaths({ platform: "linux", homeDir: home, env: {} });
    expect(paths).toContain("/mnt/games/Steam/steamapps/common/Path of Exile 2/logs/Client.txt");
  });

  it("findExistingClientLogPath prefers the most recently modified Client.txt", () => {
    const home = makeTempDir();
    const olderDir = join(home, ".local", "share", "Steam", "steamapps", "common", "Path of Exile 2", "logs");
    const newerDir = join(home, ".steam", "steam", "steamapps", "common", "Path of Exile 2", "logs");
    mkdirSync(olderDir, { recursive: true });
    mkdirSync(newerDir, { recursive: true });

    const olderPath = join(olderDir, "Client.txt");
    const newerPath = join(newerDir, "Client.txt");
    writeFileSync(olderPath, "old\n", "utf8");
    writeFileSync(newerPath, "new\n", "utf8");

    utimesSync(olderPath, new Date("2025-01-01T00:00:00Z"), new Date("2025-01-01T00:00:00Z"));
    utimesSync(newerPath, new Date("2026-06-01T00:00:00Z"), new Date("2026-06-01T00:00:00Z"));

    const chosen = findExistingClientLogPath({ platform: "linux", homeDir: home, env: {} });
    expect(chosen?.replace(/\\/g, "/")).toBe(newerPath.replace(/\\/g, "/"));
  });
});

describe("validateClientLogOverridePath", () => {
  it("accepts an existing Client.txt (case-insensitive) and rejects missing or differently named files", () => {
    const dir = makeTempDir();
    const validPath = join(dir, "client.txt");
    const otherPath = join(dir, "notes.txt");
    writeFileSync(validPath, "", "utf8");
    writeFileSync(otherPath, "", "utf8");

    const okRes = validateClientLogOverridePath(validPath);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.path).toBe(validPath);
    }

    expect(validateClientLogOverridePath(otherPath).ok).toBe(false);
    expect(validateClientLogOverridePath(join(dir, "missing", "Client.txt")).ok).toBe(false);
    const dirNamedClient = join(dir, "dir-test", "Client.txt");
    mkdirSync(dirNamedClient, { recursive: true });
    expect(validateClientLogOverridePath(dirNamedClient).ok).toBe(false);
    expect(validateClientLogOverridePath(dir).ok).toBe(false);
    expect(validateClientLogOverridePath("   ").ok).toBe(false);
  });
});

describe("createClientLogTailer", () => {
  it("tails newly appended lines, handles truncation, and stops cleanly", async () => {
    const dir = makeTempDir();
    const logPath = join(dir, "Client.txt");
    writeFileSync(
      logPath,
      "2026/04/10 18:00:00 1 a [INFO Client 1] : You have entered Old Zone.\n",
      "utf8",
    );

    const events: ClientLogEvent[] = [];
    const tailer = createClientLogTailer(logPath, (e) => events.push(e), { pollIntervalMs: 50 });

    try {
      expect(events).toHaveLength(0);

      appendFileSync(
        logPath,
        '2026/04/10 18:01:00 2 a [DEBUG Client 1] Generating level 81 area "MapCrypt"\n' +
          "2026/04/10 18:01:02 3 a [INFO Client 1] : You have entered Crypt.\n",
        "utf8",
      );
      tailer.pollNow();

      expect(events.map((e) => e.kind)).toEqual(["area_gen", "zone"]);
      expect(events[1]?.zone).toBe("Crypt");

      truncateSync(logPath, 0);
      appendFileSync(
        logPath,
        "2026/04/10 18:02:00 4 a [INFO Client 1] : ExileOne has been slain.\n",
        "utf8",
      );
      tailer.pollNow();

      expect(events).toHaveLength(3);
      expect(events[2]?.kind).toBe("death");
    } finally {
      tailer.stop();
    }

    appendFileSync(
      logPath,
      "2026/04/10 18:03:00 5 a [INFO Client 1] : You have entered Ignored.\n",
      "utf8",
    );
    tailer.pollNow();
    await new Promise((r) => setTimeout(r, 120));
    expect(events).toHaveLength(3);
  });

  it("decodes multi-byte UTF-8 characters split across the 64 KiB read chunk boundary", () => {
    const dir = makeTempDir();
    const logPath = join(dir, "Client.txt");
    writeFileSync(logPath, "", "utf8");

    const events: ClientLogEvent[] = [];
    const tailer = createClientLogTailer(logPath, (e) => events.push(e), { pollIntervalMs: 50 });

    try {
      const linePrefix = "2026/04/10 18:30:00 1 a [INFO Client 1] @From Buyer: ";
      const lineSuffix = "é — test\n";
      const padLen = 65535 - Buffer.byteLength(linePrefix, "utf8") - 1;
      const payload = `${"x".repeat(padLen)}\n${linePrefix}${lineSuffix}`;
      const idx = Buffer.from(payload, "utf8").indexOf(Buffer.from("é", "utf8"));
      expect(idx).toBe(65535);

      appendFileSync(logPath, payload, "utf8");
      tailer.pollNow();

      expect(events).toHaveLength(1);
      expect(events[0]?.kind).toBe("whisper_in");
      expect(events[0]?.message).toBe("é — test");
      expect(events[0]?.message).not.toContain("\uFFFD");
    } finally {
      tailer.stop();
    }
  });

  it("discards the first potentially partial line when initialTailBytes seeks mid-file", () => {
    const dir = makeTempDir();
    const logPath = join(dir, "Client.txt");
    const firstLine = "2026/04/10 18:00:00 1 a [INFO Client 1] : You have entered Truncated Zone.\n";
    const secondLine = "2026/04/10 18:01:00 2 a [INFO Client 1] : You have entered Kept Zone.\n";
    writeFileSync(logPath, firstLine + secondLine, "utf8");

    const tailBytes = Buffer.byteLength(secondLine, "utf8") + 10;
    const events: ClientLogEvent[] = [];
    const tailer = createClientLogTailer(logPath, (e) => events.push(e), {
      initialTailBytes: tailBytes,
      pollIntervalMs: 50,
    });

    try {
      expect(events).toHaveLength(1);
      expect(events[0]?.zone).toBe("Kept Zone");
    } finally {
      tailer.stop();
    }
  });
});
