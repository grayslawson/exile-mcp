import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { mockHomedirState } = vi.hoisted(() => ({
  mockHomedirState: { dir: "" },
}));

vi.mock("node:os", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:os")>();
  return {
    ...actual,
    homedir: () => mockHomedirState.dir || actual.homedir(),
  };
});

import { checkPoe2Copy } from "../knowledge/glossary.js";
import { POE2_RULES_MD, resolveClientConfigPath, runInit } from "./init.js";

const BUNDLED_SKILLS = [
  "poe2-anti-hallucination",
  "poe2-build-doctor",
  "poe2-crafting-coach",
  "poe2-economy-regex",
  "poe2-meta-hype-analyst",
] as const;

const PROVENANCE_TAGS = [
  "[PoB calc]",
  "[Live Trade2]",
  "[1.0 game data]",
  "[Community estimate]",
] as const;

describe("POE2_RULES_MD & bundled skills Tool-or-Refuse + Provenance Protocol", () => {
  it("enforces Tool-or-Refuse + Provenance Protocol in POE2_RULES_MD and passes checkPoe2Copy()", () => {
    expect(POE2_RULES_MD).toContain("Tool-or-Refuse + Provenance Protocol");
    expect(POE2_RULES_MD).toContain("poe2_craft_validate");
    expect(POE2_RULES_MD).toContain("poe2_craft_plan");
    expect(POE2_RULES_MD).toContain("poe2_craft_next");
    expect(POE2_RULES_MD).toContain("poe2_whatif");
    expect(POE2_RULES_MD).toContain("poe2_pob_tree_next");
    expect(POE2_RULES_MD).toContain("poe2_trade_upgrade");
    expect(POE2_RULES_MD).toContain("poe2_jewel_recommend");
    expect(POE2_RULES_MD).toContain("poe2_price_item");
    expect(POE2_RULES_MD).toContain("poe2_prices_live");
    expect(POE2_RULES_MD).toContain("unverified — no 1.0 tool data");
    for (const tag of PROVENANCE_TAGS) {
      expect(POE2_RULES_MD).toContain(tag);
    }

    expect(checkPoe2Copy(POE2_RULES_MD)).toEqual({ ok: true, issues: [] });
  });

  it("enforces Tool-or-Refuse + Provenance Protocol across all bundled SKILL.md files", () => {
    const repoRoot = join(import.meta.dirname, "..", "..");
    for (const skill of BUNDLED_SKILLS) {
      const skillPath = join(repoRoot, "skills", skill, "SKILL.md");
      expect(existsSync(skillPath)).toBe(true);
      const content = readFileSync(skillPath, "utf8");
      expect(content).toContain("Tool-or-Refuse + Provenance Protocol");
      expect(content).toContain("unverified — no 1.0 tool data");
      for (const tag of PROVENANCE_TAGS) {
        expect(content).toContain(tag);
      }
      expect(checkPoe2Copy(content)).toEqual({ ok: true, issues: [] });
    }
  });
});

describe("runInit --t3 target", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    mockHomedirState.dir = "";
    for (const d of tempDirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("installs .mcp.json, .agents/poe2-exile-mcp.md, and .agents/skills/* idempotently", () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-t3-local-"));
    tempDirs.push(dir);

    const first = runInit({ dir, t3: true });
    expect(first.targets).toEqual(["t3"]);
    expect(first.skipped).toEqual([]);

    const mcpJsonPath = join(dir, ".mcp.json");
    const rulesPath = join(dir, ".agents", "poe2-exile-mcp.md");
    expect(existsSync(mcpJsonPath)).toBe(true);
    expect(existsSync(rulesPath)).toBe(true);
    expect(readFileSync(rulesPath, "utf8")).toBe(POE2_RULES_MD);

    const mcpJson = JSON.parse(readFileSync(mcpJsonPath, "utf8")) as {
      mcpServers: { "exile-mcp": { command: string; args: string[] } };
    };
    expect(mcpJson.mcpServers["exile-mcp"]).toEqual({
      command: "npx",
      args: ["-y", "exile-mcp@latest"],
    });

    for (const skill of BUNDLED_SKILLS) {
      const installedSkill = join(dir, ".agents", "skills", skill, "SKILL.md");
      expect(existsSync(installedSkill)).toBe(true);
      expect(readFileSync(installedSkill, "utf8")).toContain("Tool-or-Refuse + Provenance Protocol");
    }

    const second = runInit({ dir, t3: true });
    expect(second.written).toHaveLength(0);
    expect(second.unchanged.length).toBe(first.written.length);
  });

  it("installs rules and skills into homedir/.agents when global: true is set", () => {
    const fakeHome = mkdtempSync(join(tmpdir(), "exile-mcp-t3-home-"));
    const projectDir = mkdtempSync(join(tmpdir(), "exile-mcp-t3-proj-"));
    tempDirs.push(fakeHome, projectDir);
    mockHomedirState.dir = fakeHome;

    const res = runInit({ dir: projectDir, t3: true, global: true });
    expect(res.targets).toEqual(["t3"]);
    expect(existsSync(join(projectDir, ".mcp.json"))).toBe(true);
    expect(existsSync(join(fakeHome, ".agents", "poe2-exile-mcp.md"))).toBe(true);
    expect(readFileSync(join(fakeHome, ".agents", "poe2-exile-mcp.md"), "utf8")).toBe(POE2_RULES_MD);

    for (const skill of BUNDLED_SKILLS) {
      const installedSkill = join(fakeHome, ".agents", "skills", skill, "SKILL.md");
      expect(existsSync(installedSkill)).toBe(true);
    }
  });
});

describe("resolveClientConfigPath cross-platform path resolution", () => {
  it("resolves Windows, macOS, and Linux global paths for major IDEs and agents", () => {
    const winEnv = { APPDATA: "C:\\Users\\exile\\AppData\\Roaming" };
    const winHome = "C:\\Users\\exile";
    const macHome = "/Users/exile";
    const linuxHome = "/home/exile";

    expect(
      resolveClientConfigPath("claude-desktop", { global: true, platform: "win32", homeDir: winHome, env: winEnv }),
    ).toBe(join("C:\\Users\\exile\\AppData\\Roaming", "Claude", "claude_desktop_config.json"));
    expect(
      resolveClientConfigPath("claude-desktop", { global: true, platform: "darwin", homeDir: macHome, env: {} }),
    ).toBe(join(macHome, "Library", "Application Support", "Claude", "claude_desktop_config.json"));
    expect(
      resolveClientConfigPath("claude-desktop", { global: true, platform: "linux", homeDir: linuxHome, env: {} }),
    ).toBe(join(linuxHome, ".config", "Claude", "claude_desktop_config.json"));

    expect(
      resolveClientConfigPath("codex", { global: true, platform: "linux", homeDir: linuxHome, env: {} }),
    ).toBe(join(linuxHome, ".codex", "config.toml"));
    expect(
      resolveClientConfigPath("gemini", { global: true, platform: "linux", homeDir: linuxHome, env: {} }),
    ).toBe(join(linuxHome, ".gemini", "settings.json"));
    expect(
      resolveClientConfigPath("antigravity", { global: true, platform: "darwin", homeDir: macHome, env: {} }),
    ).toBe(join(macHome, ".gemini", "antigravity", "mcp_config.json"));

    expect(
      resolveClientConfigPath("zed", { global: true, platform: "linux", homeDir: linuxHome, env: {} }),
    ).toBe(join(linuxHome, ".config", "zed", "settings.json"));
    expect(
      resolveClientConfigPath("zed", { global: true, platform: "darwin", homeDir: macHome, env: {} }),
    ).toBe(join(macHome, ".config", "zed", "settings.json"));
    expect(
      resolveClientConfigPath("zed", { global: true, platform: "win32", homeDir: winHome, env: winEnv }),
    ).toBe(join("C:\\Users\\exile\\AppData\\Roaming", "Zed", "settings.json"));

    expect(
      resolveClientConfigPath("opencode", { global: true, platform: "linux", homeDir: linuxHome, env: {} }),
    ).toBe(join(linuxHome, ".config", "opencode", "opencode.json"));

    expect(
      resolveClientConfigPath("cline", { global: true, platform: "win32", homeDir: winHome, env: winEnv }),
    ).toBe(
      join(
        "C:\\Users\\exile\\AppData\\Roaming",
        "Code",
        "User",
        "globalStorage",
        "saoudrizwan.claude-dev",
        "settings",
        "cline_mcp_settings.json",
      ),
    );
    expect(
      resolveClientConfigPath("roo", { global: true, platform: "darwin", homeDir: macHome, env: {} }),
    ).toBe(
      join(
        macHome,
        "Library",
        "Application Support",
        "Code",
        "User",
        "globalStorage",
        "rooveterinaryinc.roo-cline",
        "settings",
        "mcp_settings.json",
      ),
    );
    expect(
      resolveClientConfigPath("vscode", { global: true, platform: "linux", homeDir: linuxHome, env: {} }),
    ).toBe(join(linuxHome, ".config", "Code", "User", "mcp.json"));
    expect(
      resolveClientConfigPath("windsurf", { global: true, platform: "linux", homeDir: linuxHome, env: {} }),
    ).toBe(join(linuxHome, ".codeium", "windsurf", "mcp_config.json"));
  });
});

describe("runInit expanded targets (gemini, cline, roo, zed) & global merging", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    mockHomedirState.dir = "";
    for (const d of tempDirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("merges gemini, cline, roo, and zed configs non-destructively and idempotently", () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-expanded-"));
    tempDirs.push(dir);

    // Pre-seed Zed settings.json and Gemini settings.json with existing user config
    const zedDir = join(dir, ".zed");
    const geminiDir = join(dir, ".gemini");
    mkdirSync(zedDir, { recursive: true });
    mkdirSync(geminiDir, { recursive: true });
    writeFileSync(
      join(zedDir, "settings.json"),
      JSON.stringify({ theme: "One Dark", context_servers: { existing: { source: "custom", command: "node" } } }, null, 2),
    );
    writeFileSync(
      join(geminiDir, "settings.json"),
      JSON.stringify({ selectedAuthType: "oauth-personal", mcpServers: { other: { command: "uvx", args: ["foo"] } } }, null, 2),
    );

    const first = runInit({ dir, gemini: true, cline: true, roo: true, zed: true });
    expect(first.targets).toEqual(["gemini", "cline", "roo", "zed"]);
    expect(first.skipped).toEqual([]);

    const geminiJson = JSON.parse(readFileSync(join(dir, ".gemini", "settings.json"), "utf8")) as {
      selectedAuthType: string;
      mcpServers: Record<string, unknown>;
    };
    expect(geminiJson.selectedAuthType).toBe("oauth-personal");
    expect(geminiJson.mcpServers.other).toEqual({ command: "uvx", args: ["foo"] });
    expect(geminiJson.mcpServers["exile-mcp"]).toEqual({ command: "npx", args: ["-y", "exile-mcp@latest"] });

    const zedJson = JSON.parse(readFileSync(join(dir, ".zed", "settings.json"), "utf8")) as {
      theme: string;
      context_servers: Record<string, unknown>;
    };
    expect(zedJson.theme).toBe("One Dark");
    expect(zedJson.context_servers.existing).toEqual({ source: "custom", command: "node" });
    expect(zedJson.context_servers["exile-mcp"]).toEqual({
      source: "custom",
      command: "npx",
      args: ["-y", "exile-mcp@latest"],
    });

    const clineJson = JSON.parse(readFileSync(join(dir, ".cline", "mcp_settings.json"), "utf8")) as {
      mcpServers: Record<string, unknown>;
    };
    expect(clineJson.mcpServers["exile-mcp"]).toEqual({ command: "npx", args: ["-y", "exile-mcp@latest"] });
    expect(readFileSync(join(dir, ".clinerules", "poe2-exile-mcp.md"), "utf8")).toBe(POE2_RULES_MD);

    const rooJson = JSON.parse(readFileSync(join(dir, ".roo", "mcp.json"), "utf8")) as {
      mcpServers: Record<string, unknown>;
    };
    expect(rooJson.mcpServers["exile-mcp"]).toEqual({ command: "npx", args: ["-y", "exile-mcp@latest"] });
    expect(readFileSync(join(dir, ".roo", "rules", "poe2-exile-mcp.md"), "utf8")).toBe(POE2_RULES_MD);

    const second = runInit({ dir, gemini: true, cline: true, roo: true, zed: true });
    expect(second.written).toHaveLength(0);
    expect(second.unchanged.length).toBe(first.written.length);
  });

  it("writes global configs to ~/.codex/config.toml, ~/.gemini/settings.json, and ~/.config/opencode/opencode.json", () => {
    const fakeHome = mkdtempSync(join(tmpdir(), "exile-mcp-global-home-"));
    const projectDir = mkdtempSync(join(tmpdir(), "exile-mcp-global-proj-"));
    tempDirs.push(fakeHome, projectDir);
    mockHomedirState.dir = fakeHome;

    const prevXdg = process.env.XDG_CONFIG_HOME;
    delete process.env.XDG_CONFIG_HOME;
    try {
      const res = runInit({ dir: projectDir, codex: true, gemini: true, opencode: true, global: true });
      expect(res.targets).toEqual(["codex", "gemini", "opencode"]);
      expect(existsSync(join(fakeHome, ".codex", "config.toml"))).toBe(true);
      expect(readFileSync(join(fakeHome, ".codex", "config.toml"), "utf8")).toContain("[mcp_servers.exile-mcp]");
      expect(existsSync(join(fakeHome, ".codex", "rules", "poe2-exile-mcp.md"))).toBe(true);
      expect(existsSync(join(fakeHome, ".gemini", "settings.json"))).toBe(true);
      expect(existsSync(join(fakeHome, ".gemini", "poe2-exile-mcp.md"))).toBe(true);
      expect(existsSync(join(fakeHome, ".config", "opencode", "opencode.json"))).toBe(true);
      expect(existsSync(join(fakeHome, ".config", "opencode", "rules", "poe2-exile-mcp.md"))).toBe(true);

      const clineRoo = runInit({ dir: projectDir, cline: true, roo: true, global: true });
      expect(clineRoo.targets).toEqual(["cline", "roo"]);
      expect(existsSync(join(fakeHome, ".clinerules", "poe2-exile-mcp.md"))).toBe(true);
      expect(existsSync(join(fakeHome, ".roo", "rules", "poe2-exile-mcp.md"))).toBe(true);

      const openclawPinned = runInit({ dir: projectDir, openclaw: true, pinVersion: true });
      expect(openclawPinned.targets).toEqual(["openclaw"]);
      const manifest = readFileSync(
        join(projectDir, ".openclaw", "plugins", "exile-mcp", "openclaw.plugin.json"),
        "utf8",
      );
      expect(manifest).not.toContain("exile-mcp@latest");
      expect(manifest).toContain("POE2_LEAGUE");
      expect(manifest).toContain("EXILE_MCP_PORT");
    } finally {
      if (prevXdg !== undefined) process.env.XDG_CONFIG_HOME = prevXdg;
    }
  });

  it("strips UTF-8 BOM in JSON configs, creates a one-time .exile-mcp.bak, and handles Codex TOML comments/inline keys", () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-init-safe-"));
    tempDirs.push(dir);

    // 1. BOM-prefixed .mcp.json parses cleanly and saves one-time .exile-mcp.bak
    const mcpPath = join(dir, ".mcp.json");
    const origMcp = `\uFEFF${JSON.stringify({ mcpServers: { existing: { command: "node" } } }, null, 2)}\n`;
    writeFileSync(mcpPath, origMcp, "utf8");
    const first = runInit({ dir, claude: true });
    expect(first.skipped).toEqual([]);
    const bakPath = `${mcpPath}.exile-mcp.bak`;
    expect(existsSync(bakPath)).toBe(true);
    expect(readFileSync(bakPath, "utf8")).toBe(origMcp);
    const merged = JSON.parse(readFileSync(mcpPath, "utf8")) as { mcpServers: Record<string, unknown> };
    expect(merged.mcpServers.existing).toEqual({ command: "node" });
    expect(merged.mcpServers["exile-mcp"]).toEqual({ command: "npx", args: ["-y", "exile-mcp@latest"] });

    // Re-running with pinVersion updates file but MUST preserve original .exile-mcp.bak
    runInit({ dir, claude: true, pinVersion: true });
    expect(readFileSync(bakPath, "utf8")).toBe(origMcp);

    // 2. Commented [mcp_servers.exile-mcp] in config.toml still appends real block and backs up original
    const codexDir = join(dir, ".codex");
    mkdirSync(codexDir, { recursive: true });
    const tomlPath = join(codexDir, "config.toml");
    const commentedToml = "# [mcp_servers.exile-mcp]\nmodel = \"o3\"\n";
    writeFileSync(tomlPath, commentedToml, "utf8");
    runInit({ dir, codex: true });
    expect(existsSync(`${tomlPath}.exile-mcp.bak`)).toBe(true);
    expect(readFileSync(`${tomlPath}.exile-mcp.bak`, "utf8")).toBe(commentedToml);
    const updatedToml = readFileSync(tomlPath, "utf8");
    expect(updatedToml).toMatch(/^\s*\[mcp_servers\.exile-mcp\]\s*$/m);

    // 3. Inline exile-mcp = under [mcp_servers] is detected and left untouched
    const dir2 = mkdtempSync(join(tmpdir(), "exile-mcp-init-inline-"));
    tempDirs.push(dir2);
    const codexDir2 = join(dir2, ".codex");
    mkdirSync(codexDir2, { recursive: true });
    const tomlPath2 = join(codexDir2, "config.toml");
    const inlineToml = `[mcp_servers]\nexile-mcp = { command = "npx", args = ["-y", "exile-mcp@latest"] }\n`;
    writeFileSync(tomlPath2, inlineToml, "utf8");
    const res2 = runInit({ dir: dir2, codex: true });
    expect(res2.unchanged).toContain(tomlPath2);
    expect(readFileSync(tomlPath2, "utf8")).toBe(inlineToml);
    expect(existsSync(`${tomlPath2}.exile-mcp.bak`)).toBe(false);
  });
});
