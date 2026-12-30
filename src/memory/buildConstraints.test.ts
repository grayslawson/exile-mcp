import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  handlePlayerMemory,
  renderPlayerMemoryContext,
  type PlayerMemoryClearConstraintsResult,
  type PlayerMemoryGetConstraintsResult,
  type PlayerMemoryGetResult,
  type PlayerMemorySetConstraintsResult,
} from "../mcp/memory.js";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import {
  applyConstraintsToTradeParams,
  BuildConstraintsZodSchema,
  clearBuildConstraints,
  getBuildConstraintsPath,
  loadBuildConstraints,
  MAX_BUILD_CONSTRAINTS_FILE_BYTES,
  mergeBuildConstraints,
  saveBuildConstraints,
  validateBuildConstraints,
  type BuildConstraints,
} from "./buildConstraints.js";

const tempDirs: string[] = [];

function createTempMemoryPath(filename = "memory.json"): { dir: string; memoryPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "exile-mcp-constraints-test-"));
  tempDirs.push(dir);
  return { dir, memoryPath: join(dir, filename) };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
  delete process.env.EXILE_MCP_MEMORY_PATH;
});

describe("buildConstraints", () => {
  it("stores constraints alongside memory.json and writes atomically with no leftover temp files", () => {
    const { dir, memoryPath } = createTempMemoryPath();
    const expectedPath = join(dir, "build-constraints.json");
    expect(getBuildConstraintsPath(memoryPath)).toBe(expectedPath);
    expect(loadBuildConstraints("default", { memoryPath })).toBeNull();
    expect(existsSync(expectedPath)).toBe(false);

    const constraints: BuildConstraints = {
      locked_gems: ["Stun II on Sandblast", "Stun II on Sandblast", "Shock and Awe"],
      locked_slots: ["Belt", "belt"],
      min_rarity_pct: 100,
      banned_base_types: ["es", "armour_es", "evasion_es"],
      min_armour: 12000,
      min_life: 2400,
      min_ele_overcap_pct: 15,
      never_divine: ["Mageblood"],
      notes: ["Keep Shroud active"],
    };

    const saved = saveBuildConstraints(constraints, "StormTitan", { memoryPath });
    expect(saved.character).toBe("StormTitan");
    expect(saved.path).toBe(expectedPath);
    expect(readdirSync(dir)).toEqual(["build-constraints.json"]);

    const loaded = loadBuildConstraints("stormtitan", { memoryPath });
    expect(loaded).toEqual({
      locked_gems: ["Stun II on Sandblast", "Shock and Awe"],
      locked_slots: ["Belt"],
      min_rarity_pct: 100,
      banned_base_types: ["es", "armour_es", "evasion_es"],
      min_armour: 12000,
      min_life: 2400,
      min_ele_overcap_pct: 15,
      never_divine: ["Mageblood"],
      notes: ["Keep Shroud active"],
    });
    expect(loadBuildConstraints("OtherChar", { memoryPath })).toBeNull();

    const cleared = clearBuildConstraints("STORMTITAN", { memoryPath });
    expect(cleared.cleared).toBe(true);
    expect(loadBuildConstraints("StormTitan", { memoryPath })).toBeNull();
  });

  it("uses active_character from memory.json when characterOrDefault is omitted", () => {
    const { memoryPath } = createTempMemoryPath();
    handlePlayerMemory(
      { action: "switch_character", character: "RarityHunter", ascendancy: "Deadeye" },
      { memoryPath },
    );

    saveBuildConstraints({ min_rarity_pct: 120, never_divine: ["Mageblood"] }, undefined, { memoryPath });
    expect(loadBuildConstraints(undefined, { memoryPath })).toEqual({
      min_rarity_pct: 120,
      never_divine: ["Mageblood"],
    });
    expect(loadBuildConstraints("RarityHunter", { memoryPath })).toEqual({
      min_rarity_pct: 120,
      never_divine: ["Mageblood"],
    });

    // Switching character isolates constraints
    handlePlayerMemory(
      { action: "switch_character", character: "AltChar", ascendancy: "Invoker" },
      { memoryPath },
    );
    expect(loadBuildConstraints(undefined, { memoryPath })).toBeNull();
  });

  it("validates types, rejects negative/non-finite numbers, and scrubs secrets", () => {
    const fakeHex = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
    const cleaned = validateBuildConstraints({
      locked_gems: ["  Stun II  ", "", "stun ii"],
      notes: [`Trade POESESSID=${fakeHex} token=supersecret999`],
      min_rarity_pct: 100.256,
    });
    expect(cleaned.locked_gems).toEqual(["Stun II"]);
    expect(cleaned.min_rarity_pct).toBe(100.26);
    expect(cleaned.notes?.[0]).not.toContain(fakeHex);
    expect(cleaned.notes?.[0]).not.toContain("supersecret999");
    expect(cleaned.notes?.[0]).toContain("[redacted-poesessid]");

    expect(() => validateBuildConstraints(null)).toThrow(/object/i);
    expect(() => validateBuildConstraints([])).toThrow(/object/i);
    expect(() => validateBuildConstraints({ min_rarity_pct: -1 })).toThrow(/min_rarity_pct/i);
    expect(() => validateBuildConstraints({ min_armour: Number.NaN })).toThrow(/min_armour/i);
    expect(() => validateBuildConstraints({ min_life: Number.POSITIVE_INFINITY })).toThrow(/min_life/i);
    expect(() => validateBuildConstraints({ min_ele_overcap_pct: -5 })).toThrow(/min_ele_overcap_pct/i);
    expect(() => validateBuildConstraints({ locked_gems: "not-an-array" })).toThrow(/locked_gems/i);
    expect(() => validateBuildConstraints({ banned_base_types: [123] })).toThrow(/banned_base_types/i);
  });

  it("gracefully degrades on corrupt or oversized build-constraints.json", () => {
    const { memoryPath } = createTempMemoryPath();
    const constraintsPath = getBuildConstraintsPath(memoryPath);

    writeFileSync(constraintsPath, "{corrupt json", "utf8");
    expect(loadBuildConstraints("default", { memoryPath })).toBeNull();

    writeFileSync(constraintsPath, "x".repeat(MAX_BUILD_CONSTRAINTS_FILE_BYTES + 128), "utf8");
    expect(loadBuildConstraints("default", { memoryPath })).toBeNull();
  });

  it("exports BuildConstraintsZodSchema and wraps read-modify-write cycles with advisory locks", () => {
    const { dir, memoryPath } = createTempMemoryPath();
    const lockPath = `${getBuildConstraintsPath(memoryPath)}.lock`;

    expect(BuildConstraintsZodSchema.safeParse({ min_life: 2000 }).success).toBe(true);
    expect(BuildConstraintsZodSchema.safeParse({ min_life: -5 }).success).toBe(false);

    // Normal save + clear leave no .lock file behind and preserve sibling characters.
    saveBuildConstraints({ min_life: 2200 }, "CharA", { memoryPath });
    saveBuildConstraints({ min_armour: 8000 }, "CharB", { memoryPath });
    expect(existsSync(lockPath)).toBe(false);
    expect(readdirSync(dir)).toEqual(["build-constraints.json"]);
    expect(loadBuildConstraints("CharA", { memoryPath })?.min_life).toBe(2200);
    expect(loadBuildConstraints("CharB", { memoryPath })?.min_armour).toBe(8000);

    // Stale lockfile (older than 5s) is safely taken over and cleaned up.
    writeFileSync(lockPath, JSON.stringify({ pid: 99999, ts: 0, token: "stale-token" }), "utf8");
    const futureNow = () => new Date(Date.now() + 60_000);
    saveBuildConstraints({ min_rarity_pct: 75 }, "CharC", { memoryPath, nowImpl: futureNow });
    expect(existsSync(lockPath)).toBe(false);
    expect(loadBuildConstraints("CharC", { memoryPath })?.min_rarity_pct).toBe(75);
    expect(loadBuildConstraints("CharA", { memoryPath })?.min_life).toBe(2200);

    clearBuildConstraints("CharB", { memoryPath });
    expect(existsSync(lockPath)).toBe(false);
    expect(loadBuildConstraints("CharB", { memoryPath })).toBeNull();
    expect(loadBuildConstraints("CharA", { memoryPath })?.min_life).toBe(2200);
    expect(loadBuildConstraints("CharC", { memoryPath })?.min_rarity_pct).toBe(75);
  });

  it("merges constraints cleanly", () => {
    const merged = mergeBuildConstraints(
      { locked_gems: ["Stun II"], min_rarity_pct: 100, never_divine: ["Mageblood"] },
      { min_rarity_pct: 150, banned_base_types: ["es"] },
    );
    expect(merged).toEqual({
      locked_gems: ["Stun II"],
      min_rarity_pct: 150,
      never_divine: ["Mageblood"],
      banned_base_types: ["es"],
    });
  });

  it("injects max_es: 0 when es/armour_es/evasion_es is banned unless caller overrides or targets non-armour", () => {
    const original: Record<string, unknown> = { category: "armour.chest" };
    const r1 = applyConstraintsToTradeParams(original, { banned_base_types: ["es"] });
    expect(r1.params.max_es).toBe(0);
    expect(original.max_es).toBeUndefined(); // does not mutate caller object
    expect(r1.applied_constraints).toEqual(["max_es=0 (banned_base_types: es)"]);

    expect(
      applyConstraintsToTradeParams({ category: "armour.gloves" }, { banned_base_types: ["armour_es"] }).params.max_es,
    ).toBe(0);
    expect(
      applyConstraintsToTradeParams({ category: "armour.boots" }, { banned_base_types: ["evasion/es"] }).params.max_es,
    ).toBe(0);
    expect(applyConstraintsToTradeParams({}, { banned_base_types: ["armour_es"] }).params.max_es).toBe(0);

    // Caller explicitly set flat max_es -> respect caller
    const explicitFlat = applyConstraintsToTradeParams(
      { category: "armour.chest", max_es: 50 },
      { banned_base_types: ["es"] },
    );
    expect(explicitFlat.params.max_es).toBe(50);
    expect(explicitFlat.applied_constraints).toEqual([]);

    // Caller explicitly set nested equipment_filters.filters.es.max -> respect caller
    const explicitNested = applyConstraintsToTradeParams(
      { category: "armour.chest", filters: { equipment_filters: { filters: { es: { max: 20 } } } } },
      { banned_base_types: ["es"] },
    );
    expect(explicitNested.params.max_es).toBeUndefined();
    expect(explicitNested.applied_constraints).toEqual([]);

    // Caller explicitly requested min_es > 0 -> do not create impossible query
    const explicitMinEs = applyConstraintsToTradeParams(
      { category: "armour.chest", min_es: 300 },
      { banned_base_types: ["es"] },
    );
    expect(explicitMinEs.params.max_es).toBeUndefined();
    expect(explicitMinEs.applied_constraints).toEqual([]);

    // Non-armour category -> skip max_es injection
    const bow = applyConstraintsToTradeParams({ category: "weapon.bow" }, { banned_base_types: ["es"] });
    expect(bow.params.max_es).toBeUndefined();
    expect(bow.applied_constraints).toEqual([]);
  });

  it("wires set_constraints, get_constraints, clear_constraints into poe2_memory and auto-applies in poe2_trade_url", async () => {
    const { memoryPath } = createTempMemoryPath();
    process.env.EXILE_MCP_MEMORY_PATH = memoryPath;

    const handle = createExileMcpMcpHandler({ allowLocalFiles: true });

    const setRes = await handle({
      jsonrpc: "2.0",
      id: "sc-1",
      method: "tools/call",
      params: {
        name: "poe2_memory",
        arguments: {
          action: "set_constraints",
          payload: {
            constraints: {
              locked_gems: ["Stun II on Sandblast"],
              min_rarity_pct: 100,
              banned_base_types: ["es", "armour_es", "evasion_es"],
              never_divine: ["Mageblood"],
            },
          },
        },
      },
    });
    const setData = (setRes?.result as { structuredContent: PlayerMemorySetConstraintsResult }).structuredContent;
    expect(setData.action).toBe("set_constraints");
    expect(setData.constraints.min_rarity_pct).toBe(100);
    expect(existsSync(getBuildConstraintsPath(memoryPath))).toBe(true);

    // Raw JSON on disk matches
    const disk = JSON.parse(readFileSync(getBuildConstraintsPath(memoryPath), "utf8")) as {
      schemaVersion: number;
      characters: Record<string, BuildConstraints>;
    };
    expect(disk.schemaVersion).toBe(1);
    expect(disk.characters.default?.never_divine).toEqual(["Mageblood"]);

    // poe2_memory get includes build_constraints
    const memGet = handlePlayerMemory({ action: "get" }, { memoryPath }) as PlayerMemoryGetResult;
    expect(memGet.build_constraints?.min_rarity_pct).toBe(100);
    expect(renderPlayerMemoryContext({ schemaVersion: 2, active_character: "default", characters: {}, profile: {}, notes: [], crafts: [], upgrades: [] }, memGet.build_constraints)).toContain("Constraints:");

    // get_constraints returns stored constraints
    const getRes = await handle({
      jsonrpc: "2.0",
      id: "gc-1",
      method: "tools/call",
      params: { name: "poe2_memory", arguments: { action: "get_constraints" } },
    });
    const getData = (getRes?.result as { structuredContent: PlayerMemoryGetConstraintsResult }).structuredContent;
    expect(getData.has_constraints).toBe(true);
    expect(getData.constraints.locked_gems).toEqual(["Stun II on Sandblast"]);

    // poe2_trade_url auto-injects max_es: 0 and attaches active_constraints + applied_constraints
    const tradeRes = await handle({
      jsonrpc: "2.0",
      id: "tu-1",
      method: "tools/call",
      params: {
        name: "poe2_trade_url",
        arguments: { category: "armour.chest", min_life: 90 },
      },
    });
    const tradeData = (
      tradeRes?.result as {
        structuredContent: {
          query: { query: { filters: { equipment_filters?: { filters: { es?: { max?: number } } } } } };
          active_constraints?: BuildConstraints;
          applied_constraints?: string[];
        };
      }
    ).structuredContent;
    expect(tradeData.query.query.filters.equipment_filters?.filters.es?.max).toBe(0);
    expect(tradeData.active_constraints?.min_rarity_pct).toBe(100);
    expect(tradeData.applied_constraints).toEqual(["max_es=0 (banned_base_types: es, armour_es, evasion_es)"]);

    // Explicit max_es overrides auto-injection while still surfacing active_constraints
    const overrideRes = await handle({
      jsonrpc: "2.0",
      id: "tu-2",
      method: "tools/call",
      params: {
        name: "poe2_trade_url",
        arguments: { category: "armour.chest", filters: { max_es: 25 } },
      },
    });
    const overrideData = (
      overrideRes?.result as {
        structuredContent: {
          query: { query: { filters: { equipment_filters?: { filters: { es?: { max?: number } } } } } };
          active_constraints?: BuildConstraints;
          applied_constraints?: string[];
        };
      }
    ).structuredContent;
    expect(overrideData.query.query.filters.equipment_filters?.filters.es?.max).toBe(25);
    expect(overrideData.active_constraints?.never_divine).toEqual(["Mageblood"]);
    expect(overrideData.applied_constraints).toBeUndefined();

    // clear_constraints removes constraints
    const clearRes = await handle({
      jsonrpc: "2.0",
      id: "cc-1",
      method: "tools/call",
      params: { name: "poe2_memory", arguments: { action: "clear_constraints" } },
    });
    const clearData = (clearRes?.result as { structuredContent: PlayerMemoryClearConstraintsResult }).structuredContent;
    expect(clearData.cleared).toBe(true);

    const afterClear = await handle({
      jsonrpc: "2.0",
      id: "gc-2",
      method: "tools/call",
      params: { name: "poe2_memory", arguments: { action: "get_constraints" } },
    });
    expect(
      (afterClear?.result as { structuredContent: PlayerMemoryGetConstraintsResult }).structuredContent.has_constraints,
    ).toBe(false);
  });

  it("enforces constraints on poe2_whatif and poe2_trade_search outputs without exceeding 48 KB", async () => {
    const { memoryPath } = createTempMemoryPath();
    process.env.EXILE_MCP_MEMORY_PATH = memoryPath;

    const origFetch = globalThis.fetch;
    let capturedSearchBody: Record<string, unknown> | null = null;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/trade2/search/")) {
        capturedSearchBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(JSON.stringify({ id: "Q_CON", total: 0, result: [] }), { status: 200 });
      }
      if (url.includes("/api/trade2/data/stats")) {
        return new Response(JSON.stringify({ result: [] }), { status: 200 });
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      saveBuildConstraints(
        {
          locked_slots: ["Belt"],
          banned_base_types: ["es"],
          min_rarity_pct: 100,
        },
        undefined,
        { memoryPath },
      );

      const handle = createExileMcpMcpHandler({ allowLocalFiles: true });
      const searchRes = await handle({
        jsonrpc: "2.0",
        id: "ts-1",
        method: "tools/call",
        params: {
          name: "poe2_trade_search",
          arguments: { category: "armour.gloves", limit: 3, zero_result_recovery: false },
        },
      });
      const searchSc = (searchRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
      expect(JSON.stringify(searchSc).length).toBeLessThan(48_000);
      expect((searchSc.active_constraints as BuildConstraints)?.min_rarity_pct).toBe(100);
      expect(searchSc.applied_constraints).toEqual(["max_es=0 (banned_base_types: es)"]);
      const eqFilters = (
        (capturedSearchBody?.query as Record<string, unknown> | undefined)?.filters as
          | Record<string, unknown>
          | undefined
      )?.equipment_filters as { filters?: { es?: { max?: number } } } | undefined;
      expect(eqFilters?.filters?.es?.max).toBe(0);

      // Verify poe2_whatif attaches active_constraints while staying under 48 KB
      const pobPath = resolve(
        dirname(fileURLToPath(import.meta.url)),
        "../eval/fixtures/pobs/deadeye-lightning-arrow.pob",
      );
      const whatIfRes = await handle({
        jsonrpc: "2.0",
        id: "wi-1",
        method: "tools/call",
        params: {
          name: "poe2_whatif",
          arguments: { code_or_xml: pobPath },
        },
      });
      const whatIfSc = (whatIfRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
      expect(JSON.stringify(whatIfSc).length).toBeLessThan(48_000);
      expect((whatIfSc.active_constraints as BuildConstraints)?.locked_slots).toEqual(["Belt"]);
      expect((whatIfSc.active_constraints as BuildConstraints)?.min_rarity_pct).toBe(100);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
