import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildEngineLuaCpath,
  EngineError,
  NoEngineError,
  POB2_MIN_VERSION,
  POB2_REPO_URL,
  pobSetupCommand,
  resolveCommand,
  resolveEngine,
  resolvePobSrc,
  searchLuajit,
} from "./engine.js";

let root = "";

function makeExecutable(dir: string, name: string, body: string): string {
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
    expect(pobSetupCommand("linux")).toContain("apt-get install -y luajit");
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
    const wrapper = makeExecutable(bin, "luajit-wrapper", "exit 9");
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
    makeExecutable(bin, "my-luajit", "exit 9");
    const cfg = resolveEngine({ EXILE_MCP_POB_SRC: pob, LUAJIT: "my-luajit", PATH: bin });
    expect(cfg.mode).toBe("local");
    if (cfg.mode === "local") expect(cfg.luajit).toBe(join(bin, "my-luajit"));
  });

  it("auto-detects a luajit on PATH that answers -v", () => {
    const pob = makePobCheckout(join(root, "pob"));
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    makeExecutable(bin, "luajit", 'echo "LuaJIT 2.1.0-beta3"');
    const cfg = resolveEngine({ EXILE_MCP_POB_SRC: pob, PATH: bin });
    expect(cfg.mode).toBe("local");
    if (cfg.mode === "local") expect(cfg.luajit).toBe(join(bin, "luajit"));
  });

  it("reports a wrapper host that prints nothing for -v instead of silently skipping it", () => {
    const pob = makePobCheckout(join(root, "pob"));
    const bin = join(root, "bin");
    mkdirSync(bin, { recursive: true });
    makeExecutable(bin, "luajit", "true");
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
    makeExecutable(bin, "luajit", 'echo "not luajit" >&2; exit 2');
    const search = searchLuajit({ PATH: bin });
    expect(search.luajit).toBeNull();
    expect(search.probeFailures[0]?.reason).toContain("exited 2 without reporting LuaJIT");
    expect(search.probeFailures[0]?.reason).toContain("not luajit");
    const cfg = resolveEngine({ EXILE_MCP_POB_SRC: pob, PATH: bin });
    expect(cfg.mode).toBe("none");
    if (cfg.mode === "none") expect(cfg.reason).toContain(join(bin, "luajit"));
  });

  it("names a missing explicit LUAJIT when no candidate exists", () => {
    const pob = makePobCheckout(join(root, "pob"));
    const missing = join(root, "bin", "luajit.exe");
    const cfg = resolveEngine({ EXILE_MCP_POB_SRC: pob, LUAJIT: missing, PATH: "" });
    expect(cfg.mode).toBe("none");
    if (cfg.mode === "none") expect(cfg.reason).toContain(`LUAJIT=${missing} could not be run: not an existing file or a command on PATH`);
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
