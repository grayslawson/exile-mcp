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

/**
 * Fast, strict detector for in-game Path of Exile 2 `Ctrl+C` / `Ctrl+Alt+C` item tooltips.
 * Requires `Item Class:` as the first non-empty line, a valid `Rarity:` header line,
 * a `--------` section separator, and size <= 64 KiB.
 */
export function isPoe2ItemClipboardText(text: string): boolean {
  if (typeof text !== "string" || text.length === 0) return false;
  if (Buffer.byteLength(text, "utf8") > MAX_ITEM_TEXT_BYTES) return false;

  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");

  let firstNonEmptyIndex = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.trim().length > 0) {
      firstNonEmptyIndex = i;
      break;
    }
  }
  if (firstNonEmptyIndex === -1) return false;

  if (!ITEM_CLASS_RE.test(lines[firstNonEmptyIndex]!.trim())) return false;

  let hasRarity = false;
  let hasSeparator = false;
  for (let i = firstNonEmptyIndex + 1; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    if (SEPARATOR_RE.test(line)) {
      hasSeparator = true;
      break;
    }
    if (RARITY_RE.test(line)) {
      hasRarity = true;
    }
  }

  return hasRarity && hasSeparator;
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
          if (err || typeof stdout !== "string") {
            resolve(null);
            return;
          }
          resolve(stdout.length > 0 ? stdout : null);
        },
      );
    } catch {
      resolve(null);
    }
  });
}

/**
 * Zero-dependency cross-platform system clipboard reader.
 * - Windows: `powershell -NoProfile -Command Get-Clipboard` (`windowsHide: true, shell: false`)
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
  const platform = opts.platform ?? process.platform;

  try {
    if (platform === "win32") {
      return await execClipboardCommand(
        "powershell",
        ["-NoProfile", "-Command", "Get-Clipboard"],
        timeoutMs,
      );
    }
    if (platform === "darwin") {
      return await execClipboardCommand("pbpaste", [], timeoutMs);
    }
    const wayland = await execClipboardCommand("wl-paste", [], timeoutMs);
    if (wayland !== null) return wayland;
    return await execClipboardCommand("xclip", ["-o", "-selection", "clipboard"], timeoutMs);
  } catch {
    return null;
  }
}

function capitalize(s: string): string {
  return s.length > 0 ? `${s[0]!.toUpperCase()}${s.slice(1)}` : s;
}

/**
 * Formats a crisp, compact terminal card summarizing a live-comp or heuristic price result.
 */
export function formatWatchPriceSummary(itemText: string, priceResult: CompPriceResult): string {
  let name = priceResult.item?.name?.trim() ?? "";
  let baseType = priceResult.item?.baseType?.trim() ?? "";
  let rarity: string | undefined = priceResult.item?.rarity;
  let ilvl: number | undefined = priceResult.item?.ilvl;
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

  const metaParts: string[] = [];
  if (rarity) metaParts.push(capitalize(rarity));
  if (typeof ilvl === "number" && Number.isFinite(ilvl)) metaParts.push(`ilvl ${ilvl}`);
  if (corrupted) metaParts.push("Corrupted");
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
      ? `Thin Market (${priceResult.comps.count} comp${priceResult.comps.count === 1 ? "" : "s"})`
      : hasNumericRange
        ? `Heuristic Fallback · ${priceResult.confidence}`
        : `No Live Comps`;

  const exRange = hasNumericRange ? `${priceResult.estimatedMinEx}-${priceResult.estimatedMaxEx} ex` : "No live comps";
  const divRange = hasNumericRange ? `${priceResult.estimatedMinDiv}-${priceResult.estimatedMaxDiv} div` : "check Trade2 link";

  const lines: string[] = [`┌─ ${title}${metaSuffix}`];

  if (isLive) {
    const startSummary = priceResult.recommendedStartPrice?.trim() || `${exRange} (${divRange})`;
    lines.push(`│  Price : ${startSummary} [${methodLabel}]`);
    const chaosPart = priceResult.comps.chaos
      ? ` · ${priceResult.comps.chaos.q1}-${priceResult.comps.chaos.q3} chaos (med ${priceResult.comps.chaos.median})`
      : "";
    lines.push(`│  Range : ${exRange} (${divRange})${chaosPart}`);
    const compExtras: string[] = [];
    if (priceResult.comps.outliersRemoved > 0) {
      compExtras.push(`${priceResult.comps.outliersRemoved} outlier${priceResult.comps.outliersRemoved === 1 ? "" : "s"} removed`);
    }
    if (priceResult.comps.usedLevel !== null && priceResult.comps.usedLevel !== undefined) {
      compExtras.push(`L${priceResult.comps.usedLevel}`);
    }
    const extraSuffix = compExtras.length > 0 ? ` (${compExtras.join(", ")})` : "";
    lines.push(`│  Comps : ${priceResult.comps.count} comps${extraSuffix}`);
  } else {
    lines.push(`│  Price : ${exRange} (${divRange}) [${methodLabel}]`);
    const reason = priceResult.comps.fallbackReason?.trim();
    const compsLabel = reason ? `${priceResult.comps.count} comps (${reason})` : `${priceResult.comps.count} comps`;
    lines.push(`│  Comps : ${compsLabel}`);
  }

  const tradeUrl = priceResult.compSearchUrl || priceResult.tradeSearchUrl;
  if (tradeUrl) {
    lines.push(`│  Trade : ${tradeUrl}`);
  }
  lines.push("└─");

  return lines.join("\n");
}

function normalizeClipboardText(text: string): string {
  return text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
}

function hashClipboardText(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function detectRateLimitError(err: unknown): { isRateLimit: boolean; retryAfterMs?: number } {
  if (!err) return { isRateLimit: false };
  if (err instanceof Trade2RequestError) {
    if (err.code !== "rate_limited") return { isRateLimit: false };
    return {
      isRateLimit: true,
      retryAfterMs: err.retryAfterSec !== undefined && err.retryAfterSec > 0 ? err.retryAfterSec * 1000 : undefined,
    };
  }
  const obj = typeof err === "object" ? (err as Record<string, unknown>) : null;
  const status = obj?.status ?? obj?.statusCode;
  const code = obj?.code;
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : String(err);
  const isRateLimit = status === 429 || code === "rate_limited" || RATE_LIMIT_RE.test(message);
  if (!isRateLimit) return { isRateLimit: false };

  let retryAfterMs: number | undefined;
  if (typeof obj?.retryAfterMs === "number" && Number.isFinite(obj.retryAfterMs) && obj.retryAfterMs > 0) {
    retryAfterMs = obj.retryAfterMs;
  } else {
    const match = message.match(/(?:retry[- ]after|wait)\s*(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds?)?/i);
    if (match) {
      const val = Number(match[1]);
      const unit = (match[2] ?? "s").toLowerCase();
      if (Number.isFinite(val) && val > 0) {
        retryAfterMs = unit === "ms" ? val : val * 1000;
      }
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
  const rawInterval = opts.intervalMs ?? DEFAULT_WATCH_INTERVAL_MS;
  const intervalMs = Number.isFinite(rawInterval)
    ? Math.max(MIN_WATCH_INTERVAL_MS, Math.floor(rawInterval))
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
      raw = null;
    }

    if (opts.signal?.aborted) break;

    if (raw && raw.trim().length > 0) {
      const normalized = normalizeClipboardText(raw);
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
              trade: {
                priority: "P1",
                signal: itemController.signal,
              },
            });

            if (opts.signal?.aborted || itemController.signal.aborted) break;

            const levelRateLimited = Boolean(
              result.comps?.levels?.some(
                (l) => typeof l.error === "string" && RATE_LIMIT_RE.test(l.error),
              ),
            );

            if (levelRateLimited) {
              summary.rateLimitedCount++;
              consecutiveRateLimits++;
              const backoffMs = Math.min(
                MAX_RATE_LIMIT_BACKOFF_MS,
                Math.max(intervalMs * 4, BASE_RATE_LIMIT_BACKOFF_MS * Math.pow(2, consecutiveRateLimits - 1)),
              );
              nextDelayMs = backoffMs;
              onOutput(
                `${formatWatchPriceSummary(normalized, result)}\n[watch] Trade2 rate limit (429) hit — backing off ${Math.round(backoffMs / 1000)}s before next lookup.`,
              );
            } else {
              consecutiveRateLimits = 0;
              onOutput(formatWatchPriceSummary(normalized, result));
            }

            lastPricedItemHash = hash;
            summary.pricedCount++;
          } catch (err) {
            if (opts.signal?.aborted || itemController.signal.aborted) break;

            const rl = detectRateLimitError(err);
            if (rl.isRateLimit) {
              summary.rateLimitedCount++;
              consecutiveRateLimits++;
              const backoffMs = Math.min(
                MAX_RATE_LIMIT_BACKOFF_MS,
                rl.retryAfterMs ??
                  Math.max(intervalMs * 4, BASE_RATE_LIMIT_BACKOFF_MS * Math.pow(2, consecutiveRateLimits - 1)),
              );
              nextDelayMs = backoffMs;
              // Allow retry after cooldown if the item is still on the clipboard.
              lastClipboardHash = null;
              onOutput(
                `[watch] Trade2 rate limit (429) hit — backing off ${Math.round(backoffMs / 1000)}s before retrying.`,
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
