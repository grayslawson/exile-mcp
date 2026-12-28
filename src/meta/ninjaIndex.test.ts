import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { computeEntityCooccurrenceAnomalies, type LadderChar } from "./analytics.js";
import {
  NinjaBuildStore,
  ProtobufWireType,
  bytesToUtf8,
  decodeProtobufFields,
  decodeZigZag,
  fetchNinjaBuildIndexState,
  fixed32ToFloat,
  fixed64ToDouble,
  inspectNdicPayload,
  parseNinjaBuildIndexStateJson,
  parseNinjaBuildIndexStatePayload,
  parseNinjaBuildIndexStateProtobuf,
  parseNinjaSearchResultProtobuf,
  readVarint,
  resolveBuildsDbPath,
  syncNinjaBuildsFromRelease,
  type NinjaBuildRecord,
} from "./ninjaIndex.js";

// ---------------------------------------------------------------------------
// Synthetic protobuf wire encoder helpers (test-only)
// ---------------------------------------------------------------------------

function encodeVarint(n: number | bigint): Uint8Array {
  let v = BigInt(n);
  const out: number[] = [];
  while (v >= 0x80n) {
    out.push(Number(v & 0x7fn) | 0x80);
    v >>= 7n;
  }
  out.push(Number(v));
  return Uint8Array.from(out);
}

function encodeTag(fieldNumber: number, wireType: ProtobufWireType): Uint8Array {
  return encodeVarint((BigInt(fieldNumber) << 3n) | BigInt(wireType));
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}

function encodeVarintField(fieldNumber: number, value: number | bigint): Uint8Array {
  return concatBytes(encodeTag(fieldNumber, ProtobufWireType.Varint), encodeVarint(value));
}

function encodeBytesField(fieldNumber: number, payload: Uint8Array | string): Uint8Array {
  const bytes = typeof payload === "string" ? Buffer.from(payload, "utf8") : payload;
  return concatBytes(
    encodeTag(fieldNumber, ProtobufWireType.LengthDelimited),
    encodeVarint(bytes.byteLength),
    bytes,
  );
}

function encodeFixed32FloatField(fieldNumber: number, value: number): Uint8Array {
  const buf = new Uint8Array(4);
  new DataView(buf.buffer).setFloat32(0, value, true);
  return concatBytes(encodeTag(fieldNumber, ProtobufWireType.Fixed32), buf);
}

function encodeFixed64DoubleField(fieldNumber: number, value: number): Uint8Array {
  const buf = new Uint8Array(8);
  new DataView(buf.buffer).setFloat64(0, value, true);
  return concatBytes(encodeTag(fieldNumber, ProtobufWireType.Fixed64), buf);
}

// ---------------------------------------------------------------------------
// Temp directory cleanup (closing stores first for Windows file-lock safety)
// ---------------------------------------------------------------------------

const tempDirs: string[] = [];
const openStores: NinjaBuildStore[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "exile-ninja-index-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const s of openStores.splice(0)) {
    s.close();
  }
  for (const d of tempDirs.splice(0)) {
    rmSync(d, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("protobuf wire decoder", () => {
  it("decodes single-byte, multi-byte, and 64-bit varints plus ZigZag", () => {
    const buf = concatBytes(
      encodeVarint(0),
      encodeVarint(150),
      encodeVarint(300),
      encodeVarint(0xffffffff_1234n),
    );
    const r0 = readVarint(buf, 0);
    expect(r0.value).toBe(0n);

    const r1 = readVarint(buf, r0.nextOffset);
    expect(r1.value).toBe(150n);

    const r2 = readVarint(buf, r1.nextOffset);
    expect(r2.value).toBe(300n);

    const r3 = readVarint(buf, r2.nextOffset);
    expect(r3.value).toBe(0xffffffff_1234n);
    expect(r3.nextOffset).toBe(buf.byteLength);

    expect(decodeZigZag(0n)).toBe(0n);
    expect(decodeZigZag(1n)).toBe(-1n);
    expect(decodeZigZag(2n)).toBe(1n);
    expect(decodeZigZag(3n)).toBe(-2n);
  });

  it("throws on truncated or overflowing varints", () => {
    expect(() => readVarint(Uint8Array.from([0x80]), 0)).toThrow(/Truncated/i);
    expect(() => readVarint(new Uint8Array(0), 0)).toThrow(/out of bounds/i);
    // 10 bytes with 10th byte > 0x01 overflows 64-bit unsigned varint
    const overflow = Uint8Array.from([0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x02]);
    expect(() => readVarint(overflow, 0)).toThrow(/overflow/i);
  });

  it("decodes mixed varint, fixed64, length-delimited, and fixed32 fields", () => {
    const nested = encodeBytesField(1, "Spark");
    const frame = concatBytes(
      encodeVarintField(1, 98),
      encodeBytesField(2, "Stormweaver"),
      encodeFixed64DoubleField(3, 123456.75),
      encodeFixed32FloatField(4, 42.5),
      encodeBytesField(5, nested),
    );

    const fields = decodeProtobufFields(frame);
    expect(fields).toHaveLength(5);
    expect(fields[0]?.fieldNumber).toBe(1);
    expect(fields[0]?.wireType).toBe(ProtobufWireType.Varint);
    expect(fields[0]?.varint).toBe(98n);

    expect(fields[1]?.fieldNumber).toBe(2);
    expect(fields[1]?.wireType).toBe(ProtobufWireType.LengthDelimited);
    expect(bytesToUtf8(fields[1]!.bytes!)).toBe("Stormweaver");

    expect(fields[2]?.fieldNumber).toBe(3);
    expect(fields[2]?.wireType).toBe(ProtobufWireType.Fixed64);
    expect(fixed64ToDouble(fields[2]!.fixed64!)).toBeCloseTo(123456.75, 5);

    expect(fields[3]?.fieldNumber).toBe(4);
    expect(fields[3]?.wireType).toBe(ProtobufWireType.Fixed32);
    expect(fixed32ToFloat(fields[3]!.fixed32!)).toBeCloseTo(42.5, 5);

    expect(fields[4]?.fieldNumber).toBe(5);
    const inner = decodeProtobufFields(fields[4]!.bytes!);
    expect(bytesToUtf8(inner[0]!.bytes!)).toBe("Spark");
  });
});

describe("build-index-state & SearchResult parsers", () => {
  it("parses live-shaped JSON build-index-state payloads", () => {
    const raw = {
      leagueBuilds: [
        {
          leagueName: "Conquerors of Wraeclast",
          leagueUrl: "conquerorsofwraeclast",
          total: 123953,
          status: 0,
          category: 0,
          hardcore: false,
          frozen: false,
          statistics: [
            { class: "Master at Arms", percentage: 22.17, trend: 1 },
            { class: "Acolyte of Chayula", percentage: 12.81, trend: 1 },
          ],
        },
        {
          leagueName: "HC Conquerors of Wraeclast",
          leagueUrl: "hcconquerorsofwraeclast",
          snapshotName: "20261217-hc",
          timeMachineLabels: ["day-1", "week-1"],
          version: "0.4.0",
          total: 4200,
        },
      ],
    };

    const parsed = parseNinjaBuildIndexStateJson(raw, {
      fetchedAt: "2026-12-17T06:00:00Z",
    });
    expect(parsed.fetchedAt).toBe("2026-12-17T06:00:00Z");
    expect(parsed.leagueBuilds).toHaveLength(2);
    expect(parsed.leagueBuilds[0]).toMatchObject({
      leagueName: "Conquerors of Wraeclast",
      leagueUrl: "conquerorsofwraeclast",
      snapshotName: "conquerorsofwraeclast",
      overview: {
        total: 123953,
        hardcore: false,
        frozen: false,
      },
    });
    expect(parsed.leagueBuilds[0]?.overview?.statistics).toHaveLength(2);
    expect(parsed.leagueBuilds[1]).toMatchObject({
      leagueName: "HC Conquerors of Wraeclast",
      snapshotName: "20261217-hc",
      timeMachineLabels: ["day-1", "week-1"],
      version: "0.4.0",
    });
  });

  it("parses protobuf-encoded build-index-state payloads", () => {
    const entry1 = concatBytes(
      encodeBytesField(1, "Conquerors of Wraeclast"),
      encodeBytesField(2, "conquerorsofwraeclast"),
      encodeBytesField(3, "snap-2026-12-17"),
      encodeBytesField(4, "day-1"),
      encodeBytesField(4, "day-3"),
      encodeBytesField(5, "1.0.0"),
      encodeVarintField(6, 54321),
    );
    const pb = encodeBytesField(1, entry1);
    const parsed = parseNinjaBuildIndexStateProtobuf(pb);
    expect(parsed.leagueBuilds).toHaveLength(1);
    expect(parsed.leagueBuilds[0]).toMatchObject({
      leagueName: "Conquerors of Wraeclast",
      leagueUrl: "conquerorsofwraeclast",
      snapshotName: "snap-2026-12-17",
      timeMachineLabels: ["day-1", "day-3"],
      version: "1.0.0",
      overview: { total: 54321 },
    });

    const viaAuto = parseNinjaBuildIndexStatePayload(pb);
    expect(viaAuto.leagueBuilds[0]?.snapshotName).toBe("snap-2026-12-17");
  });

  it("decodes SearchResult protobuf with inline NDIC dictionary and degrades gracefully on opaque NDIC", () => {
    // 1) Self-contained NDIC container: "NDIC" + uint32le(dictLen) + [varint count + varint-len strings] + SearchResult pb
    const dictStrings = ["Conquerors of Wraeclast", "Stormweaver", "Spark", "Headhunter"];
    const dictBody = concatBytes(
      encodeVarint(dictStrings.length),
      ...dictStrings.map((s) => {
        const b = Buffer.from(s, "utf8");
        return concatBytes(encodeVarint(b.byteLength), b);
      }),
    );
    const ndicHeader = new Uint8Array(8);
    ndicHeader.set(Buffer.from("NDIC", "ascii"), 0);
    new DataView(ndicHeader.buffer).setUint32(4, dictBody.byteLength, true);

    const buildRow = concatBytes(
      encodeBytesField(1, "acct_alpha"),
      encodeBytesField(2, "SparkyOne"),
      encodeVarintField(3, 0), // dict[0] -> "Conquerors of Wraeclast"
      encodeVarintField(4, 97),
      encodeBytesField(5, "Sorceress"),
      encodeVarintField(6, 1), // dict[1] -> "Stormweaver"
      encodeVarintField(7, 2), // dict[2] -> "Spark"
      encodeVarintField(8, 2_450_000),
      encodeVarintField(9, 68_000),
      encodeVarintField(10, 2100),
      encodeVarintField(11, 5400),
      encodeVarintField(12, 45),
      encodeVarintField(13, 3), // dict[3] -> "Headhunter"
      encodeBytesField(14, "Mind Over Matter"),
      encodeBytesField(15, "snap-1"),
    );
    const searchResultPb = concatBytes(
      encodeVarintField(1, 1),
      encodeBytesField(2, buildRow),
    );
    const framed = concatBytes(ndicHeader, dictBody, searchResultPb);

    const decoded = parseNinjaSearchResultProtobuf(framed, { fetchedAt: "2026-12-17T06:00:00Z" });
    expect(decoded.hasNdic).toBe(true);
    expect(decoded.dictionaryEntries).toEqual(dictStrings);
    expect(decoded.totalCount).toBe(1);
    expect(decoded.builds).toHaveLength(1);
    expect(decoded.builds[0]).toMatchObject({
      account: "acct_alpha",
      character: "SparkyOne",
      league: "Conquerors of Wraeclast",
      level: 97,
      className: "Sorceress",
      ascendancy: "Stormweaver",
      mainSkill: "Spark",
      dps: 2_450_000,
      ehp: 68_000,
      life: 2100,
      es: 5400,
      moveSpeed: 45,
      uniques: ["Headhunter"],
      keystones: ["Mind Over Matter"],
      snapshotName: "snap-1",
    });

    // 2) Opaque/external NDIC payload must surface a structured warning without crashing
    const opaqueNdic = Buffer.from("NDIC\x00\x00\x00\xff\x99\xaa\xbb", "latin1");
    const inspection = inspectNdicPayload(opaqueNdic);
    expect(inspection.hasNdic).toBe(true);
    expect(inspection.payloadOffset).toBe(opaqueNdic.length);
    expect(inspection.warning).toBeTruthy();

    const fallback = parseNinjaSearchResultProtobuf(opaqueNdic);
    expect(fallback.hasNdic).toBe(true);
    expect(fallback.builds).toEqual([]);
    expect(fallback.warning).toMatch(/NDIC/i);
  });

  it("decodes packed repeated varints (wireType = 2) for uniques and keystones and falls back account to character", () => {
    // Include >128 dictionary entries to exercise multi-byte packed varints as well as small indices
    const dictStrings = Array.from({ length: 135 }, (_, i) => `Entry_${i}`);
    dictStrings[3] = "Headhunter";
    dictStrings[4] = "Dream Fragments";
    dictStrings[5] = "Chaos Inoculation";
    dictStrings[130] = "Eldritch Battery";

    const dictBody = concatBytes(
      encodeVarint(dictStrings.length),
      ...dictStrings.map((s) => {
        const b = Buffer.from(s, "utf8");
        return concatBytes(encodeVarint(b.byteLength), b);
      }),
    );
    const ndicHeader = new Uint8Array(8);
    ndicHeader.set(Buffer.from("NDIC", "ascii"), 0);
    new DataView(ndicHeader.buffer).setUint32(4, dictBody.byteLength, true);

    const packedUniques = concatBytes(encodeVarint(3), encodeVarint(4));
    const packedKeystones = concatBytes(encodeVarint(5), encodeVarint(130));

    const buildRow = concatBytes(
      // omit field 1 (account) so it falls back to character
      encodeBytesField(2, "SoloHero"),
      encodeBytesField(3, "Conquerors of Wraeclast"),
      encodeVarintField(4, 96),
      encodeBytesField(5, "Witch"),
      encodeBytesField(6, "Infernalist"),
      encodeBytesField(7, "Spark"),
      encodeVarintField(8, 1_500_000),
      encodeBytesField(13, packedUniques),
      encodeBytesField(14, packedKeystones),
      encodeBytesField(14, "Mind Over Matter"),
    );

    const searchResultPb = concatBytes(
      encodeVarintField(1, 1),
      encodeBytesField(2, buildRow),
    );
    const framed = concatBytes(ndicHeader, dictBody, searchResultPb);

    const decoded = parseNinjaSearchResultProtobuf(framed, { fetchedAt: "2026-12-17T06:00:00Z" });
    expect(decoded.builds).toHaveLength(1);
    expect(decoded.builds[0]).toMatchObject({
      account: "SoloHero",
      character: "SoloHero",
      uniques: ["Headhunter", "Dream Fragments"],
      keystones: ["Chaos Inoculation", "Eldritch Battery", "Mind Over Matter"],
    });
  });

  it("fetchNinjaBuildIndexState handles 200 JSON, 403 Cloudflare block, and 404 gracefully", async () => {
    const okRes = await fetchNinjaBuildIndexState({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            leagueBuilds: [{ leagueName: "Conquerors of Wraeclast", leagueUrl: "conquerorsofwraeclast", total: 100 }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    });
    expect(okRes.leagueBuilds).toHaveLength(1);
    expect(okRes.warning).toBeUndefined();

    const cfRes = await fetchNinjaBuildIndexState({
      fetchImpl: async () => new Response("Just a moment...", { status: 403 }),
    });
    expect(cfRes.leagueBuilds).toEqual([]);
    expect(cfRes.warning).toMatch(/403/i);

    const notFoundRes = await fetchNinjaBuildIndexState({
      fetchImpl: async () => new Response("not found", { status: 404 }),
    });
    expect(notFoundRes.leagueBuilds).toEqual([]);
    expect(notFoundRes.warning).toMatch(/404/i);
  });
});

describe("NinjaBuildStore (node:sqlite)", () => {
  function sampleBuild(overrides: Partial<NinjaBuildRecord>): NinjaBuildRecord {
    return {
      account: "acct",
      character: "char",
      league: "Conquerors of Wraeclast",
      level: 95,
      className: "Sorceress",
      ascendancy: "Stormweaver",
      mainSkill: "Spark",
      dps: 1_000_000,
      ehp: 50_000,
      life: 2000,
      es: 4000,
      moveSpeed: 35,
      uniques: [],
      keystones: [],
      snapshotName: "2026-12-17",
      fetchedAt: "2026-12-17T06:00:00Z",
      ...overrides,
    };
  }

  it("opens lazily, respects EXILE_MCP_BUILDS_DB, upserts, and reports stats", () => {
    const dir = makeTempDir();
    const dbPath = join(dir, "builds.sqlite");

    const prevEnv = process.env.EXILE_MCP_BUILDS_DB;
    process.env.EXILE_MCP_BUILDS_DB = dbPath;
    try {
      expect(resolveBuildsDbPath()).toBe(dbPath);
    } finally {
      if (prevEnv === undefined) delete process.env.EXILE_MCP_BUILDS_DB;
      else process.env.EXILE_MCP_BUILDS_DB = prevEnv;
    }

    const store = new NinjaBuildStore({ dbPath });
    openStores.push(store);

    // Lazy open: DB file is NOT created in constructor or empty getStats()
    expect(existsSync(dbPath)).toBe(false);
    expect(store.getStats()).toMatchObject({ count: 0, leagues: [], dbPath });
    expect(existsSync(dbPath)).toBe(false);

    const r1 = store.upsertBuilds([
      sampleBuild({ account: "a1", character: "SparkMain", dps: 1_200_000 }),
      sampleBuild({ account: "a2", character: "TitanSlam", league: "HC Conquerors of Wraeclast", className: "Warrior", ascendancy: "Titan", mainSkill: "Rolling Slam", dps: 900_000, ehp: 140_000 }),
    ]);
    expect(r1.upserted).toBe(2);
    expect(existsSync(dbPath)).toBe(true);

    // Upsert updates existing character without creating duplicate row
    store.upsertBuilds([
      sampleBuild({ account: "a1", character: "SparkMain", dps: 1_800_000, level: 98 }),
    ]);

    const stats = store.getStats();
    expect(stats.count).toBe(2);
    expect(stats.leagues).toEqual(["Conquerors of Wraeclast", "HC Conquerors of Wraeclast"]);
    expect(stats.updatedAt).toBeTruthy();

    const hits = store.searchBuilds({ league: "Conquerors of Wraeclast" });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.dps).toBe(1_800_000);
    expect(hits[0]?.level).toBe(98);
  });

  it("supports !Term negation, unique inclusion, presets, and sleeper heuristic", () => {
    const dir = makeTempDir();
    const dbPath = join(dir, "builds.sqlite");
    const store = new NinjaBuildStore({ dbPath });
    openStores.push(store);

    // Create 5 meta Stormweaver Spark builds (high popularity) + 1 niche Chronomancer Frost Bomb sleeper
    const metaBuilds: NinjaBuildRecord[] = Array.from({ length: 5 }, (_, i) =>
      sampleBuild({
        account: `meta_${i}`,
        character: `MetaSpark_${i}`,
        ascendancy: "Stormweaver",
        mainSkill: "Spark",
        dps: 2_500_000 + i * 50_000,
        ehp: 45_000,
        moveSpeed: 35,
        uniques: i === 0 ? ["Headhunter", "Dream Fragments"] : ["Dream Fragments"],
      }),
    );

    const sleeperBuild = sampleBuild({
      account: "niche_1",
      character: "ChronoSleeper",
      ascendancy: "Chronomancer",
      mainSkill: "Frost Bomb",
      dps: 2_300_000,
      ehp: 95_000,
      moveSpeed: 65,
      uniques: ["Polcirkeln"],
      keystones: ["Chaos Inoculation"],
    });

    const tankBuild = sampleBuild({
      account: "tank_1",
      character: "KitavaWall",
      className: "Warrior",
      ascendancy: "Smith of Kitava",
      mainSkill: "Shield Wall",
      dps: 600_000,
      ehp: 220_000,
      life: 6200,
      es: 0,
      moveSpeed: 20,
    });

    store.upsertBuilds([...metaBuilds, sleeperBuild, tankBuild]);

    // !Term negation via excludeTerms (both with and without leading "!")
    const noHeadhunter = store.searchBuilds({
      mainSkill: "Spark",
      excludeTerms: ["!Headhunter"],
    });
    expect(noHeadhunter.some((b) => b.character === "MetaSpark_0")).toBe(false);
    expect(noHeadhunter).toHaveLength(4);

    // Inline !Term negation in mainSkill
    const inlineNeg = store.searchBuilds({
      mainSkill: "Spark !MetaSpark_4",
    });
    expect(inlineNeg.some((b) => b.character === "MetaSpark_4")).toBe(false);
    expect(inlineNeg).toHaveLength(4);

    // includeUniques filter
    const withPolcirkeln = store.searchBuilds({
      includeUniques: ["Polcirkeln"],
    });
    expect(withPolcirkeln.map((b) => b.character)).toEqual(["ChronoSleeper"]);

    // Presets: dps, tanky, fast, sleeper
    expect(store.searchBuilds({ preset: "dps", limit: 1 })[0]?.character).toBe("MetaSpark_4");
    expect(store.searchBuilds({ preset: "tanky", limit: 1 })[0]?.character).toBe("KitavaWall");
    expect(store.searchBuilds({ preset: "fast", limit: 1 })[0]?.character).toBe("ChronoSleeper");
    expect(store.searchBuilds({ preset: "sleeper", limit: 1 })[0]?.character).toBe("ChronoSleeper");
  });

  it("matches league names by normalized alphanumeric slug and handles >10,000 rows in sleeper preset without stack overflow", () => {
    const dir = makeTempDir();
    const dbPath = join(dir, "slug-and-scale.sqlite");
    const store = new NinjaBuildStore({ dbPath });
    openStores.push(store);

    const rows: NinjaBuildRecord[] = Array.from({ length: 12_000 }, (_, i) =>
      sampleBuild({
        account: `acct_${i}`,
        character: `Hero_${i}`,
        league: i < 11_999 ? "Conquerors of Wraeclast" : "HC Conquerors of Wraeclast",
        ascendancy: i === 5000 ? "Chronomancer" : "Stormweaver",
        mainSkill: i === 5000 ? "Frost Bomb" : "Spark",
        dps: i === 5000 ? 2_900_000 : 1_000_000 + (i % 500),
        ehp: i === 5000 ? 120_000 : 40_000,
        moveSpeed: i === 5000 ? 70 : 30,
      }),
    );
    store.upsertBuilds(rows);

    // Slug matching
    expect(store.searchBuilds({ league: "conquerorsofwraeclast", limit: 5 })).toHaveLength(5);
    expect(store.searchBuilds({ league: "Conquerors-of_Wraeclast", limit: 5 })).toHaveLength(5);
    expect(store.searchBuilds({ league: "hcconquerorsofwraeclast", limit: 5 })).toHaveLength(1);
    expect(store.searchBuilds({ league: "doesnotexist", limit: 5 })).toEqual([]);
    expect(store.searchBuilds({ league: "!!!", limit: 5 })).toEqual([]);

    // Sleeper preset over >10,000 rows must not throw RangeError (stack overflow)
    const sleepers = store.searchBuilds({
      league: "conquerorsofwraeclast",
      preset: "sleeper",
      limit: 5,
    });
    expect(sleepers).toHaveLength(5);
    expect(sleepers[0]?.character).toBe("Hero_5000");
  });

  it("prepareForExport checkpoints WAL and switches to DELETE mode without sidecar dependency", () => {
    const dir = makeTempDir();
    const dbPath = join(dir, "export.sqlite");
    const copyPath = join(dir, "export-copy.sqlite");
    const store = new NinjaBuildStore({ dbPath });
    openStores.push(store);

    store.upsertBuilds([
      sampleBuild({ account: "exp_1", character: "ExportedOne", dps: 2_222_222 }),
    ]);

    // Safe no-op on non-existent store
    const missingStore = new NinjaBuildStore({ dbPath: join(dir, "missing.sqlite") });
    expect(() => missingStore.prepareForExport()).not.toThrow();
    expect(existsSync(join(dir, "missing.sqlite"))).toBe(false);

    store.prepareForExport();
    store.close();

    expect(existsSync(`${dbPath}-wal`)).toBe(false);
    expect(existsSync(`${dbPath}-shm`)).toBe(false);

    // Copying only the main SQLite file must retain all committed rows
    writeFileSync(copyPath, readFileSync(dbPath));
    const reopened = new NinjaBuildStore({ dbPath: copyPath });
    openStores.push(reopened);
    const hits = reopened.searchBuilds({ league: "Conquerors of Wraeclast" });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.character).toBe("ExportedOne");
    expect(hits[0]?.dps).toBe(2_222_222);
  });
});

describe("syncNinjaBuildsFromRelease (ETag caching + atomic rename)", () => {
  it("downloads builds.sqlite.gz on 200 OK, sends If-None-Match, and honors 304 Not Modified", async () => {
    const dir = makeTempDir();
    const seedPath = join(dir, "seed.sqlite");
    const outPath = join(dir, "cache", "builds.sqlite");
    const etagPath = join(dir, "cache", "builds.sqlite.etag");

    // Build a real SQLite DB in seedPath and gzip it
    const seedStore = new NinjaBuildStore({ dbPath: seedPath });
    seedStore.upsertBuilds([
      {
        account: "acct_sync",
        character: "SyncedHero",
        league: "Conquerors of Wraeclast",
        level: 99,
        className: "Monk",
        ascendancy: "Invoker",
        mainSkill: "Tempest Flurry",
        dps: 3_100_000,
        ehp: 82_000,
        life: 2600,
        es: 4100,
        moveSpeed: 55,
        uniques: ["Hand of Wisdom and Action"],
        keystones: ["Chaos Inoculation"],
        snapshotName: "2026-12-17",
        fetchedAt: "2026-12-17T06:00:00Z",
      },
    ]);
    seedStore.close();

    const gzBytes = gzipSync(readFileSync(seedPath));
    const seenHeaders: Array<Record<string, string>> = [];
    let callCount = 0;

    const mockFetch: typeof fetch = async (_input, init) => {
      callCount++;
      seenHeaders.push((init?.headers as Record<string, string>) ?? {});
      if (callCount === 1) {
        return new Response(gzBytes, {
          status: 200,
          headers: { etag: '"ninja-v1"', "content-type": "application/gzip" },
        });
      }
      return new Response(null, { status: 304, headers: { etag: '"ninja-v1"' } });
    };

    const first = await syncNinjaBuildsFromRelease({
      outPath,
      etagPath,
      fetchImpl: mockFetch,
    });
    expect(first.status).toBe("updated");
    expect(first.updated).toBe(true);
    expect(first.etag).toBe('"ninja-v1"');
    expect(existsSync(outPath)).toBe(true);
    expect(readFileSync(etagPath, "utf8").trim()).toBe('"ninja-v1"');

    // Verify downloaded SQLite is immediately queryable
    const syncedStore = new NinjaBuildStore({ dbPath: outPath });
    openStores.push(syncedStore);
    const hits = syncedStore.searchBuilds({ ascendancy: "Invoker" });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.character).toBe("SyncedHero");
    syncedStore.close();

    // Second call sends If-None-Match and receives 304 Not Modified
    const second = await syncNinjaBuildsFromRelease({
      outPath,
      etagPath,
      fetchImpl: mockFetch,
    });
    expect(second.status).toBe("not_modified");
    expect(second.updated).toBe(false);
    expect(seenHeaders[1]?.["if-none-match"]).toBe('"ninja-v1"');
  });

  it("falls back from missing builds.sqlite.gz (404) to uncompressed builds.sqlite", async () => {
    const dir = makeTempDir();
    const outPath = join(dir, "builds.sqlite");
    const etagPath = join(dir, "builds.sqlite.etag");
    const rawSqliteStub = Buffer.from("SQLite format 3\0stub", "utf8");
    writeFileSync(join(dir, "preexisting.txt"), "ok");

    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith(".gz")) {
        return new Response("not found", { status: 404 });
      }
      return new Response(rawSqliteStub, {
        status: 200,
        headers: { etag: '"raw-v1"' },
      });
    };

    const res = await syncNinjaBuildsFromRelease({
      outPath,
      etagPath,
      fetchImpl: mockFetch,
    });
    expect(requestedUrls).toHaveLength(2);
    expect(requestedUrls[0]).toMatch(/builds\.sqlite\.gz$/);
    expect(requestedUrls[1]).toMatch(/builds\.sqlite$/);
    expect(res.status).toBe("updated");
    expect(readFileSync(outPath)).toEqual(rawSqliteStub);
  });

  it("removes stale -wal and -shm sidecars before atomically replacing builds.sqlite", async () => {
    const dir = makeTempDir();
    const seedPath = join(dir, "seed.sqlite");
    const outPath = join(dir, "cache", "builds.sqlite");
    const etagPath = join(dir, "cache", "builds.sqlite.etag");

    const seedStore = new NinjaBuildStore({ dbPath: seedPath });
    seedStore.upsertBuilds([
      {
        account: "acct_clean",
        character: "CleanSyncHero",
        league: "Conquerors of Wraeclast",
        level: 94,
        className: "Sorceress",
        ascendancy: "Stormweaver",
        mainSkill: "Spark",
        dps: 1_900_000,
        ehp: 60_000,
        life: 2000,
        es: 3500,
        moveSpeed: 40,
        uniques: [],
        keystones: [],
        snapshotName: "2026-12-17",
        fetchedAt: "2026-12-17T06:00:00Z",
      },
    ]);
    seedStore.prepareForExport();
    seedStore.close();

    const gzBytes = gzipSync(readFileSync(seedPath));

    // Seed an existing DB and stale WAL/SHM sidecars at outPath
    const oldStore = new NinjaBuildStore({ dbPath: outPath });
    oldStore.upsertBuilds([
      {
        account: "acct_old",
        character: "OldHero",
        league: "Conquerors of Wraeclast",
        level: 80,
        className: "Warrior",
        ascendancy: "Titan",
        mainSkill: "Rolling Slam",
        dps: 100_000,
        ehp: 40_000,
        life: 3000,
        es: 0,
        moveSpeed: 10,
        uniques: [],
        keystones: [],
        snapshotName: "old",
        fetchedAt: "2026-12-01T00:00:00Z",
      },
    ]);
    oldStore.close();
    writeFileSync(`${outPath}-wal`, Buffer.from("stale wal bytes"));
    writeFileSync(`${outPath}-shm`, Buffer.from("stale shm bytes"));

    const res = await syncNinjaBuildsFromRelease({
      outPath,
      etagPath,
      fetchImpl: async () =>
        new Response(gzBytes, {
          status: 200,
          headers: { etag: '"clean-v2"', "content-type": "application/gzip" },
        }),
    });

    expect(res.status).toBe("updated");
    expect(existsSync(`${outPath}-wal`)).toBe(false);
    expect(existsSync(`${outPath}-shm`)).toBe(false);

    const syncedStore = new NinjaBuildStore({ dbPath: outPath });
    openStores.push(syncedStore);
    const hits = syncedStore.searchBuilds({ league: "conquerorsofwraeclast" });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.character).toBe("CleanSyncHero");
  });
});

describe("lv90ToAllRatio & computeEntityCooccurrenceAnomalies", () => {
  it("computes lv90ToAllRatio per ascendancy and skill in getStats() and getFacetSummary()", () => {
    const dir = makeTempDir();
    const dbPath = join(dir, "facets.sqlite");
    const store = new NinjaBuildStore({ dbPath });
    openStores.push(store);

    const make = (account: string, character: string, ascendancy: string, mainSkill: string, level: number): NinjaBuildRecord => ({
      account,
      character,
      league: "Conquerors of Wraeclast",
      level,
      className: "Sorceress",
      ascendancy,
      mainSkill,
      dps: 1_000_000,
      ehp: 50_000,
      life: 2000,
      es: 3000,
      moveSpeed: 30,
      uniques: [],
      keystones: [],
      snapshotName: "snap-1",
      fetchedAt: "2026-12-20T00:00:00Z",
    });

    store.upsertBuilds([
      // Endgame climber: 3/4 >= 90 -> 0.75
      make("a1", "c1", "Stormweaver", "Spark", 96),
      make("a2", "c2", "Stormweaver", "Spark", 92),
      make("a3", "c3", "Stormweaver", "Spark", 90),
      make("a4", "c4", "Stormweaver", "Spark", 84),
      // Campaign starter trap: 1/4 >= 90 -> 0.25
      make("b1", "d1", "Titan", "Rolling Slam", 91),
      make("b2", "d2", "Titan", "Rolling Slam", 72),
      make("b3", "d3", "Titan", "Rolling Slam", 68),
      make("b4", "d4", "Titan", "Rolling Slam", 55),
    ]);

    const stats = store.getStats();
    expect(stats.lv90Count).toBe(4);
    expect(stats.lv90ToAllRatio).toBe(0.5);

    const stormAsc = stats.ascendancyFacets.find((f) => f.name === "Stormweaver");
    const titanAsc = stats.ascendancyFacets.find((f) => f.name === "Titan");
    expect(stormAsc).toMatchObject({ count: 4, lv90Count: 3, lv90ToAllRatio: 0.75, share: 0.5 });
    expect(titanAsc).toMatchObject({ count: 4, lv90Count: 1, lv90ToAllRatio: 0.25, share: 0.5 });

    const facets = store.getFacetSummary({ league: "conquerorsofwraeclast" });
    expect(facets.skills.find((f) => f.name === "Spark")?.lv90ToAllRatio).toBe(0.75);
    expect(facets.skills.find((f) => f.name === "Rolling Slam")?.lv90ToAllRatio).toBe(0.25);
  });

  it("detects cross-entity PMI/lift anomalies and computes matched-panel shareChangePct", () => {
    const makeChar = (
      account: string,
      name: string,
      level: number,
      ascendancy: string,
      mainSkill: string,
      uniques: string[],
      supports: string[],
      keystones: string[],
    ): LadderChar => ({
      league: "Conquerors of Wraeclast",
      account,
      name,
      ascendancy,
      level,
      mainSkill,
      supports,
      keystones,
      uniques,
      rareBases: [],
      modsBySlot: {},
      passiveNodes: [],
    });

    // 20 level-90+ chars:
    // - 3 sleeper chars co-run (Unique: "Polcirkeln", Skill: "Herald of Ice", Keystone: "Chaos Inoculation")
    // - 17 baseline chars run varied meta setups without Polcirkeln or Herald of Ice
    // - 5 low-level chars (lv 80) that should be filtered out by default minLevel=88
    const currentChars: LadderChar[] = [
      ...Array.from({ length: 3 }, (_, i) =>
        makeChar(`sleeper_${i}`, `S_${i}`, 93, "Invoker", "Ice Strike", ["Polcirkeln"], ["Martial Tempo"], ["Chaos Inoculation"]),
      ),
      ...Array.from({ length: 17 }, (_, i) =>
        makeChar(`meta_${i}`, `M_${i}`, 94, i < 10 ? "Stormweaver" : "Deadeye", "Spark", ["Dream Fragments"], ["Arcane Tempo"], ["Mind Over Matter"]),
      ),
      ...Array.from({ length: 5 }, (_, i) =>
        makeChar(`low_${i}`, `L_${i}`, 80, "Invoker", "Ice Strike", ["Polcirkeln"], ["Martial Tempo"], ["Chaos Inoculation"]),
      ),
    ];

    // Previous snapshot has 10 matched panel chars (all 3 sleepers + 7 meta), where only 1 sleeper previously wore Polcirkeln
    const previousChars: LadderChar[] = [
      makeChar("sleeper_0", "S_0", 87, "Invoker", "Ice Strike", ["Polcirkeln"], ["Martial Tempo"], ["Chaos Inoculation"]),
      makeChar("sleeper_1", "S_1", 86, "Invoker", "Ice Strike", [], ["Martial Tempo"], []),
      makeChar("sleeper_2", "S_2", 85, "Invoker", "Ice Strike", [], ["Martial Tempo"], []),
      ...Array.from({ length: 7 }, (_, i) =>
        makeChar(`meta_${i}`, `M_${i}`, 91, "Stormweaver", "Spark", ["Dream Fragments"], ["Arcane Tempo"], ["Mind Over Matter"]),
      ),
      // Unmatched extra char must be ignored in panel intersection
      makeChar("dropped_99", "Gone", 95, "Invoker", "Ice Strike", ["Polcirkeln"], ["Martial Tempo"], ["Chaos Inoculation"]),
    ];

    const res = computeEntityCooccurrenceAnomalies(currentChars, {
      minLevel: 88,
      minCount: 3,
      maxShare: 0.35,
      minLift: 2,
      previousChars,
    });

    expect(res.sampledCharacters).toBe(20);
    expect(res.matchedPanelCharacters).toBe(10);

    const polcCi = res.anomalies.find(
      (a) =>
        (a.entityA.name === "Polcirkeln" && a.entityB.name === "Chaos Inoculation") ||
        (a.entityA.name === "Chaos Inoculation" && a.entityB.name === "Polcirkeln"),
    );
    expect(polcCi).toBeDefined();
    // P(A)=3/20, P(B)=3/20, P(AB)=3/20 => lift = 20/3 = 6.6667, pmi = log2(20/3) = 2.737
    expect(polcCi!.count).toBe(3);
    expect(polcCi!.lift).toBeCloseTo(20 / 3, 3);
    expect(polcCi!.pmi).toBeCloseTo(Math.log2(20 / 3), 3);
    // Matched panel: current = 3/10 (30%), previous = 1/10 (10%) => +20%
    expect(polcCi!.shareChangePct).toBe(20);

    // High-share baseline pair (17/20 = 0.85 > maxShare 0.35) must be excluded
    expect(
      res.anomalies.some((a) => a.entityA.name === "Dream Fragments" || a.entityB.name === "Dream Fragments"),
    ).toBe(false);

    // Ascendancy filter isolates Invoker (only 3 chars, 100% share exceeds maxShare unless raised)
    const invokerOnly = computeEntityCooccurrenceAnomalies(currentChars, {
      minLevel: 88,
      ascendancy: "Invoker",
      minCount: 3,
      maxShare: 1.0,
      minLift: 1.0,
    });
    expect(invokerOnly.sampledCharacters).toBe(3);
    expect(invokerOnly.anomalies.length).toBeGreaterThan(0);
  });
});
