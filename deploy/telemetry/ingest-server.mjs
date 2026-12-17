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
  };
  return { ok: true, record, receivedDate };
}

function createRateLimiter(maxPerMinute) {
  const buckets = new Map();
  const windowMs = 60_000;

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
    if (existing.count >= maxPerMinute) return false;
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
  const allowIp = createRateLimiter(Number.isFinite(maxPerMinute) && maxPerMinute > 0 ? maxPerMinute : 60);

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
