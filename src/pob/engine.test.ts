import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EngineError,
  LUAJIT_LUAU_MIN_VERSION,
  NoEngineError,
  POB2_MIN_VERSION,
  POB2_REPO_URL,
  buildEngineLuaCpath,
  checkoutUsesLuauSyntax,
  detectLuauSyntaxFailure,
  engineStatus,
  parseLuajitVersion,
  pobSetupCommand,
  resolveCommand,
  resolveEngine,
  resolvePobSrc,
  runOp,
  searchLuajit,
  shutdownEngine,
} from "./engine.js";

let root = "";

function makeExecutable(dir: string, name: string, body: string, winBody?: string): string {
  if (process.platform === "win32") {
    const fileName = /\.[A-Za-z0-9]+$/.test(name) ? name : `${name}.CMD`;
    const file = join(dir, fileName);
    writeFileSync(file, `@echo off\r\n${winBody ?? body}\r\n`);
    return file;
  }
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return file;
}

function makePobCheckout(dir: string): string {
  mkdirSync(join(dir, "src", "Modules"), { recursive: true });
  writeFileSync(join(dir, "src", "HeadlessWrapper.lua"), "-- stub\n");
  return dir;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "exile-engine-test-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("PoB2 engine setup metadata", () => {
  it("names PoB2 0.27 as the minimum and offers a one-command setup per platform", () => {
    expect(POB2_MIN_VERSION).toBe("0.27.0");
    for (const platform of ["win32", "darwin", "linux"] as const) {
      const cmd = pobSetupCommand(platform);
      expect(cmd).toContain(POB2_REPO_URL);
      expect(cmd).toContain("EXILE_MCP_POB_SRC");
    }
    expect(pobSetupCommand("win32")).toContain("scoop install luajit");
    expect(pobSetupCommand("darwin")).toContain("brew install luajit");
    // Distro LuaJIT packages often predate the 2026-07-20 Luau-syntax backport, so Linux builds LuaJIT from git.
    expect(pobSetupCommand("linux")).toContain("github.com/LuaJIT/LuaJIT");
    expect(pobSetupCommand("linux")).toContain("make -C ~/luajit");
    expect(pobSetupCommand("linux")).not.toContain("apt-get install -y luajit");
  });

  it("pins the minimum LuaJIT build that parses Luau-style PoB2 syntax", () => {
    expect(LUAJIT_LUAU_MIN_VERSION).toBe("2.1.1784535649");
  });

  it("NoEngineError mentions the PoB2 version and setup command, and carries the config stage", () => {
    const err = new NoEngineError("not found");
    expect(err.failureStage).toBe("config");
    expect(err.message).toContain("v0.27.0+");
    expect(err.message).toContain(POB2_REPO_URL);
  });

  it("EngineError carries its failure stage", () => {
    const err = new EngineError("timeout", "timed out");
    expect(err.name).toBe("EngineError");
    expect(err.failureStage).toBe("timeout");
  });
});

describe("resolveEngine", () => {
  it("reports a missing EXILE_MCP_POB_SRC path as a non-checkout", () => {
    const cfg = resolveEngine({ EXILE_MCP_POB_SRC: join(root, "nope"), PATH: "" });
    expect(cfg).toEqual({
      mode: "none",
      reason: `${join(root, "nope")} is not a PathOfBuilding-PoE2 checkout or install`,
    });
  });

  it("trusts an explicit LUAJIT file path even when it does not answer -v (wrapper hosts)", () => {
    const pob = makePobCheckout(join(root, "pob"));
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    // A wrapper host around PoB's own lua51.dll often has no -v flag at all.
    const wrapper = makeExecutable(bin, "luajit-wrapper", "exit 9", "exit /b 9");
    const cfg = resolveEngine({ EXILE_MCP_POB_SRC: pob, LUAJIT: wrapper, PATH: "" });
    expect(cfg.mode).toBe("local");
    if (cfg.mode === "local") {
      expect(cfg.luajit).toBe(wrapper);
      expect(cfg.src).toBe(resolvePobSrc(pob));
    }
  });

  it("resolves a bare LUAJIT command through PATH and trusts it without probing", () => {
    const pob = makePobCheckout(join(root, "pob"));
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    const exe = makeExecutable(bin, "my-luajit", "exit 9", "exit /b 9");
    const cfg = resolveEngine({ EXILE_MCP_POB_SRC: pob, LUAJIT: "my-luajit", PATH: bin });
    expect(cfg.mode).toBe("local");
    if (cfg.mode === "local") expect(cfg.luajit).toBe(exe);
  });

  it("auto-detects a luajit on PATH that answers -v", () => {
    const pob = makePobCheckout(join(root, "pob"));
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    const exe = makeExecutable(bin, "luajit", 'echo "LuaJIT 2.1.0-beta3"', "echo LuaJIT 2.1.0-beta3");
    const cfg = resolveEngine({ EXILE_MCP_POB_SRC: pob, PATH: bin });
    expect(cfg.mode).toBe("local");
    if (cfg.mode === "local") expect(cfg.luajit).toBe(exe);
  });

  it("reports a wrapper host that prints nothing for -v instead of silently skipping it", () => {
    const pob = makePobCheckout(join(root, "pob"));
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    makeExecutable(bin, "luajit", "true", "exit /b 0");
    const cfg = resolveEngine({ EXILE_MCP_POB_SRC: pob, PATH: bin });
    expect(cfg.mode).toBe("none");
    if (cfg.mode === "none") {
      expect(cfg.reason).toContain("`-v` printed nothing");
      expect(cfg.reason).toContain("wrapper host");
      expect(cfg.reason).toContain(`LUAJIT`);
    }
  });

  it("includes the probe stderr snippet when an auto-detected luajit fails -v", () => {
    const pob = makePobCheckout(join(root, "pob"));
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    const exe = makeExecutable(bin, "luajit", 'echo "not luajit" >&2; exit 2', "echo not luajit 1>&2\r\nexit /b 2");
    const search = searchLuajit({ PATH: bin });
    expect(search.luajit).toBeNull();
    expect(search.probeFailures[0]?.reason).toContain("exited 2 without reporting LuaJIT");
    expect(search.probeFailures[0]?.reason).toContain("not luajit");
    const cfg = resolveEngine({ EXILE_MCP_POB_SRC: pob, PATH: bin });
    expect(cfg.mode).toBe("none");
    if (cfg.mode === "none") expect(cfg.reason).toContain(exe);
  });

  it("ignores host Windows fallback paths when env overrides PATH without USERPROFILE/LOCALAPPDATA", () => {
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    const search = searchLuajit({ PATH: bin });
    expect(search.luajit).toBeNull();
    expect(search.probeFailures).toEqual([]);
  });

  it("respects EXILE_MCP_NO_SYSTEM_PROBE=1 even when USERPROFILE is set", () => {
    const bin = join(root, "bin");
    const fakeHome = join(root, "home");
    const scoopShims = join(fakeHome, "scoop", "shims");
    mkdirSync(bin, { recursive: true });
    mkdirSync(scoopShims, { recursive: true });
    makeExecutable(scoopShims, "luajit.exe", 'echo "LuaJIT 2.1.0-beta3"', "echo LuaJIT 2.1.0-beta3");
    const search = searchLuajit({
      PATH: bin,
      USERPROFILE: fakeHome,
      EXILE_MCP_NO_SYSTEM_PROBE: "1",
    });
    expect(search.luajit).toBeNull();
  });

  it("names a missing explicit LUAJIT when no candidate exists", () => {
    const pob = makePobCheckout(join(root, "pob"));
    const missing = join(root, "bin", "luajit.exe");
    const cfg = resolveEngine({ EXILE_MCP_POB_SRC: pob, LUAJIT: missing, PATH: "" });
    expect(cfg.mode).toBe("none");
    if (cfg.mode === "none") expect(cfg.reason).toContain(`LUAJIT=${missing} could not be run: not an existing file or a command on PATH`);
  });
});

describe("PoB2 >=0.24 Luau-style syntax handling", () => {
  it("parses LuaJIT version banners and flags pre-2026-07-20 builds as too old", () => {
    const old = parseLuajitVersion("LuaJIT 2.1.0-beta3 -- Copyright (C) 2005-2017 Mike Pall.");
    expect(old.version).toBe("2.1.0-beta3");
    expect(old.luauSyntax).toBe(false);
    expect(parseLuajitVersion("LuaJIT 2.1.1784360928 -- Copyright (C) 2005-2026 Mike Pall.").luauSyntax).toBe(false);
    expect(parseLuajitVersion("LuaJIT 2.1.1784535649 -- Copyright (C) 2005-2026 Mike Pall.").luauSyntax).toBe(true);
    expect(parseLuajitVersion("LuaJIT 2.1.1784580905 -- Copyright (C) 2005-2026 Mike Pall.").luauSyntax).toBe(true);
    expect(parseLuajitVersion("LuaJIT 2.1.1795877850 -- Copyright (C) 2005-2026 Mike Pall.").luauSyntax).toBe(true);
    expect(parseLuajitVersion("not a lua banner").luauSyntax).toBeNull();
  });

  it("classifies the #102 parse error from LuaJIT stderr", () => {
    const failure = detectLuauSyntaxFailure(
      "luajit: _SimpleGraphic.def.lua:497: PLoadModule() error loading 'Modules/Main.lua': Modules/Main.lua:340: '=' expected near '+'",
    );
    expect(failure).not.toBeNull();
    expect(failure?.feature).toContain("compound assignment");
    expect(failure?.errLine).toContain("Modules/Main.lua:340");
    expect(detectLuauSyntaxFailure("Modules/BuildExportPoE2.lua:153: '=' expected near 'end'")?.feature).toContain("continue");
    expect(detectLuauSyntaxFailure("Modules/Calc.lua:12: unexpected symbol near '?'")?.feature).toContain("optional chaining");
    expect(detectLuauSyntaxFailure("cannot open Modules/Main.lua: No such file or directory")).toBeNull();
  });

  it("detects Luau-style syntax in a PoB2 checkout but not in pre-0.24 Lua", () => {
    const modern = makePobCheckout(join(root, "modern"));
    writeFileSync(join(modern, "src", "Modules", "Main.lua"), "local function f(t)\n  local n = 1\n  n += 2\n  return t?.x\nend\n");
    expect(checkoutUsesLuauSyntax(join(modern, "src"))).toBe(true);

    const old = makePobCheckout(join(root, "old"));
    writeFileSync(join(old, "src", "Modules", "Main.lua"), "local function f(t)\n  local n = t.x or 1\n  return n + 2\nend\n");
    expect(checkoutUsesLuauSyntax(join(old, "src"))).toBe(false);
  });
});

describe.skipIf(process.platform === "win32")("engineStatus / runOp honesty on incompatible LuaJIT", () => {
  afterEach(() => {
    shutdownEngine();
  });

  function modernPobCheckout(dir: string): string {
    const pob = makePobCheckout(dir);
    writeFileSync(join(pob, "src", "Modules", "Main.lua"), "local n = 1\nn += 2\n");
    writeFileSync(join(pob, "src", "GameVersions.lua"), 'treeVersionList = { "1_0" }\n');
    return pob;
  }

  it("doctor-facing engineStatus flags an old LuaJIT against a Luau-syntax checkout as failure_stage syntax", async () => {
    const pob = modernPobCheckout(join(root, "pob"));
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    const luajit = makeExecutable(bin, "luajit", 'echo "LuaJIT 2.1.0-beta3"');
    const env = { EXILE_MCP_POB_SRC: pob, LUAJIT: luajit, PATH: bin };
    const status = await engineStatus(env, fetch, { probe: true });
    expect(status.available).toBe(false);
    expect(status.failureStage).toBe("syntax");
    expect(status.detail).toContain("Luau-style");
    expect(status.detail).toContain(LUAJIT_LUAU_MIN_VERSION);
    expect(status.detail).toContain("2.1.0-beta3");
    expect(status.hint).toContain("NOT usable");
    expect(status.hint).toContain(LUAJIT_LUAU_MIN_VERSION);
  });

  it("keeps an old LuaJIT working for a pre-0.24 checkout without Luau-style syntax", async () => {
    const pob = makePobCheckout(join(root, "pob-old"));
    writeFileSync(join(pob, "src", "Modules", "Main.lua"), "local n = 1\nn = n + 2\n");
    writeFileSync(join(pob, "src", "GameVersions.lua"), 'treeVersionList = { "1_0" }\n');
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    const luajit = makeExecutable(bin, "luajit", 'echo "LuaJIT 2.1.0-beta3"');
    const status = await engineStatus({ EXILE_MCP_POB_SRC: pob, LUAJIT: luajit, PATH: bin }, fetch, { probe: true });
    expect(status.available).toBe(true);
    expect(status.failureStage).toBeUndefined();
  });

  it("probes by loading when the runtime does not answer -v, and accepts a runtime that reaches READY", async () => {
    const pob = modernPobCheckout(join(root, "pob"));
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    const wrapper = makeExecutable(bin, "luajit-wrapper", 'if [ "$1" = "-v" ]; then exit 9; fi\necho READY\nexec sleep 30');
    const status = await engineStatus({ EXILE_MCP_POB_SRC: pob, LUAJIT: wrapper, PATH: bin }, fetch, { probe: true });
    expect(status.available).toBe(true);
  });

  it("keeps the Node event loop alive while probing an unparseable LuaJIT 2.1.ROLLING banner in a one-shot process (#227)", async () => {
    const { execFileSync } = await import("node:child_process");
    const { pathToFileURL } = await import("node:url");
    const pob = modernPobCheckout(join(root, "pob-rolling"));
    const bin = join(root, "bin-rolling");
    mkdirSync(bin, { recursive: true });
    const luajit = makeExecutable(
      bin,
      "luajit",
      'if [ "$1" = "-v" ]; then echo "LuaJIT 2.1.ROLLING -- Copyright (C) 2005-2026 Mike Pall. https://luajit.org/"; exit 0; fi\nsleep 0.25\necho READY\nexec sleep 30',
    );
    const engineUrl = pathToFileURL(join(process.cwd(), "dist", "pob", "engine.js")).href;
    // Run inside a real one-shot Node process with no other active handles:
    // without setRef(l, true) during probeLocalEngine(), Node exits early and rejects with "shutdown".
    const script = `import { engineStatus } from ${JSON.stringify(engineUrl)}; const s = await engineStatus({ EXILE_MCP_POB_SRC: ${JSON.stringify(pob)}, LUAJIT: ${JSON.stringify(luajit)}, PATH: ${JSON.stringify(bin)} }, fetch, { probe: true }); console.log(JSON.stringify(s));`;
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      encoding: "utf8",
      timeout: 15_000,
    });
    const parsed = JSON.parse(out.trim()) as { available: boolean; detail?: string };
    expect(parsed.available).toBe(true);
  });

  it("probes by loading when the runtime does not answer -v, and reports the Luau syntax error when it cannot parse", async () => {
    const pob = modernPobCheckout(join(root, "pob"));
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    const wrapper = makeExecutable(
      bin,
      "luajit-wrapper",
      'if [ "$1" = "-v" ]; then exit 9; fi\necho "luajit: _SimpleGraphic.def.lua:497: PLoadModule() error loading \'Modules/Main.lua\': Modules/Main.lua:340: \'=\' expected near \'+\'" >&2\nexit 1',
    );
    const env = { EXILE_MCP_POB_SRC: pob, LUAJIT: wrapper, PATH: bin };
    const status = await engineStatus(env, fetch, { probe: true });
    expect(status.available).toBe(false);
    expect(status.failureStage).toBe("syntax");
    expect(status.detail).toContain("Main.lua:340");
    expect(status.detail).toContain("Luau-style");
  });

  it("runOp raises an EngineError naming the Luau cause, the fix, and doctor instead of a raw LuaJIT exit", async () => {
    const pob = modernPobCheckout(join(root, "pob"));
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    const luajit = makeExecutable(
      bin,
      "luajit",
      'echo "luajit: _SimpleGraphic.def.lua:497: PLoadModule() error loading \'Modules/Main.lua\': Modules/Main.lua:340: \'=\' expected near \'+\'" >&2\nexit 1',
    );
    let caught: unknown;
    try {
      await runOp("whatif", "<PathOfBuilding/>", {}, { env: { EXILE_MCP_POB_SRC: pob, LUAJIT: luajit, PATH: bin } });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(EngineError);
    const err = caught as EngineError;
    expect(err.failureStage).toBe("syntax");
    expect(err.message).toContain("Luau-style syntax");
    expect(err.message).toContain("Main.lua:340");
    expect(err.message).toContain("doctor reports the engine as NOT usable");
    expect(err.message).toContain(POB2_REPO_URL);
  });
});

describe("buildEngineLuaCpath", () => {
  const runtime = "/opt/PathOfBuilding-PoE2/runtime";

  it("uses only ?.dll with ;; sentinel on win32", () => {
    const cpath = buildEngineLuaCpath(runtime, "win32");
    expect(cpath).toBe(`${join(runtime, "?.dll")};;`);
    expect(cpath).not.toContain("?.so");
  });

  it("uses only ?.so with ;; sentinel on linux and darwin", () => {
    for (const platform of ["linux", "darwin"] as const) {
      const cpath = buildEngineLuaCpath(runtime, platform);
      expect(cpath).toBe(`${join(runtime, "?.so")};;`);
      expect(cpath).not.toContain("?.dll");
    }
  });

  it("preserves existingCpath verbatim and falls back to ;; when blank", () => {
    const inherited = "/opt/homebrew/lib/lua/5.1/?.so";
    expect(buildEngineLuaCpath(runtime, "darwin", inherited)).toBe(`${join(runtime, "?.so")};${inherited}`);
    expect(buildEngineLuaCpath(runtime, "linux", "")).toBe(`${join(runtime, "?.so")};;`);
    expect(buildEngineLuaCpath(runtime, "linux", "   ")).toBe(`${join(runtime, "?.so")};;`);
  });
});

describe.skipIf(process.platform === "win32")("resolveCommand", () => {
  it("finds executables on PATH and returns null for missing ones", () => {
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    const tool = makeExecutable(bin, "luajit", "exit 0");
    expect(resolveCommand("luajit", { PATH: bin })).toBe(tool);
    expect(resolveCommand("missing-tool", { PATH: bin })).toBeNull();
  });
});
