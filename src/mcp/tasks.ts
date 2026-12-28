import { randomUUID } from "node:crypto";

/**
 * MCP `2026-07-28` Async Tasks Extension identifier.
 * Advertised in `capabilities.experimental` / `capabilities.tasks`.
 */
export const MCP_TASKS_EXTENSION_ID = "io.modelcontextprotocol/tasks" as const;

/**
 * Long-running ExileMcp tools eligible for async task execution (`tools/call` with `task` metadata).
 */
export const ASYNC_CAPABLE_TOOLS: ReadonlySet<string> = new Set([
  "poe2_price_batch",
  "poe2_trade_upgrade",
  "poe2_pob_roadmap",
  "poe2_meta_snapshot",
  "poe2_craft_plan",
]);

export const DEFAULT_MAX_TASKS = 100;
export const DEFAULT_TASK_TTL_MS = 30 * 60 * 1000;
export const DEFAULT_POLL_INTERVAL_MS = 1000;
export const DEFAULT_LIST_PAGE_SIZE = 50;

/**
 * Task lifecycle states per MCP `2026-07-28` Async Tasks specification.
 */
export type McpTaskStatus =
  | "working"
  | "input_required"
  | "completed"
  | "failed"
  | "cancelled";

export interface McpTaskMetadata {
  taskId: string;
  status: McpTaskStatus;
  statusMessage: string;
  createdAt: string;
  lastUpdatedAt: string;
  ttl: number;
  ttlMs: number;
  pollInterval: number;
  pollIntervalMs: number;
  progress?: number;
}

export interface McpTaskError {
  code: number;
  message: string;
  data?: unknown;
}

export interface McpTaskResult {
  taskId: string;
  status: McpTaskStatus;
  statusMessage: string;
  result?: unknown;
  error?: McpTaskError;
}

export interface ListTasksResult {
  tasks: McpTaskMetadata[];
  nextCursor?: string;
}

export interface GetTaskResultOptions {
  /** When true, awaits completion/failure/cancellation if the task is still active. */
  wait?: boolean;
  /** Optional wait timeout in milliseconds (only applies when `wait: true`). */
  timeoutMs?: number;
}

export interface CreateTaskOptions {
  /** Per-task TTL override in milliseconds. Clamped to manager `ttlMs` max when positive. */
  ttl?: number;
  /** Initial status message override. */
  statusMessage?: string;
}

export interface McpTaskContext {
  signal: AbortSignal;
  updateProgress: (msg: string, pct?: number) => void;
  setStatus: (status: "working" | "input_required", msg?: string) => void;
}

export type McpTaskRunner<T = unknown> = (ctx: McpTaskContext) => Promise<T>;

export interface McpTaskManagerOptions {
  /** Maximum number of tasks retained in memory (default: 100). */
  maxTasks?: number;
  /** Default task TTL in milliseconds before expiration (default: 30 * 60 * 1000). */
  ttlMs?: number;
  /** Suggested polling interval in milliseconds (default: 1000). */
  pollIntervalMs?: number;
  /** Default page size for `listTasks` pagination (default: 50). */
  pageSize?: number;
  /** Injectable clock for deterministic tests (default: `Date.now`). */
  now?: () => number;
  /** Injectable task ID generator for deterministic tests (default: `crypto.randomUUID`). */
  generateId?: () => string;
}

interface InternalTaskEntry {
  taskId: string;
  toolName: string;
  status: McpTaskStatus;
  statusMessage: string;
  createdAt: string;
  lastUpdatedAt: string;
  ttl: number;
  pollInterval: number;
  progress?: number;
  expiresAtMs: number;
  accessSeq: number;
  controller: AbortController;
  donePromise: Promise<void>;
  settleDone: () => void;
  result?: unknown;
  error?: McpTaskError;
}

function isTerminalStatus(status: McpTaskStatus): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

function clampProgress(pct: number): number {
  if (pct < 0) return 0;
  if (pct > 100) return 100;
  return Math.round(pct * 100) / 100;
}

function normalizeTaskError(err: unknown): McpTaskError {
  if (err instanceof Error) {
    const maybeCode = (err as { code?: unknown }).code;
    const code = typeof maybeCode === "number" && Number.isInteger(maybeCode) ? maybeCode : -32603;
    const maybeData = (err as { data?: unknown }).data;
    return maybeData !== undefined
      ? { code, message: err.message || "Task failed", data: maybeData }
      : { code, message: err.message || "Task failed" };
  }
  if (typeof err === "object" && err !== null && "message" in err) {
    const rec = err as Record<string, unknown>;
    const code = typeof rec.code === "number" && Number.isInteger(rec.code) ? rec.code : -32603;
    const message = typeof rec.message === "string" && rec.message.length > 0 ? rec.message : "Task failed";
    return rec.data !== undefined ? { code, message, data: rec.data } : { code, message };
  }
  return { code: -32603, message: String(err) || "Task failed" };
}

function toMetadata(entry: InternalTaskEntry): McpTaskMetadata {
  const meta: McpTaskMetadata = {
    taskId: entry.taskId,
    status: entry.status,
    statusMessage: entry.statusMessage,
    createdAt: entry.createdAt,
    lastUpdatedAt: entry.lastUpdatedAt,
    ttl: entry.ttl,
    ttlMs: entry.ttl,
    pollInterval: entry.pollInterval,
    pollIntervalMs: entry.pollInterval,
  };
  if (entry.progress !== undefined) {
    meta.progress = entry.progress;
  }
  return meta;
}

/**
 * Bounded in-memory manager for MCP `2026-07-28` Async Tasks (`io.modelcontextprotocol/tasks`).
 * Supports cooperative cancellation via `AbortController`, TTL expiration, and LRU eviction of
 * completed/failed/cancelled tasks.
 */
export class McpTaskManager {
  private readonly maxTasks: number;
  private readonly ttlMs: number;
  private readonly pollIntervalMs: number;
  private readonly pageSize: number;
  private readonly now: () => number;
  private readonly generateId: () => string;
  private readonly tasks = new Map<string, InternalTaskEntry>();
  private accessCounter = 0;

  constructor(opts: McpTaskManagerOptions = {}) {
    this.maxTasks = Math.max(1, Math.floor(opts.maxTasks ?? DEFAULT_MAX_TASKS));
    this.ttlMs = Math.max(1, Math.floor(opts.ttlMs ?? DEFAULT_TASK_TTL_MS));
    this.pollIntervalMs = Math.max(10, Math.floor(opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS));
    this.pageSize = Math.max(1, Math.floor(opts.pageSize ?? DEFAULT_LIST_PAGE_SIZE));
    this.now = opts.now ?? Date.now;
    this.generateId = opts.generateId ?? randomUUID;
  }

  /** Number of currently retained (non-expired) tasks. */
  get size(): number {
    this.pruneExpired();
    return this.tasks.size;
  }

  private nextSeq(): number {
    this.accessCounter += 1;
    return this.accessCounter;
  }

  private touch(entry: InternalTaskEntry): void {
    entry.accessSeq = this.nextSeq();
  }

  private pruneExpired(): void {
    const currentMs = this.now();
    for (const [id, entry] of this.tasks) {
      if (currentMs >= entry.expiresAtMs) {
        if (!isTerminalStatus(entry.status)) {
          entry.status = "cancelled";
          entry.statusMessage = "Task expired";
          entry.controller.abort(new Error("Task expired"));
          entry.settleDone();
        }
        this.tasks.delete(id);
      }
    }
  }

  private evictLruTerminalIfNeeded(): void {
    while (this.tasks.size >= this.maxTasks) {
      let lruId: string | null = null;
      let lruSeq = Number.POSITIVE_INFINITY;

      for (const [id, entry] of this.tasks) {
        if (isTerminalStatus(entry.status) && entry.accessSeq < lruSeq) {
          lruSeq = entry.accessSeq;
          lruId = id;
        }
      }

      if (lruId === null) {
        throw new Error(`MCP task limit reached (${this.maxTasks} active tasks)`);
      }
      this.tasks.delete(lruId);
    }
  }

  /**
   * Creates and starts a background task immediately without awaiting its completion.
   */
  createTask<T = unknown>(
    toolName: string,
    run: McpTaskRunner<T>,
    opts: CreateTaskOptions = {},
  ): McpTaskMetadata {
    this.pruneExpired();
    this.evictLruTerminalIfNeeded();

    const currentMs = this.now();
    const iso = new Date(currentMs).toISOString();
    const taskTtl =
      typeof opts.ttl === "number" && Number.isFinite(opts.ttl) && opts.ttl > 0
        ? Math.min(Math.floor(opts.ttl), this.ttlMs)
        : this.ttlMs;

    let settleDone!: () => void;
    const donePromise = new Promise<void>((resolve) => {
      settleDone = resolve;
    });

    const controller = new AbortController();
    const taskId = this.generateId();

    const entry: InternalTaskEntry = {
      taskId,
      toolName,
      status: "working",
      statusMessage: opts.statusMessage ?? `Running ${toolName}...`,
      createdAt: iso,
      lastUpdatedAt: iso,
      ttl: taskTtl,
      pollInterval: this.pollIntervalMs,
      expiresAtMs: currentMs + taskTtl,
      accessSeq: this.nextSeq(),
      controller,
      donePromise,
      settleDone,
    };

    this.tasks.set(taskId, entry);

    const ctx: McpTaskContext = {
      signal: controller.signal,
      updateProgress: (msg: string, pct?: number) => {
        if (isTerminalStatus(entry.status)) return;
        const ts = this.now();
        entry.statusMessage = msg;
        if (typeof pct === "number" && Number.isFinite(pct)) {
          entry.progress = clampProgress(pct);
        }
        entry.lastUpdatedAt = new Date(ts).toISOString();
        entry.expiresAtMs = ts + entry.ttl;
        this.touch(entry);
      },
      setStatus: (status: "working" | "input_required", msg?: string) => {
        if (isTerminalStatus(entry.status)) return;
        const ts = this.now();
        entry.status = status;
        if (msg !== undefined) {
          entry.statusMessage = msg;
        }
        entry.lastUpdatedAt = new Date(ts).toISOString();
        entry.expiresAtMs = ts + entry.ttl;
        this.touch(entry);
      },
    };

    // Launch asynchronously on the next microtask so createTask always returns immediately
    // with status "working", and synchronous throws inside `run` are captured as task failures.
    Promise.resolve()
      .then(() => run(ctx))
      .then(
        (value) => {
          if (entry.status === "cancelled" || controller.signal.aborted) {
            entry.settleDone();
            return;
          }
          const ts = this.now();
          entry.status = "completed";
          entry.statusMessage = "Completed";
          entry.result = value;
          if (entry.progress !== undefined) {
            entry.progress = 100;
          }
          entry.lastUpdatedAt = new Date(ts).toISOString();
          entry.expiresAtMs = ts + entry.ttl;
          this.touch(entry);
          entry.settleDone();
        },
        (err: unknown) => {
          if (entry.status === "cancelled" || controller.signal.aborted) {
            entry.settleDone();
            return;
          }
          const ts = this.now();
          const normalized = normalizeTaskError(err);
          entry.status = "failed";
          entry.statusMessage = normalized.message;
          entry.error = normalized;
          entry.lastUpdatedAt = new Date(ts).toISOString();
          entry.expiresAtMs = ts + entry.ttl;
          this.touch(entry);
          entry.settleDone();
        },
      );

    return toMetadata(entry);
  }

  /**
   * Returns current task metadata, or `null` if the task does not exist or has expired.
   */
  getTask(taskId: string): McpTaskMetadata | null {
    this.pruneExpired();
    const entry = this.tasks.get(taskId);
    if (!entry) return null;
    this.touch(entry);
    return toMetadata(entry);
  }

  /**
   * Lists non-expired tasks with optional cursor pagination.
   */
  listTasks(cursor?: string): ListTasksResult {
    this.pruneExpired();
    const allEntries = Array.from(this.tasks.values());

    let offset = 0;
    if (cursor !== undefined && cursor.length > 0) {
      const parsed = Number.parseInt(cursor, 10);
      if (!Number.isFinite(parsed) || parsed < 0 || String(parsed) !== cursor) {
        return { tasks: [] };
      }
      offset = parsed;
    }

    const slice = allEntries.slice(offset, offset + this.pageSize);
    const tasks = slice.map(toMetadata);
    const nextOffset = offset + slice.length;

    if (nextOffset < allEntries.length) {
      return { tasks, nextCursor: String(nextOffset) };
    }
    return { tasks };
  }

  /**
   * Retrieves a task's result payload. When `opts.wait` is `true` and the task is still active,
   * awaits completion (or failure/cancellation) before returning.
   * Returns `null` if the task does not exist or has expired.
   */
  async getTaskResult(
    taskId: string,
    opts: GetTaskResultOptions = {},
  ): Promise<McpTaskResult | null> {
    this.pruneExpired();
    const entry = this.tasks.get(taskId);
    if (!entry) return null;
    this.touch(entry);

    if (opts.wait && !isTerminalStatus(entry.status)) {
      if (typeof opts.timeoutMs === "number" && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            entry.donePromise,
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, opts.timeoutMs);
            }),
          ]);
        } finally {
          if (timer !== undefined) {
            clearTimeout(timer);
          }
        }
      } else {
        await entry.donePromise;
      }
      this.touch(entry);
    }

    const response: McpTaskResult = {
      taskId: entry.taskId,
      status: entry.status,
      statusMessage: entry.statusMessage,
    };

    if (entry.status === "completed") {
      response.result = entry.result;
    } else if (entry.status === "failed") {
      response.error = entry.error;
    }

    return response;
  }

  /**
   * Cooperatively cancels an active task via `AbortController.abort()` and marks it `"cancelled"`.
   * Returns the updated task metadata, or `null` if the task does not exist or has expired.
   */
  cancelTask(taskId: string, reason?: string): McpTaskMetadata | null {
    this.pruneExpired();
    const entry = this.tasks.get(taskId);
    if (!entry) return null;
    this.touch(entry);

    if (!isTerminalStatus(entry.status)) {
      const ts = this.now();
      entry.status = "cancelled";
      entry.statusMessage = reason ?? "Task cancelled";
      entry.lastUpdatedAt = new Date(ts).toISOString();
      entry.expiresAtMs = ts + entry.ttl;
      entry.controller.abort(new Error(entry.statusMessage));
      entry.settleDone();
    }

    return toMetadata(entry);
  }

  /**
   * Cancels all active tasks and clears the task store.
   */
  clear(): void {
    for (const entry of this.tasks.values()) {
      if (!isTerminalStatus(entry.status)) {
        entry.status = "cancelled";
        entry.statusMessage = "Task manager cleared";
        entry.controller.abort(new Error("Task manager cleared"));
        entry.settleDone();
      }
    }
    this.tasks.clear();
  }
}

/**
 * Factory creating a bounded `McpTaskManager` for MCP `2026-07-28` Async Tasks.
 */
export function createMcpTaskManager(opts?: McpTaskManagerOptions): McpTaskManager {
  return new McpTaskManager(opts);
}
