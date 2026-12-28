import { describe, expect, it } from "vitest";
import {
  ASYNC_CAPABLE_TOOLS,
  createMcpTaskManager,
  DEFAULT_MAX_TASKS,
  DEFAULT_TASK_TTL_MS,
  MCP_TASKS_EXTENSION_ID,
} from "./tasks.js";

function createDeferred<T = unknown>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("MCP 2026-07-28 Async Tasks (src/mcp/tasks.ts)", () => {
  it("exports spec constants and async-capable tool set", () => {
    expect(MCP_TASKS_EXTENSION_ID).toBe("io.modelcontextprotocol/tasks");
    expect(DEFAULT_MAX_TASKS).toBe(100);
    expect(DEFAULT_TASK_TTL_MS).toBe(30 * 60 * 1000);

    expect(ASYNC_CAPABLE_TOOLS).toEqual(
      new Set([
        "poe2_price_batch",
        "poe2_trade_upgrade",
        "poe2_pob_roadmap",
        "poe2_meta_snapshot",
        "poe2_craft_plan",
      ]),
    );
  });

  it("starts async tasks immediately and supports polling and wait-for-result", async () => {
    let clock = Date.parse("2026-07-28T12:00:00.000Z");
    const mgr = createMcpTaskManager({ now: () => clock, pollIntervalMs: 250 });
    const deferred = createDeferred<{ priced: number }>();

    const created = mgr.createTask("poe2_price_batch", async () => deferred.promise);

    expect(created.taskId).toBeTruthy();
    expect(created.status).toBe("working");
    expect(created.statusMessage).toContain("poe2_price_batch");
    expect(created.createdAt).toBe("2026-07-28T12:00:00.000Z");
    expect(created.lastUpdatedAt).toBe("2026-07-28T12:00:00.000Z");
    expect(created.ttl).toBe(DEFAULT_TASK_TTL_MS);
    expect(created.ttlMs).toBe(DEFAULT_TASK_TTL_MS);
    expect(created.pollInterval).toBe(250);
    expect(created.pollIntervalMs).toBe(250);

    // Non-waiting result call returns working immediately
    const interim = await mgr.getTaskResult(created.taskId);
    expect(interim).toMatchObject({
      taskId: created.taskId,
      status: "working",
    });
    expect(interim?.result).toBeUndefined();

    // Waiting result call resolves once the underlying runner finishes
    const waitPromise = mgr.getTaskResult(created.taskId, { wait: true });

    clock += 1500;
    deferred.resolve({ priced: 12 });

    const finalRes = await waitPromise;
    expect(finalRes).toEqual({
      taskId: created.taskId,
      status: "completed",
      statusMessage: "Completed",
      result: { priced: 12 },
    });

    const polled = mgr.getTask(created.taskId);
    expect(polled?.status).toBe("completed");
    expect(polled?.ttlMs).toBe(DEFAULT_TASK_TTL_MS);
    expect(polled?.pollIntervalMs).toBe(250);
    expect(polled?.lastUpdatedAt).toBe("2026-07-28T12:00:01.500Z");
  });

  it("records progress updates, input_required transitions, and ignores updates after completion", async () => {
    let clock = Date.parse("2026-07-28T12:00:00.000Z");
    const mgr = createMcpTaskManager({ now: () => clock });
    const gate = createDeferred<void>();
    let capturedUpdate!: (msg: string, pct?: number) => void;

    const meta = mgr.createTask("poe2_trade_upgrade", async (ctx) => {
      capturedUpdate = ctx.updateProgress;
      clock += 500;
      ctx.updateProgress("Querying Trade2 listings...", 35.5);
      clock += 500;
      ctx.setStatus("input_required", "Confirm league selection");
      await gate.promise;
      clock += 500;
      ctx.setStatus("working", "Scoring candidates...");
      ctx.updateProgress("Finalizing top 5 upgrades", 140); // clamped to 100
      return { upgrades: 5 };
    });

    // Wait a microtask for runner to reach gate.promise
    await Promise.resolve();
    await Promise.resolve();

    const mid = mgr.getTask(meta.taskId);
    expect(mid?.status).toBe("input_required");
    expect(mid?.statusMessage).toBe("Confirm league selection");
    expect(mid?.progress).toBe(35.5);

    gate.resolve();
    const res = await mgr.getTaskResult(meta.taskId, { wait: true });
    expect(res?.status).toBe("completed");
    expect(res?.result).toEqual({ upgrades: 5 });

    const after = mgr.getTask(meta.taskId);
    expect(after?.progress).toBe(100);

    // Late progress updates after completion must be ignored
    capturedUpdate("Late ghost update", 10);
    expect(mgr.getTask(meta.taskId)?.statusMessage).toBe("Completed");
    expect(mgr.getTask(meta.taskId)?.progress).toBe(100);
  });

  it("cooperatively cancels via AbortSignal and never overwrites cancelled state", async () => {
    const mgr = createMcpTaskManager();
    const gate = createDeferred<string>();
    let abortListenerFired = false;
    let observedSignal!: AbortSignal;

    const meta = mgr.createTask("poe2_pob_roadmap", async ({ signal }) => {
      observedSignal = signal;
      signal.addEventListener("abort", () => {
        abortListenerFired = true;
      });
      return await gate.promise;
    });

    await Promise.resolve();
    await Promise.resolve();

    const waitPromise = mgr.getTaskResult(meta.taskId, { wait: true });

    const cancelled = mgr.cancelTask(meta.taskId, "User cancelled roadmap");
    expect(cancelled?.status).toBe("cancelled");
    expect(cancelled?.statusMessage).toBe("User cancelled roadmap");
    expect(observedSignal.aborted).toBe(true);
    expect(abortListenerFired).toBe(true);

    // Waiter unblocks immediately even though `gate` has not resolved yet
    const waitResult = await waitPromise;
    expect(waitResult).toEqual({
      taskId: meta.taskId,
      status: "cancelled",
      statusMessage: "User cancelled roadmap",
    });

    // Even if the runner resolves later, status remains cancelled
    gate.resolve("too late");
    await Promise.resolve();
    await Promise.resolve();
    expect(mgr.getTask(meta.taskId)?.status).toBe("cancelled");
    expect((await mgr.getTaskResult(meta.taskId))?.result).toBeUndefined();
  });

  it("does not overwrite already-completed tasks when cancelTask is called", async () => {
    const mgr = createMcpTaskManager();
    const meta = mgr.createTask("poe2_craft_plan", async () => ({ ev: 42 }));

    await mgr.getTaskResult(meta.taskId, { wait: true });
    const afterCancel = mgr.cancelTask(meta.taskId);
    expect(afterCancel?.status).toBe("completed");
  });

  it("captures async rejections and synchronous throws as failed tasks", async () => {
    const mgr = createMcpTaskManager();

    const asyncErr = Object.assign(new Error("Upstream rate limited"), {
      code: -32001,
      data: { retryAfterMs: 5000 },
    });
    const t1 = mgr.createTask("poe2_meta_snapshot", async () => {
      throw asyncErr;
    });

    const t2 = mgr.createTask("poe2_craft_plan", () => {
      throw new Error("Sync boom");
    });

    const r1 = await mgr.getTaskResult(t1.taskId, { wait: true });
    expect(r1).toEqual({
      taskId: t1.taskId,
      status: "failed",
      statusMessage: "Upstream rate limited",
      error: {
        code: -32001,
        message: "Upstream rate limited",
        data: { retryAfterMs: 5000 },
      },
    });

    const r2 = await mgr.getTaskResult(t2.taskId, { wait: true });
    expect(r2).toEqual({
      taskId: t2.taskId,
      status: "failed",
      statusMessage: "Sync boom",
      error: {
        code: -32603,
        message: "Sync boom",
      },
    });
  });

  it("expires tasks after TTL and aborts expired active tasks", async () => {
    let clock = 1_000_000;
    const mgr = createMcpTaskManager({ ttlMs: 10_000, now: () => clock });
    const neverResolves = createDeferred<void>();
    let activeSignal!: AbortSignal;

    const doneMeta = mgr.createTask("poe2_craft_plan", async () => "ok");
    await mgr.getTaskResult(doneMeta.taskId, { wait: true });

    const activeMeta = mgr.createTask("poe2_price_batch", async ({ signal }) => {
      activeSignal = signal;
      return neverResolves.promise;
    });
    await Promise.resolve();
    await Promise.resolve();

    // Still alive just before TTL
    clock += 9_999;
    expect(mgr.getTask(doneMeta.taskId)?.status).toBe("completed");
    expect(mgr.getTask(activeMeta.taskId)?.status).toBe("working");

    // Expired at TTL boundary
    clock += 1;
    expect(mgr.getTask(doneMeta.taskId)).toBeNull();
    expect(await mgr.getTaskResult(doneMeta.taskId)).toBeNull();
    expect(mgr.cancelTask(doneMeta.taskId)).toBeNull();
    expect(mgr.getTask(activeMeta.taskId)).toBeNull();
    expect(activeSignal.aborted).toBe(true);
    expect(mgr.listTasks().tasks).toEqual([]);
  });

  it("evicts least-recently-used terminal tasks at maxTasks while protecting active tasks", async () => {
    let seq = 0;
    const mgr = createMcpTaskManager({
      maxTasks: 3,
      generateId: () => `task-${++seq}`,
    });

    const t1 = mgr.createTask("poe2_craft_plan", async () => 1);
    const t2 = mgr.createTask("poe2_craft_plan", async () => 2);
    const t3 = mgr.createTask("poe2_craft_plan", async () => 3);

    await mgr.getTaskResult(t1.taskId, { wait: true });
    await mgr.getTaskResult(t2.taskId, { wait: true });
    await mgr.getTaskResult(t3.taskId, { wait: true });

    // Touch t1 so t2 becomes the least-recently-used terminal task
    expect(mgr.getTask(t1.taskId)?.status).toBe("completed");

    const t4 = mgr.createTask("poe2_craft_plan", async () => 4);
    await mgr.getTaskResult(t4.taskId, { wait: true });

    expect(mgr.size).toBe(3);
    expect(mgr.getTask(t2.taskId)).toBeNull();
    expect(mgr.getTask(t1.taskId)?.status).toBe("completed");
    expect(mgr.getTask(t3.taskId)?.status).toBe("completed");
    expect(mgr.getTask(t4.taskId)?.status).toBe("completed");

    // When all maxTasks slots are active working tasks, creating another throws
    mgr.clear();
    const blockers = [createDeferred<void>(), createDeferred<void>(), createDeferred<void>()];
    mgr.createTask("poe2_price_batch", () => blockers[0].promise);
    mgr.createTask("poe2_price_batch", () => blockers[1].promise);
    mgr.createTask("poe2_price_batch", () => blockers[2].promise);

    expect(() => mgr.createTask("poe2_price_batch", async () => "overflow")).toThrow(
      /task limit reached/i,
    );
    mgr.clear();
  });

  it("paginates listTasks with cursors and handles unknown taskIds cleanly", async () => {
    let seq = 0;
    const mgr = createMcpTaskManager({
      pageSize: 2,
      generateId: () => `t-${++seq}`,
    });

    mgr.createTask("poe2_craft_plan", async () => 1);
    mgr.createTask("poe2_craft_plan", async () => 2);
    mgr.createTask("poe2_craft_plan", async () => 3);

    const page1 = mgr.listTasks();
    expect(page1.tasks.map((t) => t.taskId)).toEqual(["t-1", "t-2"]);
    expect(page1.nextCursor).toBe("2");

    const page2 = mgr.listTasks(page1.nextCursor);
    expect(page2.tasks.map((t) => t.taskId)).toEqual(["t-3"]);
    expect(page2.nextCursor).toBeUndefined();

    // Invalid cursor returns empty list safely
    expect(mgr.listTasks("not-a-cursor")).toEqual({ tasks: [] });
    expect(mgr.listTasks("-1")).toEqual({ tasks: [] });

    // Unknown taskId handling
    expect(mgr.getTask("does-not-exist")).toBeNull();
    expect(await mgr.getTaskResult("does-not-exist")).toBeNull();
    expect(await mgr.getTaskResult("does-not-exist", { wait: true })).toBeNull();
    expect(mgr.cancelTask("does-not-exist")).toBeNull();
  });

  it("respects timeoutMs when waiting on an active task", async () => {
    const mgr = createMcpTaskManager();
    const gate = createDeferred<string>();
    const meta = mgr.createTask("poe2_meta_snapshot", () => gate.promise);

    const timedOut = await mgr.getTaskResult(meta.taskId, { wait: true, timeoutMs: 20 });
    expect(timedOut?.status).toBe("working");
    expect(timedOut?.result).toBeUndefined();

    gate.resolve("done");
    const completed = await mgr.getTaskResult(meta.taskId, { wait: true });
    expect(completed?.status).toBe("completed");
    expect(completed?.result).toBe("done");
  });
});
