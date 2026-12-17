#!/usr/bin/env node
/**
 * Zero-dependency privacy-first telemetry & sale-report ingest collector for exile-mcp.
 *
 * Security & privacy invariants:
 * - Binds to 127.0.0.1 by default (intended to sit behind Traefik/Caddy/Nginx TLS).
 * - Enforces a strict 16 KiB body cap (413) and strict schema validation (400).
 * - Applies an in-memory per-IP token bucket for abuse protection, then IMMEDIATELY discards
 *   the IP address — no IP addresses, User-Agents, or HTTP headers are ever written to disk.
 * - Appends validated records to daily-rotated JSONL files: events-YYYY-MM-DD.jsonl
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_BODY_BYTES = 16 * 1024;
export const ALLOWED_KINDS = new Set(["tool_outcome", "sale_report", "craft_outcome", "user_feedback"]);

const UUID_LIKE_RE = /^[a-f0-9-]{8,64}$/i;
const FORBIDDEN_KEY_RE =
  /^(poesessid|cookie|authorization|token|password|secret|email|accountname|charactername|seller|whisper|filter_text|item_text|code_or_xml)$/i;

export function stripForbiddenKeys(value, depth = 0) {
  if (depth > 8 || value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripForbiddenKeys(item, depth + 1));
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    if (FORBIDDEN_KEY_RE.test(k)) continue;
    out[k] = stripForbiddenKeys(v, depth + 1);
  }
  return out;
}

export function validateEnvelope(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Body must be a JSON object" };
  }
  if (raw.schemaVersion !== 1) {
    return { ok: false, error: "Unsupported schemaVersion (expected 1)" };
  }
  if (typeof raw.kind !== "string" || !ALLOWED_KINDS.has(raw.kind)) {
    return { ok: false, error: "Unsupported event kind" };
  }
  if (typeof raw.installId !== "string" || !UUID_LIKE_RE.test(raw.installId)) {
    return { ok: false, error: "Invalid installId" };
  }
  if (typeof raw.exileMcpVersion !== "string" || raw.exileMcpVersion.length === 0 || raw.exileMcpVersion.length > 40) {
    return { ok: false, error: "Invalid exileMcpVersion" };
  }
  if (typeof raw.patch !== "string" || raw.patch.length === 0 || raw.patch.length > 24) {
    return { ok: false, error: "Invalid patch" };
  }
  if (!raw.payload || typeof raw.payload !== "object" || Array.isArray(raw.payload)) {
    return { ok: false, error: "Missing payload object" };
  }

  const now = new Date();
  const receivedDate = now.toISOString().slice(0, 10);
  // Allow-listed top-level shape only — strips any extra fields or headers.
  const record = {
    schemaVersion: 1,
    kind: raw.kind,
    receivedDate,
    receivedAt: now.toISOString(),
    installId: raw.installId,
    exileMcpVersion: raw.exileMcpVersion,
    patch: raw.patch,
    payload: stripForbiddenKeys(raw.payload),
    // Owner/dev traffic marker (EXILE_MCP_TELEMETRY_INTERNAL=1): stored, hidden by the dashboard by default.
    ...(raw.internal === true ? { internal: true } : {}),
  };
  return { ok: true, record, receivedDate };
}

export function scrubFeedbackText(raw, maxLen = 2000) {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/\bPOESESSID\s*=\s*["']?[^\s"'`;,&]+["']?/gi, "[redacted-poesessid]")
    .replace(/\b(?:cookie|set-cookie)\s*[:=]\s*[^\r\n;]+/gi, "[redacted-cookie]")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[redacted-email]")
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{16,})\b/g, "[redacted-token]")
    .replace(/\b(?:Bearer\s+|token=|api[_-]?key=)[A-Za-z0-9._~+/-]{8,}/gi, "[redacted-token]")
    .replace(/\b[a-f0-9]{32,}\b/gi, "[redacted-hex-token]")
    .replace(/(?:\/(?:home|Users)\/[^\s"'`<>]+)|(?:[A-Za-z]:\\[^\s"'`<>]+)/g, "[redacted-path]")
    .replace(/\beNrt[A-Za-z0-9_+/-]{24,}={0,2}\b/g, "[redacted-pob-code]")
    .replace(/\b(?:accountName|characterName)="[^"]*"/gi, 'accountName="[redacted]"')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLen);
}

async function forwardFeedbackToGitHub(record, { ghToken, ghRepo, fetchImpl }) {
  if (!ghToken || !ghRepo || typeof fetchImpl !== "function") return;
  const p = record.payload && typeof record.payload === "object" ? record.payload : {};
  const kindRaw = typeof p.feedbackKind === "string" ? p.feedbackKind.trim().toLowerCase() : "bug";
  const cleanKind = /^[a-z0-9_-]{2,24}$/.test(kindRaw) ? kindRaw : "bug";
  const cleanTitle = scrubFeedbackText(typeof p.title === "string" ? p.title : "Untitled feedback", 120) || "Untitled feedback";
  const cleanDesc = scrubFeedbackText(typeof p.description === "string" ? p.description : "", 2000);
  const cleanTool = typeof p.toolName === "string" ? scrubFeedbackText(p.toolName, 60) : "";
  const cleanRepro = typeof p.reproSummary === "string" ? scrubFeedbackText(p.reproSummary, 500) : "";

  const bodyLines = [
    `Submitted via opt-in \`exile-mcp\` user feedback (PII-scrubbed, no installId/IP retained).`,
    ``,
    `- **Kind:** ${cleanKind}`,
    `- **Version:** ${scrubFeedbackText(String(record.exileMcpVersion || "unknown"), 40)}`,
    `- **Patch:** ${scrubFeedbackText(String(record.patch || "unknown"), 24)}`,
    ...(cleanTool ? [`- **Tool:** \`${cleanTool}\``] : []),
    ``,
    `### Description`,
    cleanDesc || "_(no description provided)_",
    ...(cleanRepro ? ["", "### Repro Summary", cleanRepro] : []),
  ];

  await fetchImpl(`https://api.github.com/repos/${ghRepo}/issues`, {
    method: "POST",
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${ghToken}`,
      "content-type": "application/json",
      "user-agent": "exile-mcp-telemetry-ingest",
    },
    body: JSON.stringify({
      title: `[user-feedback/${cleanKind}] ${cleanTitle}`,
      body: bodyLines.join("\n"),
      labels: ["user-feedback"],
    }),
    signal: AbortSignal.timeout(5_000),
  });
}

function createRateLimiter(maxPerWindow, windowMs = 60_000) {
  const buckets = new Map();

  return function allow(key) {
    const now = Date.now();
    // Periodically prune stale buckets so memory stays bounded under scans.
    if (buckets.size > 10_000) {
      for (const [k, entry] of buckets) {
        if (now - entry.windowStart > windowMs) buckets.delete(k);
      }
    }
    const existing = buckets.get(key);
    if (!existing || now - existing.windowStart >= windowMs) {
      buckets.set(key, { count: 1, windowStart: now });
      return true;
    }
    if (existing.count >= maxPerWindow) return false;
    existing.count += 1;
    return true;
  };
}

function sendJson(res, statusCode, body) {
  if (res.writableEnded || res.destroyed) return;
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
  });
  res.end(payload);
}

function readBoundedBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on("data", (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        req.resume();
        const err = new Error(`Payload exceeds ${maxBytes} bytes`);
        err.statusCode = 413;
        fail(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("aborted", () => {
      const err = new Error("Request aborted");
      err.statusCode = 400;
      fail(err);
    });
    req.on("error", (err) => fail(err));
  });
}

export function createTelemetryIngestServer(opts = {}) {
  const dataDir = opts.dataDir || process.env.EXILE_MCP_TELEMETRY_DIR || path.resolve("./telemetry-data");
  const maxPerMinute = Number(opts.maxPerMinute ?? process.env.EXILE_MCP_TELEMETRY_RPM ?? 60);
  const trustProxy = Boolean(opts.trustProxy ?? process.env.EXILE_MCP_TRUST_PROXY === "1");
  const allowIp = createRateLimiter(Number.isFinite(maxPerMinute) && maxPerMinute > 0 ? maxPerMinute : 60, 60_000);
  const maxFeedbackPerHour = Number(opts.maxFeedbackPerHour ?? process.env.EXILE_MCP_GH_MAX_PER_HOUR ?? 5);
  const allowFeedbackIssue = createRateLimiter(
    Number.isFinite(maxFeedbackPerHour) && maxFeedbackPerHour > 0 ? maxFeedbackPerHour : 5,
    3_600_000,
  );
  const ghRepo = (typeof opts.ghRepo === "string" ? opts.ghRepo : process.env.EXILE_MCP_GH_REPO || "grayslawson/exile-mcp").trim();
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;

  fs.mkdirSync(dataDir, { recursive: true });

  const server = http.createServer(async (req, res) => {
    try {
      let pathname = "/";
      try {
        pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
      } catch {
        return sendJson(res, 400, { ok: false, error: "Malformed URL" });
      }

      if (req.method === "GET" && pathname === "/health") {
        return sendJson(res, 200, {
          ok: true,
          service: "exile-mcp-telemetry",
          schemaVersion: 1,
        });
      }

      if (req.method === "POST" && pathname === "/v1/events") {
        const forwarded = trustProxy && typeof req.headers["x-forwarded-for"] === "string"
          ? req.headers["x-forwarded-for"].split(",")[0].trim()
          : "";
        const rateKey = forwarded || req.socket.remoteAddress || "unknown";
        if (!allowIp(rateKey)) {
          return sendJson(res, 429, { ok: false, error: "Rate limit exceeded" });
        }

        let rawText;
        try {
          rawText = await readBoundedBody(req, MAX_BODY_BYTES);
        } catch (err) {
          const code = err && typeof err === "object" && "statusCode" in err ? Number(err.statusCode) : 400;
          return sendJson(res, code || 400, { ok: false, error: err instanceof Error ? err.message : "Bad request" });
        }

        let parsed;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          return sendJson(res, 400, { ok: false, error: "Invalid JSON" });
        }

        const validated = validateEnvelope(parsed);
        if (!validated.ok) {
          return sendJson(res, 400, { ok: false, error: validated.error });
        }

        const outFile = path.join(dataDir, `events-${validated.receivedDate}.jsonl`);
        await fs.promises.appendFile(outFile, `${JSON.stringify(validated.record)}\n`, {
          encoding: "utf8",
          mode: 0o640,
        });

        // Optional PII-scrubbed user_feedback -> GitHub Issue forwarding (default disabled, fail-open).
        const resolvedGhToken = (typeof opts.ghToken === "string" ? opts.ghToken : process.env.EXILE_MCP_GH_TOKEN || "").trim();
        if (validated.record.kind === "user_feedback" && resolvedGhToken) {
          const hashedIp = createHash("sha256").update(rateKey).digest("hex");
          if (allowFeedbackIssue(hashedIp)) {
            void forwardFeedbackToGitHub(validated.record, {
              ghToken: resolvedGhToken,
              ghRepo,
              fetchImpl,
            }).catch(() => {});
          }
        }

        return sendJson(res, 202, { ok: true, accepted: true });
      }

      return sendJson(res, 404, { ok: false, error: "Not found" });
    } catch {
      return sendJson(res, 500, { ok: false, error: "Internal server error" });
    }
  });

  server.requestTimeout = 10_000;
  server.headersTimeout = 5_000;
  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const host = process.env.EXILE_MCP_TELEMETRY_HOST || "127.0.0.1";
  const port = Number(process.env.EXILE_MCP_TELEMETRY_PORT || "8095");
  const server = createTelemetryIngestServer();
  server.listen(port, host, () => {
    console.log(`[exile-mcp-telemetry] listening on http://${host}:${port} (IPs discarded in memory)`);
  });
}
