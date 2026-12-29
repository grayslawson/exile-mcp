import { afterEach, describe, expect, it, vi } from "vitest";
import { getReleaseChannelInfo, parseCliArgs, resolveUpgradeTargetTag, runCli } from "./cli.js";
import { EXILE_MCP_VERSION } from "./server.js";

describe("CLI release channel helpers", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns stable channel metadata for stable versions", () => {
    expect(getReleaseChannelInfo("1.0.0")).toEqual({
      current: "stable",
      distTag: "latest",
      stableCadence: "weekly",
      nightlyCadence: "daily (05:00 UTC)",
      summary: "Weekly stable releases (@latest) · Daily opt-in builds (@nightly, 05:00 UTC)",
      switchToNightly: "npx -y exile-mcp@nightly",
      switchToStable: "npx -y exile-mcp@latest",
    });
  });

  it("returns nightly channel metadata for nightly versions", () => {
    expect(getReleaseChannelInfo("1.1.0-nightly.20261229")).toEqual({
      current: "nightly",
      distTag: "nightly",
      stableCadence: "weekly",
      nightlyCadence: "daily (05:00 UTC)",
      summary: "Weekly stable releases (@latest) · Daily opt-in builds (@nightly, 05:00 UTC)",
      switchToNightly: "npx -y exile-mcp@nightly",
      switchToStable: "npx -y exile-mcp@latest",
    });
  });

  it("resolves upgrade target tag from flags and current version", () => {
    // Stable version defaults to latest
    expect(resolveUpgradeTargetTag([], "1.0.0")).toBe("latest");
    expect(resolveUpgradeTargetTag(["upgrade"], "1.0.0")).toBe("latest");
    expect(resolveUpgradeTargetTag(["--nightly"], "1.0.0")).toBe("nightly");
    expect(resolveUpgradeTargetTag(["--stable"], "1.0.0")).toBe("latest");

    // Nightly version stays on nightly by default unless --stable is passed
    expect(resolveUpgradeTargetTag([], "1.1.0-nightly.20261229")).toBe("nightly");
    expect(resolveUpgradeTargetTag(["upgrade"], "1.1.0-nightly.20261229")).toBe("nightly");
    expect(resolveUpgradeTargetTag(["--nightly"], "1.1.0-nightly.20261229")).toBe("nightly");
    expect(resolveUpgradeTargetTag(["--stable"], "1.1.0-nightly.20261229")).toBe("latest");

    // Last explicit flag wins; stop parsing after --
    expect(resolveUpgradeTargetTag(["--nightly", "--stable"], "1.0.0")).toBe("latest");
    expect(resolveUpgradeTargetTag(["--stable", "--nightly"], "1.1.0-nightly.20261229")).toBe("nightly");
    expect(resolveUpgradeTargetTag(["--", "--nightly"], "1.0.0")).toBe("latest");
  });

  it("treats --nightly and --stable as boolean flags", () => {
    const parsed = parseCliArgs(["upgrade", "--nightly", "extra"]);
    expect(parsed.flags.get("nightly")).toBe(true);
    expect(parsed.positionals).toEqual(["upgrade", "extra"]);

    const parsedStable = parseCliArgs(["upgrade", "--stable", "extra"]);
    expect(parsedStable.flags.get("stable")).toBe(true);
    expect(parsedStable.positionals).toEqual(["upgrade", "extra"]);
  });

  it("includes releaseChannel in doctor --json output", async () => {
    const chunks: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      chunks.push(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
      return true;
    });

    await runCli(["doctor", "--json"]);
    const report = JSON.parse(chunks.join("")) as { version: string; releaseChannel: unknown };
    expect(report.version).toBe(EXILE_MCP_VERSION);
    expect(report.releaseChannel).toEqual(getReleaseChannelInfo(EXILE_MCP_VERSION));
  });

  it("documents [--nightly|--stable] in upgrade help text", async () => {
    const chunks: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      chunks.push(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
      return true;
    });

    const exitCode = await runCli(["--help"]);
    expect(exitCode).toBe(0);
    expect(chunks.join("")).toContain("exile-mcp upgrade [--nightly|--stable] [--check] [--refresh-skills] [--json]");
  });
});
