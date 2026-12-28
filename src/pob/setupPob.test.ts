import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseCliArgs } from "../mcp/cli.js";
import {
  LUAJIT_LUAU_MIN_VERSION,
  POB2_REPO_URL,
  findPobSrc,
  parseLuajitVersion,
  resolvePobSrc,
  type EngineStatus,
} from "./engine.js";
import {
  LUAJIT_REPO_URL,
  formatSetupPobResult,
  runSetupPob,
  type CommandRunResult,
} from "./setupPob.js";

const tempDirs: string[] = [];
function makeTempDir(prefix = "exile-setup-pob-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const OK_RES: CommandRunResult = { ok: true, exitCode: 0, stdout: "", stderr: "" };
const READY_ENGINE: EngineStatus = {
  available: true,
  mode: "local",
  detail: "/usr/local/bin/luajit + /home/user/.exile-mcp/pob2/src",
  luajitVersion: "2.1.1784580905",
};
const NONE_ENGINE: EngineStatus = {
  available: false,
  mode: "none",
  detail: "EXILE_MCP_POB_SRC is not set and no PoB install was found",
  hint: "Run setup-pob",
};

describe("runSetupPob", () => {
  it("reports already_configured and runs zero commands when valid PoB2 + compatible LuaJIT exist", async () => {
    const calls: string[][] = [];
    const res = await runSetupPob({
      platform: "linux",
      homeDir: "/fake/home",
      env: {},
      checkEngineStatus: async () => READY_ENGINE,
      findCmd: () => "/usr/local/bin/luajit",
      getLuajitVersion: () => parseLuajitVersion("LuaJIT 2.1.1784580905"),
      runner: (cmd, args) => {
        calls.push([cmd, ...args]);
        return OK_RES;
      },
    });

    expect(res.status).toBe("already_configured");
    expect(calls).toEqual([]);
    expect(res.steps[0]?.status).toBe("skipped");
    expect(formatSetupPobResult(res).join("\n")).toContain("already configured");
  });

  it("supports --dry-run across win32, darwin, and linux without executing commands", async () => {
    for (const platform of ["win32", "darwin", "linux"] as const) {
      const calls: string[][] = [];
      const res = await runSetupPob({
        platform,
        dryRun: true,
        homeDir: "/fake/home",
        env: {},
        exists: () => false,
        resolveSrc: () => null,
        checkEngineStatus: async () => NONE_ENGINE,
        findCmd: (cmd) => `/bin/${cmd}`,
        getLuajitVersion: () => null,
        runner: (cmd, args) => {
          calls.push([cmd, ...args]);
          return OK_RES;
        },
      });

      expect(res.status).toBe("dry_run");
      expect(res.dryRun).toBe(true);
      expect(calls).toEqual([]);
      expect(res.steps.some((s) => s.status === "planned")).toBe(true);
      expect(res.steps.some((s) => s.command?.includes(POB2_REPO_URL))).toBe(true);
      if (platform === "win32") {
        expect(res.steps.some((s) => s.command === "scoop install luajit")).toBe(true);
      } else if (platform === "darwin") {
        expect(res.steps.some((s) => s.command === "brew install luajit luarocks")).toBe(true);
        expect(res.steps.some((s) => s.command === "luarocks install luautf8")).toBe(true);
      } else {
        expect(res.steps.some((s) => s.command?.includes(LUAJIT_REPO_URL))).toBe(true);
        expect(res.steps.some((s) => s.command?.includes("make -C"))).toBe(true);
        expect(res.steps.every((s) => !s.command?.includes("sudo"))).toBe(true);
      }
    }
  });

  it("Windows: clones PoB2 and runs scoop update luajit when existing LuaJIT is too old", async () => {
    const calls: string[][] = [];
    let engineChecks = 0;
    let verChecks = 0;
    const res = await runSetupPob({
      platform: "win32",
      homeDir: "C:\\Users\\Exile",
      env: {},
      exists: () => false,
      resolveSrc: () => null,
      findCmd: (cmd) => {
        if (cmd === "git") return "C:\\Git\\git.exe";
        if (cmd === "scoop") return "C:\\Users\\Exile\\scoop\\shims\\scoop.cmd";
        if (cmd === "luajit") return "C:\\Users\\Exile\\scoop\\shims\\luajit.exe";
        return null;
      },
      getLuajitVersion: () => {
        verChecks++;
        return verChecks === 1
          ? parseLuajitVersion("LuaJIT 2.1.0-beta3")
          : parseLuajitVersion(`LuaJIT ${LUAJIT_LUAU_MIN_VERSION}`);
      },
      checkEngineStatus: async () => {
        engineChecks++;
        return engineChecks === 1 ? NONE_ENGINE : READY_ENGINE;
      },
      runner: (cmd, args) => {
        calls.push([cmd, ...args]);
        return OK_RES;
      },
    });

    expect(res.status).toBe("configured");
    expect(calls[0]).toEqual([
      "C:\\Git\\git.exe",
      "clone",
      "--depth",
      "1",
      POB2_REPO_URL,
      join("C:\\Users\\Exile", ".exile-mcp", "pob2"),
    ]);
    expect(calls[1]).toEqual(["C:\\Users\\Exile\\scoop\\shims\\scoop.cmd", "update", "luajit"]);
  });

  it("Windows: provides actionable Scoop install hint when scoop is missing", async () => {
    const res = await runSetupPob({
      platform: "win32",
      homeDir: "C:\\Users\\Exile",
      env: {},
      exists: () => false,
      resolveSrc: () => null,
      findCmd: (cmd) => (cmd === "git" ? "git" : null),
      getLuajitVersion: () => null,
      checkEngineStatus: async () => NONE_ENGINE,
      runner: () => OK_RES,
    });

    expect(res.status).toBe("partial");
    expect(res.nextSteps.some((n) => /scoop/i.test(n) && /get\.scoop\.sh/.test(n))).toBe(true);
    expect(res.steps.find((s) => s.id === "luajit-install")?.status).toBe("failed");
  });

  it("macOS: installs luajit + luarocks via brew and luautf8 via luarocks", async () => {
    const calls: string[][] = [];
    let checks = 0;
    let brewRan = false;
    const res = await runSetupPob({
      platform: "darwin",
      homeDir: "/Users/exile",
      env: {},
      exists: () => false,
      resolveSrc: () => null,
      findCmd: (cmd) => {
        if (cmd === "luajit" && !brewRan) return null;
        return `/opt/homebrew/bin/${cmd}`;
      },
      getLuajitVersion: () => parseLuajitVersion(`LuaJIT ${LUAJIT_LUAU_MIN_VERSION}`),
      checkEngineStatus: async () => {
        checks++;
        return checks === 1 ? NONE_ENGINE : READY_ENGINE;
      },
      runner: (cmd, args) => {
        calls.push([cmd, ...args]);
        if (cmd.endsWith("brew")) brewRan = true;
        return OK_RES;
      },
    });

    expect(res.status).toBe("configured");
    expect(calls).toEqual([
      ["/opt/homebrew/bin/git", "clone", "--depth", "1", POB2_REPO_URL, join("/Users/exile", ".exile-mcp", "pob2")],
      ["/opt/homebrew/bin/brew", "install", "luajit", "luarocks"],
      ["/opt/homebrew/bin/luarocks", "install", "luautf8"],
    ]);
  });

  it("Linux: builds LuaJIT from source into ~/.local/bin/luajit without sudo and notes luautf8", async () => {
    const calls: string[][] = [];
    const createdDirs: string[] = [];
    const copied: Array<[string, string]> = [];
    const chmods: Array<[string, number]> = [];
    let checks = 0;

    const home = "/home/exile";
    const res = await runSetupPob({
      platform: "linux",
      homeDir: home,
      env: {},
      exists: () => false,
      resolveSrc: () => null,
      findCmd: (cmd) => (cmd === "git" || cmd === "make" ? `/usr/bin/${cmd}` : null),
      mkdir: (p) => createdDirs.push(p),
      copyFile: (src, dst) => copied.push([src, dst]),
      chmod: (p, mode) => chmods.push([p, mode]),
      getLuajitVersion: () => parseLuajitVersion(`LuaJIT ${LUAJIT_LUAU_MIN_VERSION}`),
      checkEngineStatus: async () => {
        checks++;
        return checks === 1 ? NONE_ENGINE : READY_ENGINE;
      },
      runner: (cmd, args) => {
        calls.push([cmd, ...args]);
        return OK_RES;
      },
    });

    expect(res.status).toBe("configured");
    expect(calls).toEqual([
      ["/usr/bin/git", "clone", "--depth", "1", POB2_REPO_URL, join(home, ".exile-mcp", "pob2")],
      ["/usr/bin/git", "clone", "--depth", "1", LUAJIT_REPO_URL, join(home, ".exile-mcp", "luajit-src")],
      ["/usr/bin/make", "-C", join(home, ".exile-mcp", "luajit-src"), "-j4"],
    ]);
    expect(createdDirs).toContain(join(home, ".local", "bin"));
    expect(copied).toEqual([
      [join(home, ".exile-mcp", "luajit-src", "src", "luajit"), join(home, ".local", "bin", "luajit")],
    ]);
    expect(chmods).toEqual([[join(home, ".local", "bin", "luajit"), 0o755]]);
    expect(res.warnings.some((w) => /luautf8/.test(w))).toBe(true);
    expect(res.luajitPath).toBe(join(home, ".local", "bin", "luajit"));
  });

  it("updates an existing git checkout with --ff-only when --force is set", async () => {
    const calls: string[][] = [];
    const customDir = "/custom/pob2";
    const res = await runSetupPob({
      platform: "linux",
      dir: customDir,
      force: true,
      homeDir: "/home/exile",
      env: {},
      exists: (p) => p === join(customDir, ".git"),
      resolveSrc: (p) => (p === customDir ? join(customDir, "src") : null),
      findCmd: (cmd) => (cmd === "git" ? "/usr/bin/git" : null),
      getLuajitVersion: () => null,
      checkEngineStatus: async () => NONE_ENGINE,
      runner: (cmd, args) => {
        calls.push([cmd, ...args]);
        return OK_RES;
      },
    });

    expect(calls[0]).toEqual(["/usr/bin/git", "-C", customDir, "pull", "--ff-only"]);
    expect(res.steps[0]?.status).toBe("ok");
  });

  it("returns clear fallback error when git is missing", async () => {
    const res = await runSetupPob({
      platform: "linux",
      homeDir: "/home/exile",
      env: {},
      exists: () => false,
      resolveSrc: () => null,
      findCmd: () => null,
      getLuajitVersion: () => null,
      checkEngineStatus: async () => NONE_ENGINE,
    });

    expect(res.status).toBe("failed");
    expect(res.steps[0]?.detail).toMatch(/git.*not found/i);
    expect(res.nextSteps.some((n) => /git/i.test(n))).toBe(true);
  });
});

describe("engine auto-detection for ~/.exile-mcp/pob2", () => {
  it("finds a PoB2 checkout placed at ~/.exile-mcp/pob2 with zero EXILE_MCP_POB_SRC env var", () => {
    const fakeHome = makeTempDir();
    const pobDir = join(fakeHome, ".exile-mcp", "pob2");
    mkdirSync(join(pobDir, "src", "Modules"), { recursive: true });
    writeFileSync(join(pobDir, "src", "HeadlessWrapper.lua"), "-- stub\n", "utf8");

    const env =
      process.platform === "win32"
        ? { USERPROFILE: fakeHome, PATH: "" }
        : { HOME: fakeHome, PATH: "" };
    expect(findPobSrc(env)).toBe(resolvePobSrc(pobDir));
    expect(findPobSrc({ ...env, EXILE_MCP_NO_SYSTEM_PROBE: "1" })).toBeNull();
  });
});

describe("CLI flag parsing for setup-pob and init --with-pob", () => {
  it("parses setup-pob flags and init --with-pob as booleans", () => {
    const parsedSetup = parseCliArgs(["setup-pob", "--dry-run", "--force", "--json", "--dir", "/tmp/pob2"]);
    expect(parsedSetup.positionals).toEqual(["setup-pob"]);
    expect(parsedSetup.flags.get("dry-run")).toBe(true);
    expect(parsedSetup.flags.get("force")).toBe(true);
    expect(parsedSetup.flags.get("json")).toBe(true);
    expect(parsedSetup.flags.get("dir")).toBe("/tmp/pob2");

    const parsedInit = parseCliArgs(["init", "--with-pob", "--claude", "extra"]);
    expect(parsedInit.flags.get("with-pob")).toBe(true);
    expect(parsedInit.flags.get("claude")).toBe(true);
    expect(parsedInit.positionals).toEqual(["init", "extra"]);
  });
});
