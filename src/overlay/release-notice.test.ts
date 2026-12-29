import { afterEach, describe, expect, it, vi } from "vitest";
import * as upgrade from "../mcp/upgrade.js";
import { EXILE_MCP_VERSION } from "../version.js";
import { startOverlayServer, type RunningOverlayServer } from "./server.js";

const activeServers: RunningOverlayServer[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (activeServers.length > 0) {
    const srv = activeServers.pop()!;
    await srv.close();
  }
});

describe("overlay release-channel & weekly/nightly notice", () => {
  it("exposes release_channel, release_schedule, and non-blocking update on GET /api/status", async () => {
    vi.spyOn(upgrade, "readCachedUpdateCheck").mockReturnValue(null);

    const srv = await startOverlayServer({
      port: 0,
      watchClientLog: false,
      clientLogPath: null,
      sessionPersistPath: null,
    });
    activeServers.push(srv);

    const res = await fetch(`${srv.url}/api/status`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;

    const expectedChannel = /-nightly(?:\.|$)/i.test(EXILE_MCP_VERSION) ? "nightly" : "stable";
    expect(body.version).toBe(EXILE_MCP_VERSION);
    expect(body.release_channel).toBe(expectedChannel);
    expect(body.release_schedule).toEqual({
      stable_cadence: "weekly",
      nightly_cadence: "daily (05:00 UTC)",
      summary: "Weekly stable releases (@latest) · Daily opt-in builds (@nightly, 05:00 UTC)",
      switch_to_nightly: "npx -y exile-mcp@nightly",
      switch_to_stable: "npx -y exile-mcp@latest",
    });
    expect(body.update).toBeNull();
  });

  it("maps cached update info into /api/status update field and degrades to null on error", async () => {
    const spy = vi.spyOn(upgrade, "readCachedUpdateCheck").mockReturnValue({
      currentVersion: EXILE_MCP_VERSION,
      latestVersion: "9.9.9",
      updateAvailable: true,
      source: "cache",
      installMethod: "npx",
      upgradeCommand: "npx -y exile-mcp@latest",
      checkedAt: new Date().toISOString(),
    });

    const srv = await startOverlayServer({
      port: 0,
      watchClientLog: false,
      clientLogPath: null,
      sessionPersistPath: null,
    });
    activeServers.push(srv);

    const res1 = await fetch(`${srv.url}/api/status`);
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as Record<string, unknown>;
    expect(body1.update).toEqual({
      update_available: true,
      latest_version: "9.9.9",
      upgrade_command: "npx -y exile-mcp@latest",
    });

    spy.mockImplementation(() => {
      throw new Error("corrupt cache");
    });
    const res2 = await fetch(`${srv.url}/api/status`);
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as Record<string, unknown>;
    expect(body2.update).toBeNull();
  });

  it("serves dismissible release-schedule & nightly notice with localStorage persistence and XSS escaping", async () => {
    const srv = await startOverlayServer({
      port: 0,
      watchClientLog: false,
      clientLogPath: null,
      sessionPersistPath: null,
    });
    activeServers.push(srv);

    const res = await fetch(`${srv.url}/`);
    expect(res.status).toBe(200);
    const html = await res.text();

    expect(html).toContain('id="channelPill"');
    expect(html).toContain('id="releaseNotice"');
    expect(html).toContain('aria-label="Dismiss release notice"');
    expect(html).toContain("exile_mcp_release_notice_dismissed_v1");
    expect(html).toContain("localStorage.getItem(RELEASE_NOTICE_DISMISS_KEY)");
    expect(html).toContain("localStorage.setItem(RELEASE_NOTICE_DISMISS_KEY");
    expect(html).toContain("npx -y exile-mcp@nightly");
    expect(html).toContain("npx -y exile-mcp@latest");
    expect(html).toContain("escapeHtml(nightlyCadence)");
    expect(html).toContain("escapeHtml(stableCadence)");
    expect(html).toContain("escapeHtml(switchToNightly)");
    expect(html).toContain("escapeHtml(switchToStable)");
    expect(html).toContain("escapeHtml(update.latest_version)");
    expect(html).toContain("escapeHtml(update.upgrade_command)");
  });
});
