import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { formatDoctorReport, runDoctor } from "./doctor.js";
import { MAX_MEMORY_FILE_BYTES } from "./memory.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "exile-doctor-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("runDoctor and formatDoctorReport", () => {
  it("runs offline diagnostics against the repo and formats a terminal table", async () => {
    const report = await runDoctor({ checkNetwork: false });

    expect(typeof report.ok).toBe("boolean");
    expect(report.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(report.platform).toBe(process.platform);
    expect(report.nodeVersion).toBe(process.version);

    const ids = report.checks.map((c) => c.id);
    expect(ids).toEqual([
      "node-version",
      "dist-cli",
      "entities-pack",
      "live-catalog",
      "gamedata-sqlite",
      "pob-engine",
      "pob-local-builds",
      "trade2-auth",
      "client-log",
      "player-memory",
      "filter-dir",
      "mcp-max-bytes",
    ]);

    const entities = report.checks.find((c) => c.id === "entities-pack");
    expect(entities?.status).toBe("pass");

    const table = formatDoctorReport(report);
    expect(table).toContain(`exile-mcp doctor v${report.version}`);
    expect(table).toContain("| Status | Check");
    expect(table).toContain("Entities pack");
    expect(table).toContain("Result:");
  });

  it("warns on stale live-catalog (>14d), counts local PoB builds, and never leaks EXILE_MCP_POESESSID", async () => {
    const root = makeTempDir();
    const dataDir = join(root, "data");
    const buildsDir = join(root, "pob-builds");
    mkdirSync(join(root, "dist", "mcp"), { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(buildsDir, { recursive: true });

    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "exile-mcp", version: "0.2.0-test" }), "utf8");
    writeFileSync(join(root, "dist", "mcp", "cli.js"), "// stub", "utf8");
    writeFileSync(join(dataDir, "entities-1.0.json.gz"), Buffer.from([0x1f, 0x8b, 0x08]));
    writeFileSync(
      join(dataDir, "live-catalog-1.0.json"),
      JSON.stringify({ league: "Conquerors of Wraeclast", fetchedAt: "2026-11-01T00:00:00.000Z" }),
      "utf8",
    );
    writeFileSync(join(buildsDir, "BuildOne.xml"), "<PathOfBuilding/>", "utf8");
    writeFileSync(join(buildsDir, "BuildTwo.xml"), "<PathOfBuilding/>", "utf8");

    const secretToken = "super-secret-poesessid-do-not-print-98765";
    const nowMs = Date.parse("2026-12-01T00:00:00.000Z");

    const report = await runDoctor({
      checkNetwork: false,
      rootDir: root,
      dataDir,
      nodeVersion: "v24.19.0",
      nowMs,
      env: {
        EXILE_MCP_POB_SRC: "__disabled__",
        EXILE_MCP_POB_BUILDS_DIR: buildsDir,
        EXILE_MCP_POESESSID: secretToken,
      },
    });

    expect(report.ok).toBe(true);
    const catalogCheck = report.checks.find((c) => c.id === "live-catalog");
    expect(catalogCheck?.status).toBe("warn");
    expect(catalogCheck?.detail).toContain("30.0 days old");

    const buildsCheck = report.checks.find((c) => c.id === "pob-local-builds");
    expect(buildsCheck?.status).toBe("pass");
    expect(buildsCheck?.detail).toContain("2 .xml build(s)");

    const authCheck = report.checks.find((c) => c.id === "trade2-auth");
    expect(authCheck?.status).toBe("pass");

    const serialized = JSON.stringify(report) + "\n" + formatDoctorReport(report);
    expect(serialized).not.toContain(secretToken);
  });

  it.skipIf(process.platform === "win32")("reports pob-engine as fail (not ACTIVE) when LuaJIT cannot parse a Luau-syntax PoB2 checkout", async () => {
    const root = makeTempDir();
    const dataDir = join(root, "data");
    const pob = join(root, "PathOfBuilding-PoE2");
    const bin = join(root, "bin");
    mkdirSync(join(pob, "src", "Modules"), { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(pob, "src", "HeadlessWrapper.lua"), "-- stub\n", "utf8");
    writeFileSync(join(pob, "src", "Modules", "Main.lua"), "local n = 1\nn += 2\n", "utf8");
    writeFileSync(join(pob, "src", "GameVersions.lua"), 'treeVersionList = { "1_0" }\n', "utf8");
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "exile-mcp", version: "0.2.0-test" }), "utf8");
    const luajit = join(bin, "luajit");
    writeFileSync(luajit, '#!/bin/sh\necho "LuaJIT 2.1.0-beta3"\n', { mode: 0o755 });

    const report = await runDoctor({
      checkNetwork: false,
      rootDir: root,
      dataDir,
      nodeVersion: "v24.19.0",
      env: {
        EXILE_MCP_POB_SRC: pob,
        LUAJIT: luajit,
        EXILE_MCP_POB_BUILDS_DIR: join(root, "missing-builds"),
      },
    });

    expect(report.ok).toBe(false);
    const engineCheck = report.checks.find((c) => c.id === "pob-engine");
    expect(engineCheck?.status).toBe("fail");
    expect(engineCheck?.detail).toContain("syntax");
    expect(engineCheck?.detail).toContain("Luau-style");
    expect(engineCheck?.fix).toContain("NOT usable");
    expect(engineCheck?.detail).not.toContain("Active (local");
    expect(formatDoctorReport(report)).toContain("PoB2 LuaJIT");
  });

  it("marks ok=false when required checks fail and supports checkNetwork with mocked fetch", async () => {
    const root = makeTempDir();
    const dataDir = join(root, "data");
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "exile-mcp", version: "0.2.0-test" }), "utf8");

    const okFetch = (async () => new Response("[]", { status: 200 })) as typeof fetch;
    const report = await runDoctor({
      checkNetwork: true,
      rootDir: root,
      dataDir,
      nodeVersion: "v22.0.0",
      env: { EXILE_MCP_POB_SRC: "__disabled__", EXILE_MCP_POB_BUILDS_DIR: join(root, "missing-builds") },
      fetchImpl: okFetch,
    });

    expect(report.ok).toBe(false);
    expect(report.checks.find((c) => c.id === "node-version")?.status).toBe("fail");
    expect(report.checks.find((c) => c.id === "dist-cli")?.status).toBe("fail");
    expect(report.checks.find((c) => c.id === "entities-pack")?.status).toBe("fail");
    expect(report.checks.find((c) => c.id === "poe2scout-network")?.status).toBe("pass");

    const failingFetch = (async () => {
      throw new Error("ENOTFOUND api.poe2scout.com");
    }) as typeof fetch;
    const netWarnReport = await runDoctor({
      checkNetwork: true,
      rootDir: root,
      dataDir,
      env: { EXILE_MCP_POB_SRC: "__disabled__", EXILE_MCP_POB_BUILDS_DIR: join(root, "missing-builds") },
      fetchImpl: failingFetch,
    });
    const scoutCheck = netWarnReport.checks.find((c) => c.id === "poe2scout-network");
    expect(scoutCheck?.status).toBe("warn");
    expect(scoutCheck?.detail).toContain("ENOTFOUND");
  });

  it("checks client-log, player-memory (without leaking contents), filter-dir, and EXILE_MCP_MAX_BYTES", async () => {
    const root = makeTempDir();
    const dataDir = join(root, "data");
    const filterDir = join(root, "filters");
    const clientLog = join(root, "Client.txt");
    const memoryPath = join(root, "memory.json");
    mkdirSync(join(root, "dist", "mcp"), { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(filterDir, { recursive: true });

    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "exile-mcp", version: "0.2.0-test" }), "utf8");
    writeFileSync(join(root, "dist", "mcp", "cli.js"), "// stub", "utf8");
    writeFileSync(join(dataDir, "entities-1.0.json.gz"), Buffer.from([0x1f, 0x8b, 0x08]));
    writeFileSync(clientLog, "2026/12/28 00:00:00 [INFO Client 1] Ready\n", "utf8");
    writeFileSync(join(filterDir, "Endgame.filter"), "Show\n", "utf8");
    writeFileSync(join(filterDir, "Uber.filter"), "Hide\n", "utf8");
    const privateNote = "super-private-memory-note-do-not-print-xyz123";
    writeFileSync(memoryPath, JSON.stringify({ schemaVersion: 2, profile: { note: privateNote } }), "utf8");

    const report = await runDoctor({
      checkNetwork: false,
      rootDir: root,
      dataDir,
      nodeVersion: "v24.19.0",
      env: {
        EXILE_MCP_POB_SRC: "__disabled__",
        EXILE_MCP_POB_BUILDS_DIR: join(root, "missing-builds"),
        EXILE_MCP_CLIENT_TXT: clientLog,
        EXILE_MCP_MEMORY_PATH: memoryPath,
        EXILE_MCP_FILTER_DIR: filterDir,
        EXILE_MCP_MAX_BYTES: "1048576",
      },
    });

    expect(report.ok).toBe(true);
    expect(report.checks.find((c) => c.id === "client-log")?.status).toBe("pass");
    expect(report.checks.find((c) => c.id === "player-memory")?.status).toBe("pass");
    const filterCheck = report.checks.find((c) => c.id === "filter-dir");
    expect(filterCheck?.status).toBe("pass");
    expect(filterCheck?.detail).toContain("2 .filter file(s)");
    expect(report.checks.find((c) => c.id === "mcp-max-bytes")?.status).toBe("pass");

    const serialized = JSON.stringify(report) + "\n" + formatDoctorReport(report);
    expect(serialized).not.toContain(privateNote);

    // Corrupt memory JSON and invalid EXILE_MCP_MAX_BYTES trigger fail
    writeFileSync(memoryPath, "{not valid json", "utf8");
    const badReport = await runDoctor({
      checkNetwork: false,
      rootDir: root,
      dataDir,
      nodeVersion: "v24.19.0",
      env: {
        EXILE_MCP_POB_SRC: "__disabled__",
        EXILE_MCP_POB_BUILDS_DIR: join(root, "missing-builds"),
        EXILE_MCP_MEMORY_PATH: memoryPath,
        EXILE_MCP_FILTER_DIR: join(root, "missing-filters"),
        EXILE_MCP_MAX_BYTES: "abc",
      },
    });

    expect(badReport.ok).toBe(false);
    expect(badReport.checks.find((c) => c.id === "player-memory")?.status).toBe("fail");
    expect(badReport.checks.find((c) => c.id === "filter-dir")?.status).toBe("warn");
    expect(badReport.checks.find((c) => c.id === "mcp-max-bytes")?.status).toBe("fail");
  });

  it("handles UTF-8 BOM in player memory and rejects oversized, non-object, and unsupported schemaVersion", async () => {
    const root = makeTempDir();
    const dataDir = join(root, "data");
    const memoryPath = join(root, "memory.json");
    mkdirSync(join(root, "dist", "mcp"), { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "exile-mcp", version: "0.2.0-test" }), "utf8");
    writeFileSync(join(root, "dist", "mcp", "cli.js"), "// stub", "utf8");
    writeFileSync(join(dataDir, "entities-1.0.json.gz"), Buffer.from([0x1f, 0x8b, 0x08]));

    const baseEnv = {
      EXILE_MCP_POB_SRC: "__disabled__",
      EXILE_MCP_POB_BUILDS_DIR: join(root, "missing-builds"),
      EXILE_MCP_MEMORY_PATH: memoryPath,
    };

    // Valid BOM-prefixed schemaVersion 1 passes
    writeFileSync(memoryPath, `\uFEFF${JSON.stringify({ schemaVersion: 1, profile: {} })}`, "utf8");
    const bomReport = await runDoctor({ checkNetwork: false, rootDir: root, dataDir, nodeVersion: "v24.19.0", env: baseEnv });
    expect(bomReport.checks.find((c) => c.id === "player-memory")?.status).toBe("pass");

    // Oversized fails
    writeFileSync(memoryPath, "x".repeat(MAX_MEMORY_FILE_BYTES + 1), "utf8");
    const bigReport = await runDoctor({ checkNetwork: false, rootDir: root, dataDir, nodeVersion: "v24.19.0", env: baseEnv });
    expect(bigReport.checks.find((c) => c.id === "player-memory")?.status).toBe("fail");
    expect(bigReport.checks.find((c) => c.id === "player-memory")?.detail).toContain("byte limit");

    // Non-object fails
    writeFileSync(memoryPath, "[]", "utf8");
    const arrReport = await runDoctor({ checkNetwork: false, rootDir: root, dataDir, nodeVersion: "v24.19.0", env: baseEnv });
    expect(arrReport.checks.find((c) => c.id === "player-memory")?.status).toBe("fail");
    expect(arrReport.checks.find((c) => c.id === "player-memory")?.detail).toContain("shape");

    // Unsupported schemaVersion fails
    writeFileSync(memoryPath, JSON.stringify({ schemaVersion: 99 }), "utf8");
    const verReport = await runDoctor({ checkNetwork: false, rootDir: root, dataDir, nodeVersion: "v24.19.0", env: baseEnv });
    expect(verReport.checks.find((c) => c.id === "player-memory")?.status).toBe("fail");
    expect(verReport.checks.find((c) => c.id === "player-memory")?.detail).toContain("schemaVersion");
  });
});
