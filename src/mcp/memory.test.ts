import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  getPlayerMemoryPath,
  handlePlayerMemory,
  loadPlayerMemory,
  MAX_MEMORY_FILE_BYTES,
  MAX_MEMORY_NOTE_CHARS,
  MAX_MEMORY_NOTES,
  scrubMemorySecrets,
  type PlayerMemoryGetResult,
  type PlayerMemoryRememberResult,
  type PlayerMemorySetProfileResult,
  type PlayerMemoryForgetResult,
  type PlayerMemoryClearResult,
} from "./memory.js";

const tempDirs: string[] = [];

function createTempMemoryPath(filename = "memory.json"): { dir: string; memoryPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "exile-mcp-memory-test-"));
  tempDirs.push(dir);
  return { dir, memoryPath: join(dir, filename) };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
  delete process.env.EXILE_MCP_MEMORY_PATH;
});

describe("player memory system", () => {
  it("isolates storage via opts.memoryPath and EXILE_MCP_MEMORY_PATH", () => {
    const { memoryPath } = createTempMemoryPath("nested/custom-memory.json");
    expect(getPlayerMemoryPath(memoryPath)).toBe(memoryPath);

    process.env.EXILE_MCP_MEMORY_PATH = memoryPath;
    expect(getPlayerMemoryPath()).toBe(memoryPath);

    const res = handlePlayerMemory({ action: "get" }) as PlayerMemoryGetResult;
    expect(res.path).toBe(memoryPath);
    expect(res.profile).toEqual({});
    expect(res.notes).toEqual([]);
    expect(res.count).toBe(0);
    // Reading an empty store should not create a file on disk
    expect(existsSync(memoryPath)).toBe(false);
  });

  it("persists atomically across reads and leaves no .tmp files behind", () => {
    const { dir, memoryPath } = createTempMemoryPath();

    handlePlayerMemory(
      {
        action: "set_profile",
        profile: {
          league: "Conquerors of Wraeclast",
          mode: "SC Trade",
          ascendancy: "Deadeye",
          main_skill: "Lightning Arrow",
          budget_div: 18.5,
        },
      },
      { memoryPath },
    );

    handlePlayerMemory(
      {
        action: "remember",
        category: "goal",
        text: "Craft a +2 arrow Dualstring Bow before Uber Arbiter",
        tags: ["bow", "craft"],
      },
      { memoryPath },
    );

    // No lingering temp files in the directory
    const files = readdirSync(dir);
    expect(files).toEqual(["memory.json"]);

    // Verify valid JSON persisted on disk
    const raw = JSON.parse(readFileSync(memoryPath, "utf8")) as {
      schemaVersion: number;
      profile: Record<string, unknown>;
      notes: unknown[];
    };
    expect(raw.schemaVersion).toBe(1);
    expect(raw.profile.league).toBe("Conquerors of Wraeclast");
    expect(raw.notes).toHaveLength(1);

    // Fresh read sees full state
    const loaded = handlePlayerMemory({ action: "get" }, { memoryPath }) as PlayerMemoryGetResult;
    expect(loaded.profile.ascendancy).toBe("Deadeye");
    expect(loaded.profile.budget_div).toBe(18.5);
    expect(loaded.count).toBe(1);
    expect(loaded.notes[0]?.text).toBe("Craft a +2 arrow Dualstring Bow before Uber Arbiter");
  });

  it("scrubs POESESSID, Bearer, and 32+ hex tokens while preserving local PoB and filter paths", () => {
    const { memoryPath } = createTempMemoryPath();
    const winPobPath = "C:\\Users\\grays\\Documents\\Path of Building (PoE2)\\Builds\\deadeye-la.xml";
    const unixFilterPath = "/Users/grays/Documents/My Games/Path of Exile 2/NeverSinkStrict.filter";
    const fakeHex = "a1b2c3d4e5f60718293a4b5c6d7e8f90";

    const profileRes = handlePlayerMemory(
      {
        action: "set_profile",
        profile: {
          pob_path: winPobPath,
          filter_path: unixFilterPath,
          active_goal: `Check trade with POESESSID=${fakeHex} and Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig`,
        },
      },
      { memoryPath },
    ) as PlayerMemorySetProfileResult;

    expect(profileRes.profile.pob_path).toBe(winPobPath);
    expect(profileRes.profile.filter_path).toBe(unixFilterPath);
    expect(profileRes.profile.active_goal).not.toContain(fakeHex);
    expect(profileRes.profile.active_goal).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(profileRes.profile.active_goal).toContain("[redacted-poesessid]");
    expect(profileRes.profile.active_goal).toContain("[redacted-token]");

    const noteRes = handlePlayerMemory(
      {
        action: "remember",
        category: "general",
        text: `Raw session ${fakeHex} and api_key=supersecret12345 at ${winPobPath}`,
      },
      { memoryPath },
    ) as PlayerMemoryRememberResult;

    expect(noteRes.note.text).not.toContain(fakeHex);
    expect(noteRes.note.text).not.toContain("supersecret12345");
    expect(noteRes.note.text).toContain("[redacted-hex-token]");
    expect(noteRes.note.text).toContain("[redacted-token]");
    expect(noteRes.note.text).toContain(winPobPath);

    // Ensure disk contents also have zero leaked secrets
    const rawDisk = readFileSync(memoryPath, "utf8");
    expect(rawDisk).not.toContain(fakeHex);
    expect(rawDisk).not.toContain("supersecret12345");
    expect(rawDisk).not.toContain("eyJhbGciOiJIUzI1NiJ9");

    // Hyphenated UUIDs are not scrubbed as bare 32+ hex tokens
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    expect(scrubMemorySecrets(`id ${uuid}`)).toBe(`id ${uuid}`);
  });

  it("merges profile fields and clears fields with null or empty string", () => {
    const { memoryPath } = createTempMemoryPath();

    const first = handlePlayerMemory(
      {
        action: "set_profile",
        profile: {
          league: "Conquerors of Wraeclast",
          character_name: "StormDeadeye",
          ascendancy: "Deadeye",
          budget_div: 10,
          farming_strat: "Breach + Delirium T15",
        },
      },
      { memoryPath },
    ) as PlayerMemorySetProfileResult;

    expect(first.updated_fields).toEqual(
      expect.arrayContaining(["league", "character_name", "ascendancy", "budget_div", "farming_strat"]),
    );
    expect(first.profile.updated_at).toBeTruthy();

    // Merge update + clear specific fields with null and ""
    const second = handlePlayerMemory(
      {
        action: "set_profile",
        profile: {
          budget_div: 25,
          farming_strat: "",
          character_name: null,
        },
      },
      { memoryPath },
    ) as PlayerMemorySetProfileResult;

    expect(second.profile.league).toBe("Conquerors of Wraeclast");
    expect(second.profile.ascendancy).toBe("Deadeye");
    expect(second.profile.budget_div).toBe(25);
    expect(second.profile.farming_strat).toBeUndefined();
    expect(second.profile.character_name).toBeUndefined();
    expect(second.cleared_fields).toEqual(expect.arrayContaining(["farming_strat", "character_name"]));

    // Clear budget_div with null
    const third = handlePlayerMemory(
      {
        action: "set_profile",
        profile: { budget_div: null },
      },
      { memoryPath },
    ) as PlayerMemorySetProfileResult;
    expect(third.profile.budget_div).toBeUndefined();

    // Reject negative budget_div
    expect(() =>
      handlePlayerMemory(
        { action: "set_profile", profile: { budget_div: -5 } },
        { memoryPath },
      ),
    ).toThrow(/budget_div/i);
  });

  it("remembers, deduplicates/updates identical text, caps note length, filters, and forgets", () => {
    const { memoryPath } = createTempMemoryPath();
    let tick = 1_700_000_000_000;
    const nowImpl = () => new Date((tick += 1000));

    const n1 = handlePlayerMemory(
      {
        action: "remember",
        category: "craft",
        text: "Always check ilvl 82 breakpoint for T1 flat lightning on bows",
        tags: ["bow", "ilvl", "Bow"], // duplicate tag casing should dedupe
      },
      { memoryPath, nowImpl },
    ) as PlayerMemoryRememberResult;

    expect(n1.deduplicated).toBe(false);
    expect(n1.note.tags).toEqual(["bow", "ilvl"]);

    // Deduplicate case-insensitive identical text and update tags/timestamp
    const n1Dup = handlePlayerMemory(
      {
        action: "remember",
        category: "gear",
        text: "always check ilvl 82 breakpoint for T1 flat lightning on bows",
        tags: ["bow", "breakpoint"],
      },
      { memoryPath, nowImpl },
    ) as PlayerMemoryRememberResult;

    expect(n1Dup.deduplicated).toBe(true);
    expect(n1Dup.note.id).toBe(n1.note.id);
    expect(n1Dup.note.category).toBe("gear");
    expect(n1Dup.note.tags).toEqual(["bow", "breakpoint"]);
    expect(n1Dup.note.created_at).toBe(n1.note.created_at);
    expect(n1Dup.note.updated_at).not.toBe(n1.note.updated_at);
    expect(n1Dup.count).toBe(1);

    // Add another note with >500 chars to verify truncation
    const longText = `Avoid burning ground ${"x".repeat(600)}`;
    const n2 = handlePlayerMemory(
      {
        action: "remember",
        category: "preference",
        text: longText,
        tags: ["waystone"],
      },
      { memoryPath, nowImpl },
    ) as PlayerMemoryRememberResult;
    expect(n2.note.text.length).toBe(MAX_MEMORY_NOTE_CHARS);

    const n3 = handlePlayerMemory(
      {
        action: "remember",
        category: "farm",
        text: "Run Breachstone splinters on T15 towers",
        tags: ["breach"],
      },
      { memoryPath, nowImpl },
    ) as PlayerMemoryRememberResult;

    // Filter by category
    const farmOnly = handlePlayerMemory(
      { action: "get", category: "farm" },
      { memoryPath },
    ) as PlayerMemoryGetResult;
    expect(farmOnly.count).toBe(1);
    expect(farmOnly.total_notes).toBe(3);
    expect(farmOnly.notes[0]?.id).toBe(n3.note.id);

    // Filter by query (matches tag and text)
    const waystoneQuery = handlePlayerMemory(
      { action: "get", query: "waystone" },
      { memoryPath },
    ) as PlayerMemoryGetResult;
    expect(waystoneQuery.count).toBe(1);
    expect(waystoneQuery.notes[0]?.id).toBe(n2.note.id);

    // Forget by id
    const forgotById = handlePlayerMemory(
      { action: "forget", id: n1.note.id },
      { memoryPath },
    ) as PlayerMemoryForgetResult;
    expect(forgotById.removed_count).toBe(1);
    expect(forgotById.removed_ids).toEqual([n1.note.id]);
    expect(forgotById.count).toBe(2);

    // Forget by substring query
    const forgotByQuery = handlePlayerMemory(
      { action: "forget", query: "breachstone" },
      { memoryPath },
    ) as PlayerMemoryForgetResult;
    expect(forgotByQuery.removed_count).toBe(1);
    expect(forgotByQuery.removed_ids).toEqual([n3.note.id]);
    expect(forgotByQuery.count).toBe(1);
  });

  it("enforces the 100-note LRU cap and keeps refreshed notes alive", () => {
    const { memoryPath } = createTempMemoryPath();
    let tick = 1_700_000_000_000;
    const nowImpl = () => new Date((tick += 1000));

    // Insert 100 notes: Note 0 is oldest, Note 99 is newest
    for (let i = 0; i < MAX_MEMORY_NOTES; i++) {
      handlePlayerMemory(
        { action: "remember", category: "general", text: `Note #${i}` },
        { memoryPath, nowImpl },
      );
    }

    // Refresh Note #0 via deduplication so its updated_at becomes newest
    const refreshed = handlePlayerMemory(
      { action: "remember", category: "general", text: "Note #0" },
      { memoryPath, nowImpl },
    ) as PlayerMemoryRememberResult;
    expect(refreshed.deduplicated).toBe(true);
    expect(refreshed.count).toBe(MAX_MEMORY_NOTES);

    // Insert Note #100 -> should evict Note #1 (now the LRU), NOT Note #0
    const overflow = handlePlayerMemory(
      { action: "remember", category: "general", text: "Note #100" },
      { memoryPath, nowImpl },
    ) as PlayerMemoryRememberResult;
    expect(overflow.evicted_count).toBe(1);
    expect(overflow.count).toBe(MAX_MEMORY_NOTES);

    const all = handlePlayerMemory({ action: "get" }, { memoryPath }) as PlayerMemoryGetResult;
    const texts = new Set(all.notes.map((n) => n.text));
    expect(texts.has("Note #0")).toBe(true);
    expect(texts.has("Note #1")).toBe(false);
    expect(texts.has("Note #2")).toBe(true);
    expect(texts.has("Note #100")).toBe(true);
  });

  it("gates clear behind confirm: true and supports scoped clearing", () => {
    const { memoryPath } = createTempMemoryPath();

    handlePlayerMemory(
      { action: "set_profile", profile: { league: "Conquerors of Wraeclast", ascendancy: "Invoker" } },
      { memoryPath },
    );
    handlePlayerMemory(
      { action: "remember", category: "goal", text: "Cap chaos res at 75%" },
      { memoryPath },
    );

    // Missing confirm -> throws and leaves data untouched
    expect(() => handlePlayerMemory({ action: "clear" }, { memoryPath })).toThrow(/confirm: true/i);
    expect(() => handlePlayerMemory({ action: "clear", confirm: false }, { memoryPath })).toThrow(/confirm: true/i);

    const untouched = handlePlayerMemory({ action: "get" }, { memoryPath }) as PlayerMemoryGetResult;
    expect(untouched.profile.ascendancy).toBe("Invoker");
    expect(untouched.count).toBe(1);

    // Clear notes only
    const clearedNotes = handlePlayerMemory(
      { action: "clear", scope: "notes", confirm: true },
      { memoryPath },
    ) as PlayerMemoryClearResult;
    expect(clearedNotes.cleared).toBe(true);
    expect(clearedNotes.scope).toBe("notes");
    expect(clearedNotes.count).toBe(0);
    expect(clearedNotes.profile.ascendancy).toBe("Invoker");

    // Re-add a note, then clear profile only
    handlePlayerMemory(
      { action: "remember", category: "farm", text: "Farm Sekhema relics" },
      { memoryPath },
    );
    const clearedProfile = handlePlayerMemory(
      { action: "clear", scope: "profile", confirm: true },
      { memoryPath },
    ) as PlayerMemoryClearResult;
    expect(clearedProfile.profile).toEqual({});
    expect(clearedProfile.count).toBe(1);

    // Clear all
    const clearedAll = handlePlayerMemory(
      { action: "clear", confirm: true },
      { memoryPath },
    ) as PlayerMemoryClearResult;
    expect(clearedAll.scope).toBe("all");
    expect(clearedAll.profile).toEqual({});
    expect(clearedAll.count).toBe(0);
  });

  it("gracefully degrades on corrupt or oversized memory files", () => {
    const { memoryPath } = createTempMemoryPath();

    // Corrupt JSON
    writeFileSync(memoryPath, "{not valid json", "utf8");
    expect(loadPlayerMemory({ memoryPath })).toEqual({ schemaVersion: 1, profile: {}, notes: [] });

    // Oversized file (>256 KiB)
    writeFileSync(memoryPath, "x".repeat(MAX_MEMORY_FILE_BYTES + 1024), "utf8");
    expect(loadPlayerMemory({ memoryPath })).toEqual({ schemaVersion: 1, profile: {}, notes: [] });
  });
});
