import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildGitHubIssueUrl,
  GITHUB_ISSUES_NEW_URL,
  sanitizeFeedbackText,
  submitUserFeedback,
} from "./feedback.js";
import { EXILE_MCP_VERSION } from "./server.js";
import { getMonthlyAnonymousId, isTelemetryEnabled, MAX_TELEMETRY_PAYLOAD_BYTES, setTelemetryPreference } from "./telemetry.js";

const tempDirs: string[] = [];

function mkTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  delete process.env.DO_NOT_TRACK;
  delete process.env.EXILE_MCP_TELEMETRY;
  delete process.env.EXILE_MCP_TELEMETRY_URL;
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("poe2_submit_feedback (src/mcp/feedback.ts)", () => {
  it("strictly sanitizes POESESSID, 32-hex cookies, eN... PoB codes, Windows/Unix paths, emails, and tokens", () => {
    const fakePob = "eNrtXWtP20gW_itW8x9AbCdEfGhIjKlMnOpQrStUvWxYz0123456789+/==";
    const rawCookie = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
    const raw = [
      "Cookie: POESESSID=99887766554433221100aabbccddeeff;",
      `Raw session: ${rawCookie}`,
      `PoB: ${fakePob}`,
      "Win path: C:\\Users\\Alice\\Documents\\build.xml and C:/Users/Bob/pob.xml",
      "Unix paths: /Users/charlie/poe2/file.json and /home/dave/.exile-mcp/config.json",
      "Contact: alice.smith@example.com with Bearer secret_token_123456789",
    ].join("\n");

    const cleaned = sanitizeFeedbackText(raw);
    expect(cleaned).not.toContain("99887766554433221100aabbccddeeff");
    expect(cleaned).not.toContain(rawCookie);
    expect(cleaned).not.toContain("eNrtXWtP20gW");
    expect(cleaned).not.toContain("Alice");
    expect(cleaned).not.toContain("Bob");
    expect(cleaned).not.toContain("charlie");
    expect(cleaned).not.toContain("dave");
    expect(cleaned).not.toContain("alice.smith@example.com");
    expect(cleaned).not.toContain("secret_token_123456789");

    expect(cleaned).toContain("[redacted-poesessid]");
    expect(cleaned).toContain("[redacted-hex-token]");
    expect(cleaned).toContain("[redacted-pob-code]");
    expect(cleaned).toContain("[redacted-path]");
    expect(cleaned).toContain("[redacted-email]");
    expect(cleaned).toContain("[redacted-token]");
  });

  it("supports dry_run without network calls and returns sanitized envelope + github_issue_url", async () => {
    const dir = mkTmp("exile-fb-dry-");
    const cfgPath = path.join(dir, "config.json");
    const mockFetch = vi.fn();

    const res = await submitUserFeedback({
      kind: "bug",
      title: "Crash on C:\\Users\\Alice\\build.xml",
      description: "Failed with POESESSID=deadbeef0123456789abcdef01234567 and eNrtXWtP20gW_itW8x9AbCdEfGhIjKlMnOpQrStUvWxYz",
      tool_name: "poe2_pob_audit",
      repro_summary: "Loaded /home/alice/test.xml for user@example.com",
      dry_run: true,
      configPath: cfgPath,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    expect(mockFetch).not.toHaveBeenCalled();
    expect(res.sent).toBe(false);
    expect(res.dryRun).toBe(true);
    expect(res.envelope.schemaVersion).toBe(1);
    expect(res.envelope.kind).toBe("user_feedback");
    expect(res.envelope.exileMcpVersion).toBe(EXILE_MCP_VERSION);
    expect(res.envelope.patch).toBe("1.0.0C");
    expect(res.envelope.payload.feedbackKind).toBe("bug");
    expect(res.envelope.payload.toolName).toBe("poe2_pob_audit");
    expect(res.envelope.payload.platform).toBe(process.platform);

    const envStr = JSON.stringify(res.envelope);
    expect(envStr).not.toContain("Alice");
    expect(envStr).not.toContain("deadbeef0123456789abcdef01234567");
    expect(envStr).not.toContain("eNrtXWtP20gW");
    expect(envStr).not.toContain("user@example.com");

    expect(res.github_issue_url.startsWith(GITHUB_ISSUES_NEW_URL)).toBe(true);
    const parsedUrl = new URL(res.github_issue_url);
    expect(parsedUrl.searchParams.get("labels")).toBe("bug");
    expect(parsedUrl.searchParams.get("title")).toContain("[bug]");
    expect(parsedUrl.searchParams.get("title")).not.toContain("Alice");
    expect(parsedUrl.searchParams.get("body")).toContain("poe2_pob_audit");
    expect(parsedUrl.searchParams.get("body")).not.toContain("deadbeef0123456789abcdef01234567");
    expect(parsedUrl.searchParams.get("body")).not.toContain("user@example.com");
  });

  it("submits live POST even when passive telemetry is disabled and DO_NOT_TRACK=1", async () => {
    const dir = mkTmp("exile-fb-live-");
    const cfgPath = path.join(dir, "config.json");
    setTelemetryPreference(false, { configPath: cfgPath });
    process.env.DO_NOT_TRACK = "1";
    expect(isTelemetryEnabled(cfgPath)).toBe(false);

    const captured: { url: string; body: string; method?: string }[] = [];
    const mockFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      captured.push({ url: String(url), body: String(init?.body ?? ""), method: init?.method });
      return new Response(JSON.stringify({ ok: true, accepted: true }), { status: 202 });
    });

    const res = await submitUserFeedback({
      kind: "feature",
      title: "Add Delirium anoint cost breakdown",
      description: "Show distilled emotion prices alongside recommended anoints.",
      tool_name: "poe2_anoint_plan",
      endpoint: "https://telemetry.example.com/v1/events",
      configPath: cfgPath,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(res.sent).toBe(true);
    expect(res.dryRun).toBe(false);
    expect(res.statusCode).toBe(202);
    expect(res.error).toBeUndefined();
    expect(captured[0]!.url).toBe("https://telemetry.example.com/v1/events");
    expect(captured[0]!.method).toBe("POST");

    const posted = JSON.parse(captured[0]!.body) as {
      schemaVersion: number;
      kind: string;
      patch: string;
      payload: { feedbackKind: string; title: string; toolName?: string };
    };
    expect(posted.schemaVersion).toBe(1);
    expect(posted.kind).toBe("user_feedback");
    expect(posted.patch).toBe("1.0.0C");
    expect(posted.payload.feedbackKind).toBe("feature");
    expect(posted.payload.title).toBe("Add Delirium anoint cost breakdown");
    expect(posted.payload.toolName).toBe("poe2_anoint_plan");

    const parsedUrl = new URL(res.github_issue_url);
    expect(parsedUrl.searchParams.get("labels")).toBe("enhancement");
  });

  it("returns pre-filled github_issue_url fallback when collector is unreachable or returns 5xx", async () => {
    const dir = mkTmp("exile-fb-down-");
    const cfgPath = path.join(dir, "config.json");

    const networkErrFetch = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });

    const errRes = await submitUserFeedback({
      kind: "wrong_data",
      title: "Breach Ring mod weight outdated",
      description: "Added flat fire weight changed in 1.0.",
      endpoint: "https://telemetry.example.com/v1/events",
      configPath: cfgPath,
      fetchImpl: networkErrFetch as unknown as typeof fetch,
    });

    expect(errRes.sent).toBe(false);
    expect(errRes.error).toContain("ECONNREFUSED");
    expect(errRes.github_issue_url.startsWith(GITHUB_ISSUES_NEW_URL)).toBe(true);
    const parsedUrl = new URL(errRes.github_issue_url);
    expect(parsedUrl.searchParams.get("labels")).toBe("bug,wrong-data");
    expect(parsedUrl.searchParams.get("title")).toBe("[wrong_data] Breach Ring mod weight outdated");

    const status503Fetch = vi.fn(async () => new Response("Service Unavailable", { status: 503 }));
    const httpErrRes = await submitUserFeedback({
      kind: "bug",
      title: "Trade search timeout",
      description: "Timed out after 10s.",
      endpoint: "https://telemetry.example.com/v1/events",
      configPath: cfgPath,
      fetchImpl: status503Fetch as unknown as typeof fetch,
    });

    expect(httpErrRes.sent).toBe(false);
    expect(httpErrRes.statusCode).toBe(503);
    expect(httpErrRes.error).toBe("HTTP 503");
    expect(httpErrRes.github_issue_url.startsWith(GITHUB_ISSUES_NEW_URL)).toBe(true);
  });

  it("caps oversized payloads well under MAX_TELEMETRY_PAYLOAD_BYTES (16 KiB)", async () => {
    const dir = mkTmp("exile-fb-cap-");
    const cfgPath = path.join(dir, "config.json");
    const hugeDesc = "🔥".repeat(8_000);
    const hugeRepro = "x".repeat(10_000);

    const res = await submitUserFeedback({
      kind: "bug",
      title: "T".repeat(1_000),
      description: hugeDesc,
      repro_summary: hugeRepro,
      dry_run: true,
      configPath: cfgPath,
    });

    const bytes = Buffer.byteLength(JSON.stringify(res.envelope), "utf8");
    expect(bytes).toBeLessThan(MAX_TELEMETRY_PAYLOAD_BYTES);
    expect(bytes).toBeLessThanOrEqual(12 * 1024);
    expect(res.envelope.payload.title.length).toBeLessThanOrEqual(200);
  });

  it("rejects empty title/description or invalid kind", async () => {
    await expect(
      submitUserFeedback({
        kind: "bug",
        title: "   ",
        description: "Valid description",
        dry_run: true,
      }),
    ).rejects.toThrow(/title/i);

    await expect(
      submitUserFeedback({
        kind: "bug",
        title: "Valid title",
        description: "   ",
        dry_run: true,
      }),
    ).rejects.toThrow(/description/i);

    await expect(
      submitUserFeedback({
        kind: "other" as "bug",
        title: "Valid title",
        description: "Valid description",
        dry_run: true,
      }),
    ).rejects.toThrow(/invalid feedback kind/i);
  });

  it("builds valid GitHub issue URLs with environment metadata", () => {
    const url = buildGitHubIssueUrl({
      kind: "bug",
      title: "Test issue",
      description: "Something broke",
      toolName: "poe2_price_item",
      reproSummary: "Run with Breach Ring",
      version: "0.1.0-alpha.28",
      patch: "1.0.0",
      platform: "win32",
    });
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe(GITHUB_ISSUES_NEW_URL);
    expect(parsed.searchParams.get("body")).toContain("0.1.0-alpha.28");
    expect(parsed.searchParams.get("body")).toContain("Run with Breach Ring");
  });

  it("is accepted by deploy/telemetry/ingest-server.mjs validateEnvelope", async () => {
    const dir = mkTmp("exile-fb-ingest-");
    const cfgPath = path.join(dir, "config.json");
    const dryRes = await submitUserFeedback({
      kind: "bug",
      title: "Comp pricing returns 0 comps on Solar Amulet",
      description: "Live trade query was over-constrained on spirit roll.",
      tool_name: "poe2_price_item",
      repro_summary: "Passed rare Solar Amulet with +50 Spirit",
      dry_run: true,
      configPath: cfgPath,
    });

    const mod = (await import("../../deploy/telemetry/ingest-server.mjs")) as {
      ALLOWED_KINDS: Set<string>;
      validateEnvelope: (raw: unknown) => { ok: boolean; error?: string; record?: { kind: string; payload: Record<string, unknown> } };
    };

    expect(mod.ALLOWED_KINDS.has("user_feedback")).toBe(true);
    const validated = mod.validateEnvelope(dryRes.envelope);
    expect(validated.ok).toBe(true);
    expect(validated.record?.kind).toBe("user_feedback");
    expect(validated.record?.payload.feedbackKind).toBe("bug");
    expect(validated.record?.payload.title).toBe("Comp pricing returns 0 comps on Solar Amulet");

    const rejected = mod.validateEnvelope({ ...dryRes.envelope, kind: "arbitrary_unknown_kind" });
    expect(rejected.ok).toBe(false);
  });

  it("hashes persisted installId via getMonthlyAnonymousId and never transmits raw installId", async () => {
    const dir = mkTmp("exile-fb-hash-");
    const cfgPath = path.join(dir, "config.json");
    const { config } = setTelemetryPreference(true, { configPath: cfgPath });
    expect(config.installId).toBeDefined();

    const res = await submitUserFeedback({
      kind: "bug",
      title: "Hash installId check",
      description: "Verify raw installId is never sent.",
      dry_run: true,
      configPath: cfgPath,
    });

    expect(res.envelope.installId).toBe(getMonthlyAnonymousId(config.installId!));
    expect(res.envelope.installId).not.toBe(config.installId);
    expect(JSON.stringify(res.envelope)).not.toContain(config.installId!);
    expect(res.envelope.installId).toMatch(/^[a-f0-9]{64}$/);
  });

  it("uses a process-stable hashed installId when no config.json exists", async () => {
    const dir = mkTmp("exile-fb-ephemeral-");
    const cfgPath = path.join(dir, "nonexistent-config.json");

    const r1 = await submitUserFeedback({
      kind: "bug",
      title: "First report",
      description: "No config yet.",
      dry_run: true,
      configPath: cfgPath,
    });
    const r2 = await submitUserFeedback({
      kind: "feature",
      title: "Second report",
      description: "Still no config.",
      dry_run: true,
      configPath: cfgPath,
    });

    expect(r1.envelope.installId).toMatch(/^[a-f0-9]{64}$/);
    expect(r1.envelope.installId).toBe(r2.envelope.installId);
  });
});
