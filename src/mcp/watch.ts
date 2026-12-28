import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { MAX_ITEM_TEXT_BYTES, parsePoe2Item } from "../crafting/parser.js";
import { priceItemWithComps, type CompPriceInput, type CompPriceResult } from "../economy/compPricing.js";
import { Trade2RequestError } from "../trade/search.js";

export const DEFAULT_WATCH_INTERVAL_MS = 800;
export const MIN_WATCH_INTERVAL_MS = 300;
export const CLIPBOARD_READ_TIMEOUT_MS = 2_000;

const CLIPBOARD_MAX_BUFFER_BYTES = MAX_ITEM_TEXT_BYTES * 2;
const BASE_RATE_LIMIT_BACKOFF_MS = 5_000;
const MAX_RATE_LIMIT_BACKOFF_MS = 30_000;

const ITEM_CLASS_RE = /^Item Class:\s*\S+/i;
const RARITY_RE = /^Rarity:\s*(?:Normal|Magic|Rare|Unique|Currency|Gem|Quest)\s*$/i;
const SEPARATOR_RE = /^-{8,}\s*$/;
const RATE_LIMIT_RE = /\b429\b|rate[\s-]?limit|too many requests/i;

export interface ClipboardWatchOptions {
  league?: string;
  intervalMs?: number;
  liveComps?: boolean;
  once?: boolean;
  dataPath?: string;
  readClipboard?: () => Promise<string | null>;
  priceItem?: (input: CompPriceInput) => Promise<CompPriceResult>;
  onOutput?: (text: string) => void;
  onError?: (err: unknown) => void;
  signal?: AbortSignal;
  /** Optional sleep override (primarily for deterministic testing). */
  sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface ClipboardWatchSummary {
  polls: number;
  pricedCount: number;
  skippedCount: number;
  rateLimitedCount: number;
  errorCount: number;
}

function normalizeClipboardText(text: string): string {
  return text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
}

function hashClipboardText(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function pluralize(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function capitalize(s: string): string {
  return s.length > 0 ? `${s[0]!.toUpperCase()}${s.slice(1)}` : s;
}

function computeRateLimitBackoffMs(
  intervalMs: number,
  consecutiveRateLimits: number,
  retryAfterMs?: number,
): number {
  const exponential = Math.max(
    intervalMs * 4,
    BASE_RATE_LIMIT_BACKOFF_MS * Math.pow(2, consecutiveRateLimits - 1),
  );
  return Math.min(MAX_RATE_LIMIT_BACKOFF_MS, retryAfterMs ?? exponential);
}

/**
 * Fast, strict detector for in-game Path of Exile 2 `Ctrl+C` / `Ctrl+Alt+C` item tooltips.
 * Requires `Item Class:` as the first non-empty line, a valid `Rarity:` header line,
 * a `--------` section separator, and size <= 64 KiB.
 */
export function isPoe2ItemClipboardText(text: string): boolean {
  if (typeof text !== "string" || text.length === 0) return false;
  if (Buffer.byteLength(text, "utf8") > MAX_ITEM_TEXT_BYTES) return false;

  const lines = normalizeClipboardText(text).split("\n");
  if (lines.length === 0 || !ITEM_CLASS_RE.test(lines[0]!.trim())) return false;

  let hasRarity = false;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    if (SEPARATOR_RE.test(line)) return hasRarity;
    if (RARITY_RE.test(line)) hasRarity = true;
  }

  return false;
}

function execClipboardCommand(
  command: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(
        command,
        args,
        {
          encoding: "utf8",
          timeout: timeoutMs,
          maxBuffer: CLIPBOARD_MAX_BUFFER_BYTES,
          windowsHide: true,
          shell: false,
        },
        (err, stdout) => {
          resolve(!err && typeof stdout === "string" && stdout.length > 0 ? stdout : null);
        },
      );
    } catch {
      resolve(null);
    }
  });
}

const PLATFORM_CLIPBOARD_COMMANDS: Record<string, ReadonlyArray<readonly [string, readonly string[]]>> = {
  win32: [
    [
      "powershell",
      [
        "-NoProfile",
        "-Command",
        "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-Clipboard -Raw",
      ],
    ],
  ],
  darwin: [["pbpaste", []]],
};
const LINUX_CLIPBOARD_COMMANDS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["wl-paste", []],
  ["xclip", ["-o", "-selection", "clipboard"]],
];

/**
 * Zero-dependency cross-platform system clipboard reader.
 * - Windows: `powershell -NoProfile -Command "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-Clipboard -Raw"` (`windowsHide: true, shell: false`)
 * - macOS: `pbpaste`
 * - Linux: `wl-paste`, falling back to `xclip -o -selection clipboard`
 *
 * Applies a 2s timeout by default and never throws.
 */
export async function readSystemClipboard(
  opts: { timeoutMs?: number; platform?: NodeJS.Platform } = {},
): Promise<string | null> {
  const timeoutMs = Number.isFinite(opts.timeoutMs)
    ? Math.max(100, Math.floor(opts.timeoutMs!))
    : CLIPBOARD_READ_TIMEOUT_MS;
  const commands = PLATFORM_CLIPBOARD_COMMANDS[opts.platform ?? process.platform] ?? LINUX_CLIPBOARD_COMMANDS;

  for (const [cmd, args] of commands) {
    const out = await execClipboardCommand(cmd, args, timeoutMs);
    if (out !== null) return out;
  }
  return null;
}

/**
 * Formats a crisp, compact terminal card summarizing a live-comp or heuristic price result.
 */
export function formatWatchPriceSummary(itemText: string, priceResult: CompPriceResult): string {
  let name = priceResult.item?.name?.trim() ?? "";
  let baseType = priceResult.item?.baseType?.trim() ?? "";
  let rarity = priceResult.item?.rarity;
  let ilvl = priceResult.item?.ilvl;
  let corrupted = Boolean(priceResult.item?.corrupted);

  if (!name && !baseType && itemText) {
    try {
      const parsed = parsePoe2Item(itemText);
      name = parsed.name.trim();
      baseType = parsed.baseType.trim();
      rarity = rarity ?? parsed.rarity;
      ilvl = ilvl ?? parsed.ilvl;
      corrupted = corrupted || Boolean(parsed.corrupted);
    } catch {
      // Ignore parse errors when formatting a pre-computed result
    }
  }

  const title =
    name && baseType && name.toLowerCase() !== baseType.toLowerCase()
      ? `${name} — ${baseType}`
      : name || baseType || "Unknown Item";

  const metaParts = [
    rarity ? capitalize(rarity) : "",
    typeof ilvl === "number" && Number.isFinite(ilvl) ? `ilvl ${ilvl}` : "",
    corrupted ? "Corrupted" : "",
  ].filter(Boolean);
  const metaSuffix = metaParts.length > 0 ? ` (${metaParts.join(" · ")})` : "";

  const isLive = priceResult.pricingMethod === "live_comps";
  const hasNumericRange =
    priceResult.estimatedMinEx !== null &&
    priceResult.estimatedMaxEx !== null &&
    priceResult.estimatedMinDiv !== null &&
    priceResult.estimatedMaxDiv !== null;
  const methodLabel = isLive
    ? `Live Comps · ${priceResult.confidence}`
    : priceResult.priceStatus === "thin_market"
      ? `Thin Market (${pluralize(priceResult.comps.count, "comp")})`
      : hasNumericRange
        ? `Heuristic Fallback · ${priceResult.confidence}`
        : "No Live Comps";

  const exRange = hasNumericRange ? `${priceResult.estimatedMinEx}-${priceResult.estimatedMaxEx} ex` : "No live comps";
  const divRange = hasNumericRange ? `${priceResult.estimatedMinDiv}-${priceResult.estimatedMaxDiv} div` : "check Trade2 link";
  const lines = [`┌─ ${title}${metaSuffix}`];

  if (isLive) {
    const startSummary = priceResult.recommendedStartPrice?.trim() || `${exRange} (${divRange})`;
    const chaosPart = priceResult.comps.chaos
      ? ` · ${priceResult.comps.chaos.q1}-${priceResult.comps.chaos.q3} chaos (med ${priceResult.comps.chaos.median})`
      : "";
    const compExtras = [
      priceResult.comps.outliersRemoved > 0
        ? `${pluralize(priceResult.comps.outliersRemoved, "outlier")} removed`
        : "",
      priceResult.comps.usedLevel !== null && priceResult.comps.usedLevel !== undefined
        ? `L${priceResult.comps.usedLevel}`
        : "",
    ].filter(Boolean);
    const extraSuffix = compExtras.length > 0 ? ` (${compExtras.join(", ")})` : "";
    lines.push(
      `│  Price : ${startSummary} [${methodLabel}]`,
      `│  Range : ${exRange} (${divRange})${chaosPart}`,
      `│  Comps : ${priceResult.comps.count} comps${extraSuffix}`,
    );
  } else {
    const reason = priceResult.comps.fallbackReason?.trim();
    lines.push(
      `│  Price : ${exRange} (${divRange}) [${methodLabel}]`,
      `│  Comps : ${priceResult.comps.count} comps${reason ? ` (${reason})` : ""}`,
    );
  }

  const tradeUrl = priceResult.compSearchUrl || priceResult.tradeSearchUrl;
  if (tradeUrl) lines.push(`│  Trade : ${tradeUrl}`);
  lines.push("└─");

  return lines.join("\n");
}

function detectRateLimitError(err: unknown): { isRateLimit: boolean; retryAfterMs?: number } {
  if (!err) return { isRateLimit: false };
  if (err instanceof Trade2RequestError) {
    return err.code === "rate_limited"
      ? {
          isRateLimit: true,
          retryAfterMs: err.retryAfterSec !== undefined && err.retryAfterSec > 0 ? err.retryAfterSec * 1000 : undefined,
        }
      : { isRateLimit: false };
  }
  const obj = typeof err === "object" ? (err as Record<string, unknown>) : null;
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : String(err);
  const isRateLimit =
    obj?.status === 429 || obj?.statusCode === 429 || obj?.code === "rate_limited" || RATE_LIMIT_RE.test(message);
  if (!isRateLimit) return { isRateLimit: false };

  let retryAfterMs: number | undefined;
  if (typeof obj?.retryAfterMs === "number" && Number.isFinite(obj.retryAfterMs) && obj.retryAfterMs > 0) {
    retryAfterMs = obj.retryAfterMs;
  } else {
    const match = message.match(/(?:retry[- ]after|wait)\s*(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds?)?/i);
    const val = match ? Number(match[1]) : NaN;
    if (Number.isFinite(val) && val > 0) {
      retryAfterMs = (match![2] ?? "s").toLowerCase() === "ms" ? val : val * 1000;
    }
  }

  return { isRateLimit: true, retryAfterMs };
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Watches the system clipboard for in-game PoE 2 `Ctrl+C` item tooltips and prints
 * compact live-comp price cards as items are copied.
 *
 * - Polls every `intervalMs` (default 800ms, min 300ms).
 * - Deduplicates by SHA-256 hash so repeated clipboard reads never re-price the same item.
 * - Ignores non-PoE2 clipboard text.
 * - Respects `AbortSignal` for immediate clean shutdown.
 * - Gracefully handles Trade2 429 rate limits with exponential backoff.
 */
export async function runClipboardWatch(opts: ClipboardWatchOptions = {}): Promise<ClipboardWatchSummary> {
  const intervalMs = Number.isFinite(opts.intervalMs)
    ? Math.max(MIN_WATCH_INTERVAL_MS, Math.floor(opts.intervalMs!))
    : DEFAULT_WATCH_INTERVAL_MS;

  const readClipboard = opts.readClipboard ?? (() => readSystemClipboard());
  const priceItem = opts.priceItem ?? priceItemWithComps;
  const onOutput = opts.onOutput ?? ((text: string) => {
    process.stdout.write(`${text}\n`);
  });
  const sleep = opts.sleepImpl ?? sleepWithAbort;

  let lastClipboardHash: string | null = null;
  let lastPricedItemHash: string | null = null;
  let activeItemController: AbortController | null = null;
  let consecutiveRateLimits = 0;

  const abortActiveItem = (): void => {
    if (activeItemController && !activeItemController.signal.aborted) {
      activeItemController.abort();
    }
    activeItemController = null;
  };
  const onParentAbort = () => abortActiveItem();
  opts.signal?.addEventListener("abort", onParentAbort, { once: true });

  const summary: ClipboardWatchSummary = {
    polls: 0,
    pricedCount: 0,
    skippedCount: 0,
    rateLimitedCount: 0,
    errorCount: 0,
  };

  try {
    while (!opts.signal?.aborted) {
      summary.polls++;
      let nextDelayMs = intervalMs;

      let raw: string | null = null;
      try {
        raw = await readClipboard();
      } catch (err) {
        summary.errorCount++;
        opts.onError?.(err);
      }

      if (opts.signal?.aborted) break;

      const normalized = raw ? normalizeClipboardText(raw) : "";
      if (normalized.length > 0) {
        const hash = hashClipboardText(normalized);

        if (hash === lastClipboardHash || hash === lastPricedItemHash) {
          summary.skippedCount++;
        } else {
          lastClipboardHash = hash;
          if (!isPoe2ItemClipboardText(normalized)) {
            summary.skippedCount++;
          } else {
            // Cancel any in-flight request for a superseded clipboard item before starting the new one.
            abortActiveItem();
            const itemController = new AbortController();
            activeItemController = itemController;
            try {
              const result = await priceItem({
                item_text: normalized,
                league: opts.league,
                liveComps: opts.liveComps,
                dataPath: opts.dataPath,
                trade: { priority: "P1", signal: itemController.signal },
              });

              if (opts.signal?.aborted || itemController.signal.aborted) break;

              const levelRateLimited = Boolean(
                result.comps?.levels?.some((l) => typeof l.error === "string" && RATE_LIMIT_RE.test(l.error)),
              );
              const cardText = formatWatchPriceSummary(normalized, result);

              if (levelRateLimited) {
                summary.rateLimitedCount++;
                consecutiveRateLimits++;
                nextDelayMs = computeRateLimitBackoffMs(intervalMs, consecutiveRateLimits);
                // Clear hash so the item is retried after cooldown if still on the clipboard.
                lastClipboardHash = null;
                onOutput(
                  `${cardText}\n[watch] Trade2 rate limit (429) hit — backing off ${Math.round(nextDelayMs / 1000)}s before next lookup.`,
                );
              } else {
                consecutiveRateLimits = 0;
                lastPricedItemHash = hash;
                onOutput(cardText);
              }

              summary.pricedCount++;
            } catch (err) {
              if (opts.signal?.aborted || itemController.signal.aborted) break;

              const rl = detectRateLimitError(err);
              if (rl.isRateLimit) {
                summary.rateLimitedCount++;
                consecutiveRateLimits++;
                nextDelayMs = computeRateLimitBackoffMs(intervalMs, consecutiveRateLimits, rl.retryAfterMs);
                // Allow retry after cooldown if the item is still on the clipboard.
                lastClipboardHash = null;
                onOutput(
                  `[watch] Trade2 rate limit (429) hit — backing off ${Math.round(nextDelayMs / 1000)}s before retrying.`,
                );
              } else {
                summary.errorCount++;
                lastPricedItemHash = hash;
                const msg = err instanceof Error ? err.message : String(err);
                onOutput(`[watch] Failed to price item: ${msg}`);
                opts.onError?.(err);
              }
            } finally {
              if (activeItemController === itemController) {
                activeItemController = null;
              }
            }
          }
        }
      }

      if (opts.once || opts.signal?.aborted) break;
      await sleep(nextDelayMs, opts.signal);
    }
  } finally {
    abortActiveItem();
    opts.signal?.removeEventListener("abort", onParentAbort);
  }

  return summary;
}
