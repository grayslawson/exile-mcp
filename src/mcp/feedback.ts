import { assertSafePublicUrl } from "../meta/creators.js";
import { formatUserAgent } from "../net/userAgent.js";
import { DEFAULT_GAME_PATCH } from "../data/vintage.js";
import { EXILE_MCP_VERSION } from "../version.js";
import {
  getMonthlyAnonymousId,
  getProcessInstallId,
  isInternalTelemetry,
  loadUserConfig,
  MAX_TELEMETRY_PAYLOAD_BYTES,
  resolveTelemetryEndpoint,
  sanitizeTelemetryString,
} from "./telemetry.js";

export const GITHUB_ISSUES_NEW_URL = "https://github.com/grayslawson/exile-mcp/issues/new";
const FEEDBACK_TIMEOUT_MS = 3_000;
const FEEDBACK_PATCH = DEFAULT_GAME_PATCH;
const MAX_TITLE_CHARS = 200;
const MAX_DESCRIPTION_CHARS = 4_000;
const MAX_REPRO_CHARS = 2_000;
const MAX_TOOL_NAME_CHARS = 80;
const MAX_GITHUB_BODY_CHARS = 2_000;
// Keep serialized JSON envelope comfortably below the 16 KiB collector hard cap.
const SAFE_FEEDBACK_PAYLOAD_BYTES = 12 * 1024;

export type FeedbackKind = "bug" | "feature" | "wrong_data";

export interface UserFeedbackInput {
  kind: FeedbackKind;
  title: string;
  description: string;
  tool_name?: string;
  repro_summary?: string;
  dry_run?: boolean;
  endpoint?: string;
  fetchImpl?: typeof fetch;
  configPath?: string;
}

export interface UserFeedbackPayload {
  feedbackKind: FeedbackKind;
  title: string;
  description: string;
  toolName?: string;
  reproSummary?: string;
  platform: NodeJS.Platform;
}

export interface UserFeedbackEnvelope {
  schemaVersion: 1;
  kind: "user_feedback";
  timestamp: string;
  installId: string;
  exileMcpVersion: string;
  patch: string;
  /** Present (true) only when EXILE_MCP_TELEMETRY_INTERNAL=1 (owner/dev traffic). */
  internal?: true;
  payload: UserFeedbackPayload;
}

export interface UserFeedbackResult {
  sent: boolean;
  dryRun: boolean;
  endpoint: string;
  statusCode?: number;
  error?: string;
  github_issue_url: string;
  envelope: UserFeedbackEnvelope;
}

const VALID_FEEDBACK_KINDS = new Set<FeedbackKind>(["bug", "feature", "wrong_data"]);

/**
 * Strictly scrubs secrets, session cookies, PoB export codes, local home paths,
 * emails, and auth tokens from user-provided feedback strings before transmission
 * or inclusion in a fallback GitHub issue URL.
 */
export function sanitizeFeedbackText(raw: string, maxLen = MAX_DESCRIPTION_CHARS): string {
  const preScrubbed = raw
    // Strip explicit POESESSID cookie assignments
    .replace(/\bPOESESSID\s*=\s*["']?[^\s"'`;,&]+["']?/gi, "[redacted-poesessid]")
    // Strip Path of Building base64-zlib export codes (eN...)
    .replace(/(?<![A-Za-z0-9+/_-])eN[A-Za-z0-9+/_-]{16,}={0,2}/g, "[redacted-pob-code]")
    // Strip bare 32+ hex session cookies / tokens (does not match hyphenated UUIDs)
    .replace(/\b[a-f0-9]{32,}\b/gi, "[redacted-hex-token]")
    // Strip Windows paths (both backslash and forward-slash) and Unix home paths
    .replace(/(?:\/(?:home|Users)\/[^\s"'`<>]+)|(?:[A-Za-z]:[\\/][^\s"'`<>]+)/g, "[redacted-path]");

  return sanitizeTelemetryString(preScrubbed, maxLen).trim();
}

function labelsForFeedbackKind(kind: FeedbackKind): string {
  switch (kind) {
    case "bug":
      return "bug";
    case "feature":
      return "enhancement";
    case "wrong_data":
      return "bug,wrong-data";
  }
}

export function buildGitHubIssueUrl(opts: {
  kind: FeedbackKind;
  title: string;
  description: string;
  toolName?: string;
  reproSummary?: string;
  version: string;
  patch: string;
  platform: string;
}): string {
  const issueTitle = `[${opts.kind}] ${opts.title}`.slice(0, 240);

  const sections: string[] = [
    "### Description",
    opts.description,
  ];
  if (opts.toolName) {
    sections.push("", "### Tool", `\`${opts.toolName}\``);
  }
  if (opts.reproSummary) {
    sections.push("", "### Reproduction Summary", opts.reproSummary);
  }
  sections.push(
    "",
    "### Environment",
    `- exile-mcp: \`${opts.version}\``,
    `- PoE2 patch: \`${opts.patch}\``,
    `- Platform: \`${opts.platform}\``,
  );

  const body = sections.join("\n").slice(0, MAX_GITHUB_BODY_CHARS);
  const url = new URL(GITHUB_ISSUES_NEW_URL);
  url.searchParams.set("title", issueTitle);
  url.searchParams.set("body", body);
  url.searchParams.set("labels", labelsForFeedbackKind(opts.kind));
  return url.toString();
}

function enforceEnvelopeByteCap(envelope: UserFeedbackEnvelope): string {
  let serialized = JSON.stringify(envelope);
  if (Buffer.byteLength(serialized, "utf8") <= SAFE_FEEDBACK_PAYLOAD_BYTES) {
    return serialized;
  }

  // Progressively trim reproSummary then description if multi-byte UTF-8 pushed past cap.
  if (envelope.payload.reproSummary && envelope.payload.reproSummary.length > 500) {
    envelope.payload.reproSummary = envelope.payload.reproSummary.slice(0, 500);
    serialized = JSON.stringify(envelope);
  }
  while (
    Buffer.byteLength(serialized, "utf8") > SAFE_FEEDBACK_PAYLOAD_BYTES &&
    envelope.payload.description.length > 200
  ) {
    envelope.payload.description = envelope.payload.description.slice(
      0,
      Math.max(200, Math.floor(envelope.payload.description.length * 0.7)),
    );
    serialized = JSON.stringify(envelope);
  }
  while (
    Buffer.byteLength(serialized, "utf8") > SAFE_FEEDBACK_PAYLOAD_BYTES &&
    envelope.payload.reproSummary &&
    envelope.payload.reproSummary.length > 100
  ) {
    envelope.payload.reproSummary = envelope.payload.reproSummary.slice(
      0,
      Math.max(100, Math.floor(envelope.payload.reproSummary.length * 0.7)),
    );
    serialized = JSON.stringify(envelope);
  }
  return serialized;
}

/**
 * Explicit user-triggered bug report / feature request / wrong-data feedback submission.
 * Works even when passive opt-in telemetry is disabled, strictly scrubs PII/secrets,
 * and always returns a pre-filled GitHub issue URL as an instant fallback.
 */
export async function submitUserFeedback(input: UserFeedbackInput): Promise<UserFeedbackResult> {
  if (!VALID_FEEDBACK_KINDS.has(input.kind)) {
    throw new Error(`Invalid feedback kind "${String(input.kind)}" (expected "bug" | "feature" | "wrong_data")`);
  }

  const title = sanitizeFeedbackText(input.title ?? "", MAX_TITLE_CHARS);
  const description = sanitizeFeedbackText(input.description ?? "", MAX_DESCRIPTION_CHARS);
  if (!title) {
    throw new Error("Feedback title is required");
  }
  if (!description) {
    throw new Error("Feedback description is required");
  }

  const toolName = input.tool_name?.trim()
    ? sanitizeFeedbackText(input.tool_name, MAX_TOOL_NAME_CHARS)
    : undefined;
  const reproSummary = input.repro_summary?.trim()
    ? sanitizeFeedbackText(input.repro_summary, MAX_REPRO_CHARS)
    : undefined;

  const cfg = loadUserConfig(input.configPath);
  const rawInstallId = cfg.installId || getProcessInstallId();
  const installId = getMonthlyAnonymousId(rawInstallId);
  const version = EXILE_MCP_VERSION;
  const platform = process.platform;

  const envelope: UserFeedbackEnvelope = {
    schemaVersion: 1,
    kind: "user_feedback",
    timestamp: new Date().toISOString(),
    installId,
    exileMcpVersion: version,
    patch: FEEDBACK_PATCH,
    ...(isInternalTelemetry() ? { internal: true as const } : {}),
    payload: {
      feedbackKind: input.kind,
      title,
      description,
      ...(toolName ? { toolName } : {}),
      ...(reproSummary ? { reproSummary } : {}),
      platform,
    },
  };

  const body = enforceEnvelopeByteCap(envelope);
  const github_issue_url = buildGitHubIssueUrl({
    kind: input.kind,
    title: envelope.payload.title,
    description: envelope.payload.description,
    toolName: envelope.payload.toolName,
    reproSummary: envelope.payload.reproSummary,
    version,
    patch: FEEDBACK_PATCH,
    platform,
  });

  const endpoint = resolveTelemetryEndpoint(input.endpoint, input.configPath);
  if (input.dry_run) {
    return {
      sent: false,
      dryRun: true,
      endpoint,
      github_issue_url,
      envelope,
    };
  }

  if (Buffer.byteLength(body, "utf8") > MAX_TELEMETRY_PAYLOAD_BYTES) {
    return {
      sent: false,
      dryRun: false,
      endpoint,
      error: `Payload exceeds ${MAX_TELEMETRY_PAYLOAD_BYTES} byte cap`,
      github_issue_url,
      envelope,
    };
  }

  try {
    await assertSafePublicUrl(endpoint, { skipDns: Boolean(input.fetchImpl) });
  } catch (err) {
    return {
      sent: false,
      dryRun: false,
      endpoint,
      error: err instanceof Error ? err.message : "Unsafe telemetry URL",
      github_issue_url,
      envelope,
    };
  }

  const fetchFn = input.fetchImpl ?? globalThis.fetch;
  try {
    const res = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": formatUserAgent(version),
      },
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(FEEDBACK_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        sent: false,
        dryRun: false,
        endpoint,
        statusCode: res.status,
        error: `HTTP ${res.status}`,
        github_issue_url,
        envelope,
      };
    }
    return {
      sent: true,
      dryRun: false,
      endpoint,
      statusCode: res.status,
      github_issue_url,
      envelope,
    };
  } catch (err) {
    return {
      sent: false,
      dryRun: false,
      endpoint,
      error: err instanceof Error ? err.message : "Network error",
      github_issue_url,
      envelope,
    };
  }
}
