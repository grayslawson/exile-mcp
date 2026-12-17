import { appendFileSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyClientLogEvent,
  createClientLogTailer,
  createInitialClientLogState,
  getDefaultClientLogPaths,
  parseClientLogLine,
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

  it("parses incoming whisper lines and ignores noise", () => {
    const whisper = "2026/04/10 18:26:00 10021234 cff94592 [INFO Client 4412] @From <GUILD> BuyerOne: Hi, I would like to buy your Sekhema Sandals";
    expect(parseClientLogLine(whisper)).toEqual({
      timestamp: "2026/04/10 18:26:00",
      kind: "whisper_in",
      character: "BuyerOne",
      sender: "BuyerOne",
      message: "Hi, I would like to buy your Sekhema Sandals",
      raw: whisper,
    });

    expect(parseClientLogLine("")).toBeNull();
    expect(parseClientLogLine("2026/04/10 18:26:01 10021235 cff94592 [INFO Client 4412] Connected to Washington, D.C. server.")).toBeNull();
  });

  it("updates tracker state across events", () => {
    let state = createInitialClientLogState();
    state = applyClientLogEvent(state, parseClientLogLine('2026/04/10 18:00:00 1 a [DEBUG Client 1] Generating level 82 area "MapTest"')!);
    state = applyClientLogEvent(state, parseClientLogLine("2026/04/10 18:00:05 2 a [INFO Client 1] : You have entered Sandspit.")!);
    state = applyClientLogEvent(state, parseClientLogLine("2026/04/10 18:01:00 3 a [INFO Client 1] : ExileOne (Invoker) is now level 91")!);
    state = applyClientLogEvent(state, parseClientLogLine("2026/04/10 18:02:00 4 a [INFO Client 1] : ExileOne has been slain.")!);

    expect(state.currentZone).toBe("Sandspit");
    expect(state.areaLevel).toBe(82);
    expect(state.areaCode).toBe("MapTest");
    expect(state.character).toBe("ExileOne");
    expect(state.ascendancy).toBe("Invoker");
    expect(state.level).toBe(91);
    expect(state.deaths).toBe(1);
    expect(state.recentEvents).toHaveLength(4);
  });
});

describe("getDefaultClientLogPaths", () => {
  it("covers Steam, Standalone, and EXILE_MCP_CLIENT_TXT on Windows", () => {
    const customPath = "D:\\Games\\PoE2\\logs\\Client.txt";
    const paths = getDefaultClientLogPaths({
      platform: "win32",
      env: { EXILE_MCP_CLIENT_TXT: customPath },
      homeDir: "C:\\Users\\Exile",
    });

    expect(paths[0]).toBe(customPath);
    expect(paths).toContain("C:\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt");
    expect(paths).toContain("C:\\Program Files (x86)\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt");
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
      // Old line before start should not be emitted by default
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

      // Simulate log truncation / rotation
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

    // Appending after stop() must not emit more events
    appendFileSync(
      logPath,
      "2026/04/10 18:03:00 5 a [INFO Client 1] : You have entered Ignored.\n",
      "utf8",
    );
    tailer.pollNow();
    await new Promise((r) => setTimeout(r, 120));
    expect(events).toHaveLength(3);
  });
});
