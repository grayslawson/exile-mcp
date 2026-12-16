import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
import { POE2_RULES_MD, runInit } from "./init.js";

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
