import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getPlayerMemoryPath,
  handlePlayerMemory,
  loadPlayerMemory,
  MAX_MEMORY_CRAFTS,
  MAX_MEMORY_FILE_BYTES,
  MAX_MEMORY_NOTE_CHARS,
  MAX_MEMORY_NOTES,
  MAX_MEMORY_UPGRADES,
  MEMORY_SCHEMA_VERSION,
  renderPlayerMemoryContext,
  scrubMemorySecrets,
  type PlayerMemoryClearResult,
  type PlayerMemoryExportResult,
  type PlayerMemoryForgetResult,
  type PlayerMemoryGetResult,
  type PlayerMemoryImportResult,
  type PlayerMemoryListCharactersResult,
  type PlayerMemoryRecordCraftResult,
  type PlayerMemoryRecordUpgradeResult,
  type PlayerMemoryRememberResult,
  type PlayerMemorySetProfileResult,
  type PlayerMemorySwitchCharacterResult,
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
    expect(raw.schemaVersion).toBe(MEMORY_SCHEMA_VERSION);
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

    const expectedEmpty = {
      schemaVersion: MEMORY_SCHEMA_VERSION,
      active_character: "default",
      characters: {},
      profile: {},
      notes: [],
      crafts: [],
      upgrades: [],
    };

    // Corrupt JSON
    writeFileSync(memoryPath, "{not valid json", "utf8");
    expect(loadPlayerMemory({ memoryPath })).toEqual(expectedEmpty);

    // Oversized file (>256 KiB)
    writeFileSync(memoryPath, "x".repeat(MAX_MEMORY_FILE_BYTES + 1024), "utf8");
    expect(loadPlayerMemory({ memoryPath })).toEqual(expectedEmpty);
  });

  it("migrates schema v1 memory files cleanly to v2 with synced active profile and secret scrubbing", () => {
    const { memoryPath } = createTempMemoryPath();
    const fakeHex = "f0e1d2c3b4a5968778695a4b3c2d1e0f";
    const v1Doc = {
      schemaVersion: 1,
      profile: {
        league: "Dawn of the Hunt",
        character_name: "HuntDeadeye",
        ascendancy: "Deadeye",
        main_skill: "Lightning Arrow",
        budget_div: 12.5,
        active_goal: `Check trade POESESSID=${fakeHex}`,
      },
      notes: [
        {
          id: "mem_v1_1",
          category: "goal",
          text: "Hit 75 chaos res before T16",
          tags: ["res"],
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
        },
      ],
    };
    writeFileSync(memoryPath, JSON.stringify(v1Doc, null, 2), "utf8");

    const migrated = loadPlayerMemory({ memoryPath });
    expect(migrated.schemaVersion).toBe(2);
    expect(migrated.active_character).toBe("HuntDeadeye");
    expect(migrated.profile.ascendancy).toBe("Deadeye");
    expect(migrated.profile.active_goal).toContain("[redacted-poesessid]");
    expect(migrated.profile.active_goal).not.toContain(fakeHex);
    expect(migrated.characters.HuntDeadeye).toEqual(migrated.profile);
    expect(migrated.notes).toHaveLength(1);
    expect(migrated.notes[0]?.league).toBe("Dawn of the Hunt");
    expect(migrated.notes[0]?.character).toBe("HuntDeadeye");
    expect(migrated.crafts).toEqual([]);
    expect(migrated.upgrades).toEqual([]);

    // Persisting after an update writes v2 cleanly without losing migrated data
    handlePlayerMemory({ action: "set_profile", profile: { budget_div: 15 } }, { memoryPath });
    const rawDisk = JSON.parse(readFileSync(memoryPath, "utf8")) as { schemaVersion: number; active_character: string };
    expect(rawDisk.schemaVersion).toBe(2);
    expect(rawDisk.active_character).toBe("HuntDeadeye");
  });

  it("supports multi-character switching, case-insensitive lookup, listing, and scoped reads", () => {
    const { memoryPath } = createTempMemoryPath();

    const s1 = handlePlayerMemory(
      {
        action: "switch_character",
        character: "StormDeadeye",
        league: "Conquerors of Wraeclast",
        ascendancy: "Deadeye",
        main_skill: "Lightning Arrow",
        budget_div: 20,
      },
      { memoryPath },
    ) as PlayerMemorySwitchCharacterResult;
    expect(s1.created).toBe(true);
    expect(s1.active_character).toBe("StormDeadeye");
    expect(s1.profile.ascendancy).toBe("Deadeye");

    handlePlayerMemory(
      { action: "remember", category: "goal", text: "Cap crit on Dualstring Bow" },
      { memoryPath },
    );

    const s2 = handlePlayerMemory(
      {
        action: "switch_character",
        character: "ArbiterInvoker",
        league: "Conquerors of Wraeclast",
        ascendancy: "Invoker",
        main_skill: "Ice Strike",
        budget_div: 50,
      },
      { memoryPath },
    ) as PlayerMemorySwitchCharacterResult;
    expect(s2.created).toBe(true);
    expect(s2.previous_character).toBe("StormDeadeye");
    expect(s2.character_count).toBe(2);

    handlePlayerMemory(
      { action: "remember", category: "gear", text: "Craft +3 melee amulet" },
      { memoryPath },
    );

    const list = handlePlayerMemory({ action: "list_characters" }, { memoryPath }) as PlayerMemoryListCharactersResult;
    expect(list.count).toBe(2);
    expect(list.active_character).toBe("ArbiterInvoker");
    expect(list.characters[0]?.name).toBe("ArbiterInvoker");
    expect(list.characters[0]?.active).toBe(true);
    expect(list.characters[1]?.name).toBe("StormDeadeye");
    expect(list.characters[1]?.main_skill).toBe("Lightning Arrow");

    // Case-insensitive switch back reuses existing profile
    const back = handlePlayerMemory(
      { action: "switch_character", character: "stormdeadeye" },
      { memoryPath },
    ) as PlayerMemorySwitchCharacterResult;
    expect(back.created).toBe(false);
    expect(back.active_character).toBe("StormDeadeye");
    expect(back.profile.budget_div).toBe(20);

    // Filter get by character
    const invokerOnly = handlePlayerMemory(
      { action: "get", character: "ArbiterInvoker" },
      { memoryPath },
    ) as PlayerMemoryGetResult;
    expect(invokerOnly.profile.ascendancy).toBe("Invoker");
    expect(invokerOnly.notes.map((n) => n.text)).toEqual(["Craft +3 melee amulet"]);
  });

  it("manages craft and upgrade ledgers with spend accumulation, secret scrubbing, and caps", () => {
    const { memoryPath } = createTempMemoryPath();
    let tick = 1_700_000_000_000;
    const nowImpl = () => new Date((tick += 1000));
    const fakeHex = "0123456789abcdef0123456789abcdef";

    handlePlayerMemory(
      { action: "set_profile", profile: { league: "Conquerors of Wraeclast", ascendancy: "Deadeye" } },
      { memoryPath, nowImpl },
    );

    // Create craft
    const c1 = handlePlayerMemory(
      {
        action: "record_craft",
        base: "Dualstring Bow",
        ilvl: 82,
        target_mods: ["+2 Arrows", "T1 Flat Lightning"],
        spent_div: 5.5,
        bailout_div: 25,
        notes: `Check craft POESESSID=${fakeHex}`,
      },
      { memoryPath, nowImpl },
    ) as PlayerMemoryRecordCraftResult;
    expect(c1.created).toBe(true);
    expect(c1.craft.spent_div).toBe(5.5);
    expect(c1.craft.bailout_div).toBe(25);
    expect(c1.craft.status).toBe("active");
    expect(c1.craft.notes).toContain("[redacted-poesessid]");
    expect(c1.craft.notes).not.toContain(fakeHex);

    // Update craft by base and accumulate spend with add_spent_div
    const c1Update = handlePlayerMemory(
      {
        action: "record_craft",
        base: "dualstring bow",
        add_spent_div: 4.25,
      },
      { memoryPath, nowImpl },
    ) as PlayerMemoryRecordCraftResult;
    expect(c1Update.created).toBe(false);
    expect(c1Update.craft.id).toBe(c1.craft.id);
    expect(c1Update.craft.spent_div).toBe(9.75);
    expect(c1Update.craft.bailout_div).toBe(25);

    // Clear bailout_div and mark completed by id
    const c1Done = handlePlayerMemory(
      {
        action: "record_craft",
        id: c1.craft.id,
        bailout_div: null,
        status: "completed",
      },
      { memoryPath, nowImpl },
    ) as PlayerMemoryRecordCraftResult;
    expect(c1Done.craft.status).toBe("completed");
    expect(c1Done.craft.bailout_div).toBeUndefined();

    // Record upgrades (positive and negative deltas)
    const u1 = handlePlayerMemory(
      {
        action: "record_upgrade",
        slot: "Bow",
        item_summary: "920 eDPS +2 arrow Dualstring Bow",
        price_div: 22,
        dps_delta_pct: 18.4,
        ehp_delta_pct: -2.1,
        provenance: "pob_sync",
      },
      { memoryPath, nowImpl },
    ) as PlayerMemoryRecordUpgradeResult;
    expect(u1.upgrade.provenance).toBe("pob_sync");
    expect(u1.upgrade.dps_delta_pct).toBe(18.4);
    expect(u1.upgrade.ehp_delta_pct).toBe(-2.1);

    // Default get hides completed craft; include_archived shows it
    const activeOnly = handlePlayerMemory({ action: "get" }, { memoryPath }) as PlayerMemoryGetResult;
    expect(activeOnly.crafts).toHaveLength(0);
    expect(activeOnly.archived_crafts_count).toBe(1);
    expect(activeOnly.upgrades).toHaveLength(1);

    const withArchived = handlePlayerMemory(
      { action: "get", include_archived: true },
      { memoryPath },
    ) as PlayerMemoryGetResult;
    expect(withArchived.crafts).toHaveLength(1);

    // Forget craft and upgrade by id
    const forgotCraft = handlePlayerMemory({ action: "forget", id: c1.craft.id }, { memoryPath }) as PlayerMemoryForgetResult;
    expect(forgotCraft.removed_count).toBe(1);
    const forgotUpg = handlePlayerMemory({ action: "forget", id: u1.upgrade.id }, { memoryPath }) as PlayerMemoryForgetResult;
    expect(forgotUpg.removed_count).toBe(1);

    // Enforce MAX_MEMORY_CRAFTS cap (evicting non-active first)
    handlePlayerMemory(
      { action: "record_craft", base: "KeepActiveBase", status: "active", spent_div: 1 },
      { memoryPath, nowImpl },
    );
    for (let i = 0; i < MAX_MEMORY_CRAFTS; i++) {
      handlePlayerMemory(
        { action: "record_craft", base: `CraftBase-${i}`, status: i === 0 ? "abandoned" : "active", spent_div: 1 },
        { memoryPath, nowImpl },
      );
    }
    const craftState = handlePlayerMemory({ action: "get", include_archived: true }, { memoryPath }) as PlayerMemoryGetResult;
    expect(craftState.total_crafts).toBe(MAX_MEMORY_CRAFTS);
    expect(craftState.crafts.some((c) => c.base === "KeepActiveBase")).toBe(true);
    expect(craftState.crafts.some((c) => c.base === "CraftBase-0")).toBe(false);

    // Enforce MAX_MEMORY_UPGRADES cap
    for (let i = 0; i < MAX_MEMORY_UPGRADES + 5; i++) {
      handlePlayerMemory(
        { action: "record_upgrade", slot: "Ring", item_summary: `Upgrade #${i}` },
        { memoryPath, nowImpl },
      );
    }
    const upgState = handlePlayerMemory({ action: "get" }, { memoryPath }) as PlayerMemoryGetResult;
    expect(upgState.total_upgrades).toBe(MAX_MEMORY_UPGRADES);
    expect(upgState.upgrades.some((u) => u.item_summary === "Upgrade #0")).toBe(false);
    expect(upgState.upgrades.some((u) => u.item_summary === `Upgrade #${MAX_MEMORY_UPGRADES + 4}`)).toBe(true);
  });

  it("auto-archives previous league notes and crafts when set_profile changes league", () => {
    const { memoryPath } = createTempMemoryPath();

    handlePlayerMemory(
      { action: "set_profile", profile: { league: "League Alpha", ascendancy: "Deadeye" } },
      { memoryPath },
    );
    handlePlayerMemory(
      { action: "remember", category: "goal", text: "Kill Arbiter", provenance: "client_log" },
      { memoryPath },
    );
    handlePlayerMemory(
      { action: "remember", category: "farm", text: "Already done note", status: "completed" },
      { memoryPath },
    );
    handlePlayerMemory(
      { action: "record_craft", base: "Solar Amulet", spent_div: 6, bailout_div: 15 },
      { memoryPath },
    );

    const switchedLeague = handlePlayerMemory(
      { action: "set_profile", profile: { league: "League Beta" } },
      { memoryPath },
    ) as PlayerMemorySetProfileResult;
    expect(switchedLeague.archived_previous_league_count).toBe(2);

    // Default get hides archived notes and crafts
    const afterSwitch = handlePlayerMemory({ action: "get" }, { memoryPath }) as PlayerMemoryGetResult;
    expect(afterSwitch.notes).toHaveLength(0);
    expect(afterSwitch.crafts).toHaveLength(0);
    expect(afterSwitch.archived_notes_count).toBe(2);
    expect(afterSwitch.archived_crafts_count).toBe(1);

    // Remembering the same text in League Beta creates a fresh active note without overwriting archived League Alpha note
    const reRemember = handlePlayerMemory(
      { action: "remember", category: "goal", text: "Kill Arbiter" },
      { memoryPath },
    ) as PlayerMemoryRememberResult;
    expect(reRemember.deduplicated).toBe(false);
    expect(reRemember.note.league).toBe("League Beta");
    expect(reRemember.note.status).toBe("active");

    const all = handlePlayerMemory({ action: "get", include_archived: true }, { memoryPath }) as PlayerMemoryGetResult;
    expect(all.total_notes).toBe(3);
    expect(all.notes.find((n) => n.league === "League Alpha" && n.text === "Kill Arbiter")?.status).toBe("archived");
    expect(all.notes.find((n) => n.league === "League Alpha" && n.text === "Already done note")?.status).toBe("completed");
    expect(all.crafts[0]?.status).toBe("archived");
  });

  it("renders a compact secret-scrubbed context summary via renderPlayerMemoryContext", () => {
    const { memoryPath } = createTempMemoryPath();
    expect(renderPlayerMemoryContext(loadPlayerMemory({ memoryPath }))).toBe("No saved player memory yet.");

    handlePlayerMemory(
      {
        action: "switch_character",
        character: "StormDeadeye",
        league: "Conquerors of Wraeclast",
        mode: "SC Trade",
        ascendancy: "Deadeye",
        main_skill: "Lightning Arrow",
        budget_div: 32.5,
        active_goal: "Craft +2 arrow bow for Uber Arbiter",
        farming_strat: "Breach + Delirium T15",
        pob_path: "C:\\Builds\\deadeye.xml",
      },
      { memoryPath },
    );
    handlePlayerMemory(
      {
        action: "record_craft",
        base: "Dualstring Bow",
        ilvl: 82,
        target_mods: ["+2 Arrows", "T1 Flat Lightning"],
        spent_div: 8,
        bailout_div: 25,
      },
      { memoryPath },
    );
    handlePlayerMemory(
      {
        action: "record_upgrade",
        slot: "Quiver",
        item_summary: "Feathered Quiver +2 proj speed",
        price_div: 14,
        dps_delta_pct: 12.5,
        ehp_delta_pct: 4.2,
      },
      { memoryPath },
    );
    handlePlayerMemory(
      { action: "remember", category: "preference", text: "Skip burning ground waystones" },
      { memoryPath },
    );

    const rendered = renderPlayerMemoryContext(loadPlayerMemory({ memoryPath }));
    expect(rendered).toContain("StormDeadeye");
    expect(rendered).toContain("Deadeye");
    expect(rendered).toContain("32.5 div");
    expect(rendered).toContain("Dualstring Bow");
    expect(rendered).toContain("8/25 div");
    expect(rendered).toContain("Quiver: Feathered Quiver");
    expect(rendered).toContain("+12.5% DPS");
    expect(rendered).toContain("[preference] Skip burning ground waystones");
    expect(rendered.length).toBeLessThanOrEqual(1000);
  });

  it("exports secret-scrubbed snapshots (with optional strip_paths) and imports/merges cleanly", () => {
    const { memoryPath: srcPath } = createTempMemoryPath("src-memory.json");
    const { memoryPath: dstPath } = createTempMemoryPath("dst-memory.json");
    const winPobPath = "C:\\Users\\grays\\Documents\\Path of Building (PoE2)\\Builds\\deadeye.xml";
    const fakeHex = "abcdef0123456789abcdef0123456789";

    handlePlayerMemory(
      {
        action: "switch_character",
        character: "ExportHero",
        league: "Conquerors of Wraeclast",
        ascendancy: "Deadeye",
        pob_path: winPobPath,
        filter_path: "/Users/grays/Documents/strict.filter",
        budget_div: 19,
      },
      { memoryPath: srcPath },
    );
    handlePlayerMemory(
      {
        action: "remember",
        category: "goal",
        text: `Load ${winPobPath} without POESESSID=${fakeHex}`,
        tags: ["pob"],
      },
      { memoryPath: srcPath },
    );
    handlePlayerMemory(
      {
        action: "record_craft",
        base: "Dualstring Bow",
        spent_div: 4,
        bailout_div: 18,
        target_mods: ["+2 Arrows"],
      },
      { memoryPath: srcPath },
    );
    handlePlayerMemory(
      {
        action: "record_upgrade",
        slot: "Boots",
        item_summary: "35 MS life chaos res boots",
        price_div: 6,
      },
      { memoryPath: srcPath },
    );

    const exportedFull = handlePlayerMemory({ action: "export" }, { memoryPath: srcPath }) as PlayerMemoryExportResult;
    expect(exportedFull.strip_paths).toBe(false);
    expect(exportedFull.snapshot.characters.ExportHero?.pob_path).toBe(winPobPath);
    expect(JSON.stringify(exportedFull.snapshot)).not.toContain(fakeHex);

    const exportedStripped = handlePlayerMemory(
      { action: "export", strip_paths: true },
      { memoryPath: srcPath },
    ) as PlayerMemoryExportResult;
    expect(exportedStripped.strip_paths).toBe(true);
    expect(exportedStripped.snapshot.characters.ExportHero?.pob_path).toBeUndefined();
    expect(exportedStripped.snapshot.characters.ExportHero?.filter_path).toBeUndefined();
    expect(exportedStripped.snapshot.notes[0]?.text).not.toContain(winPobPath);
    expect(exportedStripped.snapshot.notes[0]?.text).toContain("[redacted-path]");

    // Inject raw secrets into an untrusted snapshot string and verify import scrubs everything
    const injectedJson = JSON.stringify({
      ...exportedStripped.snapshot,
      notes: [
        ...exportedStripped.snapshot.notes,
        {
          id: "mem_untrusted",
          category: "general",
          text: `Untrusted api_key=leakvalue123456 token ${fakeHex}`,
          created_at: "2026-02-01T00:00:00.000Z",
          updated_at: "2026-02-01T00:00:00.000Z",
        },
      ],
    });

    const imported = handlePlayerMemory(
      { action: "import", snapshot: injectedJson },
      { memoryPath: dstPath },
    ) as PlayerMemoryImportResult;
    expect(imported.imported.characters).toBe(1);
    expect(imported.imported.notes).toBe(2);
    expect(imported.imported.crafts).toBe(1);
    expect(imported.imported.upgrades).toBe(1);
    expect(imported.active_character).toBe("ExportHero");

    const diskDst = readFileSync(dstPath, "utf8");
    expect(diskDst).not.toContain("leakvalue123456");
    expect(diskDst).not.toContain(fakeHex);

    // Re-importing the exact same snapshot skips duplicates cleanly
    const reimport = handlePlayerMemory(
      { action: "import", snapshot: exportedStripped.snapshot },
      { memoryPath: dstPath },
    ) as PlayerMemoryImportResult;
    expect(reimport.skipped_duplicates).toBe(3); // 1 note + 1 craft + 1 upgrade
    expect(reimport.counts.notes).toBe(2);
    expect(reimport.counts.crafts).toBe(1);
    expect(reimport.counts.upgrades).toBe(1);

    // Reject oversized or invalid snapshot payloads
    expect(() =>
      handlePlayerMemory({ action: "import", snapshot: "{bad json" }, { memoryPath: dstPath }),
    ).toThrow(/valid JSON/i);
    expect(() =>
      handlePlayerMemory({ action: "import", snapshot: "x".repeat(MAX_MEMORY_FILE_BYTES + 10) }, { memoryPath: dstPath }),
    ).toThrow(/byte limit/i);
    expect(() =>
      handlePlayerMemory({ action: "import", snapshot: { schemaVersion: 99 } }, { memoryPath: dstPath }),
    ).toThrow(/schemaVersion/i);
  });

  it("strips leading UTF-8 BOM on load and backs up corrupt/oversized/unsupported files before overwrite", () => {
    const { dir, memoryPath } = createTempMemoryPath();

    // BOM-prefixed valid v2 store loads cleanly without triggering a backup on save
    const bomDoc = `\uFEFF${JSON.stringify({
      schemaVersion: 2,
      active_character: "BomHero",
      characters: { BomHero: { league: "Conquerors of Wraeclast", ascendancy: "Deadeye" } },
      profile: { league: "Conquerors of Wraeclast", ascendancy: "Deadeye" },
      notes: [],
      crafts: [],
      upgrades: [],
    })}`;
    writeFileSync(memoryPath, bomDoc, "utf8");
    const loadedBom = loadPlayerMemory({ memoryPath });
    expect(loadedBom.active_character).toBe("BomHero");
    expect(loadedBom.profile.ascendancy).toBe("Deadeye");

    handlePlayerMemory({ action: "set_profile", profile: { budget_div: 10 } }, { memoryPath });
    expect(readdirSync(dir).filter((f) => f.includes(".corrupt-"))).toHaveLength(0);

    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      // 1. Corrupt JSON backup before overwrite
      writeFileSync(memoryPath, "{corrupt json", "utf8");
      handlePlayerMemory({ action: "set_profile", profile: { budget_div: 12 } }, { memoryPath });
      let baks = readdirSync(dir).filter((f) => f.startsWith("memory.json.corrupt-") && f.endsWith(".bak"));
      expect(baks.length).toBeGreaterThanOrEqual(1);
      expect(baks.some((f) => readFileSync(join(dir, f), "utf8") === "{corrupt json")).toBe(true);
      expect(stderrSpy).toHaveBeenCalled();

      // 2. Oversized file backup before overwrite
      const big = "x".repeat(MAX_MEMORY_FILE_BYTES + 64);
      writeFileSync(memoryPath, big, "utf8");
      handlePlayerMemory({ action: "set_profile", profile: { budget_div: 15 } }, { memoryPath });
      baks = readdirSync(dir).filter((f) => f.startsWith("memory.json.corrupt-") && f.endsWith(".bak"));
      expect(baks.some((f) => readFileSync(join(dir, f), "utf8").length === big.length)).toBe(true);

      // 3. Unsupported schemaVersion backup before overwrite
      const badVer = JSON.stringify({ schemaVersion: 99, notes: [] });
      writeFileSync(memoryPath, badVer, "utf8");
      handlePlayerMemory({ action: "set_profile", profile: { budget_div: 18 } }, { memoryPath });
      baks = readdirSync(dir).filter((f) => f.startsWith("memory.json.corrupt-") && f.endsWith(".bak"));
      expect(baks.some((f) => readFileSync(join(dir, f), "utf8") === badVer)).toBe(true);
    } finally {
      stderrSpy.mockRestore();
    }
  });

  it("scopes remember deduplication and record_craft auto-merge to character/league and active status", () => {
    const { memoryPath } = createTempMemoryPath();

    // Character Alpha in League 1
    handlePlayerMemory(
      { action: "switch_character", character: "Alpha", league: "League 1", ascendancy: "Deadeye" },
      { memoryPath },
    );
    const nAlpha = handlePlayerMemory(
      { action: "remember", category: "goal", text: "Cap chaos res" },
      { memoryPath },
    ) as PlayerMemoryRememberResult;
    const cAlpha = handlePlayerMemory(
      { action: "record_craft", base: "Dualstring Bow", spent_div: 4 },
      { memoryPath },
    ) as PlayerMemoryRecordCraftResult;

    // Character Beta in League 1 with identical note text & craft base must NOT overwrite Alpha
    handlePlayerMemory(
      { action: "switch_character", character: "Beta", league: "League 1", ascendancy: "Invoker" },
      { memoryPath },
    );
    const nBeta = handlePlayerMemory(
      { action: "remember", category: "goal", text: "Cap chaos res" },
      { memoryPath },
    ) as PlayerMemoryRememberResult;
    expect(nBeta.deduplicated).toBe(false);
    expect(nBeta.note.id).not.toBe(nAlpha.note.id);
    expect(nBeta.note.character).toBe("Beta");

    const cBeta = handlePlayerMemory(
      { action: "record_craft", base: "Dualstring Bow", spent_div: 7 },
      { memoryPath },
    ) as PlayerMemoryRecordCraftResult;
    expect(cBeta.created).toBe(true);
    expect(cBeta.craft.id).not.toBe(cAlpha.craft.id);
    expect(cBeta.craft.character).toBe("Beta");

    // Completing Beta's craft then recording the same base again creates a new active craft (no mutation)
    handlePlayerMemory(
      { action: "record_craft", id: cBeta.craft.id, status: "completed" },
      { memoryPath },
    );
    const cBetaNew = handlePlayerMemory(
      { action: "record_craft", base: "Dualstring Bow", spent_div: 2 },
      { memoryPath },
    ) as PlayerMemoryRecordCraftResult;
    expect(cBetaNew.created).toBe(true);
    expect(cBetaNew.craft.id).not.toBe(cBeta.craft.id);

    // Same character, different league explicit note does NOT overwrite League 1 note
    const nBetaL2 = handlePlayerMemory(
      { action: "remember", category: "goal", text: "Cap chaos res", league: "League 2" },
      { memoryPath },
    ) as PlayerMemoryRememberResult;
    expect(nBetaL2.deduplicated).toBe(false);
    expect(nBetaL2.note.league).toBe("League 2");

    // Verify Alpha's note and craft remain completely untouched
    const alphaState = handlePlayerMemory(
      { action: "get", character: "Alpha", include_archived: true },
      { memoryPath },
    ) as PlayerMemoryGetResult;
    expect(alphaState.notes).toHaveLength(1);
    expect(alphaState.crafts).toHaveLength(1);
    expect(alphaState.crafts[0]?.spent_div).toBe(4);
    expect(alphaState.crafts[0]?.status).toBe("active");

    // Clearing active profile (Beta) re-points active_character to remaining character (Alpha)
    handlePlayerMemory({ action: "clear", scope: "profile", confirm: true }, { memoryPath });
    const afterClear = handlePlayerMemory({ action: "get" }, { memoryPath }) as PlayerMemoryGetResult;
    expect(afterClear.active_character).toBe("Alpha");
    expect(afterClear.profile.ascendancy).toBe("Deadeye");
  });

  it("serializes read-modify-write mutations with an advisory lockfile and recovers stale locks", () => {
    const { memoryPath } = createTempMemoryPath();
    const lockPath = `${memoryPath}.lock`;

    // Seed a stale lockfile (10 seconds old, exceeding the 5s stale takeover threshold)
    writeFileSync(lockPath, JSON.stringify({ pid: 999999, ts: Date.now() - 10_000, token: "stale" }), "utf8");
    const past = new Date(Date.now() - 10_000);
    utimesSync(lockPath, past, past);

    const r1 = handlePlayerMemory(
      { action: "remember", category: "goal", text: "Acquire lock after stale takeover" },
      { memoryPath },
    ) as PlayerMemoryRememberResult;
    expect(r1.count).toBe(1);
    expect(existsSync(lockPath)).toBe(false);

    const r2 = handlePlayerMemory(
      { action: "record_craft", base: "Dualstring Bow", spent_div: 2 },
      { memoryPath },
    ) as PlayerMemoryRecordCraftResult;
    expect(r2.count).toBe(1);
    expect(existsSync(lockPath)).toBe(false);

    const state = handlePlayerMemory({ action: "get" }, { memoryPath }) as PlayerMemoryGetResult;
    expect(state.notes.map((n) => n.text)).toEqual(["Acquire lock after stale takeover"]);
    expect(state.crafts).toHaveLength(1);
  });
});
