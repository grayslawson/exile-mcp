import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { importBuild } from "../character/import.js";
import { computeCraftPlan, MAX_CRAFT_PLAN_SIMS } from "../crafting/mdp.js";
import { MAX_ITEM_TEXT_BYTES, parsePoe2Item } from "../crafting/parser.js";
import { resolveBundledModPool } from "../data/pools.js";
import { priceItemWithComps } from "../economy/compPricing.js";
import { auditLootFilter, MAX_FILTER_TEXT_BYTES, parseLootFilter } from "../filter/audit.js";
import { MAX_TEXT_FILE_BYTES, resolveTextOrFileInput } from "../mcp/server.js";
import { sanitizeTelemetryString } from "../mcp/telemetry.js";
import { assertSafePublicUrl, isPrivateOrReservedIp } from "../meta/creators.js";
import { createNinjaClient, MAX_NINJA_CACHE_ENTRIES } from "../meta/ninjaClient.js";
import { gunzipReleaseBytes } from "../meta/ninjaIndex.js";
import { importPoe2BuildFromPath } from "../pob/buildFile.js";
import { buildSafeEngineEnv } from "../pob/engine.js";
import { compilePoe2Regex } from "../regex/compiler.js";
import {
  MAX_DISK_CACHE_ENTRY_BYTES,
  pruneTrade2DiskCache,
  writeTrade2DiskCache,
} from "../trade/diskCache.js";
import { lruGet, lruSet, readResponseBytesWithCap, readResponseTextWithCap } from "./httpLimits.js";

const tempDirs: string[] = [];
const mkTmp = () => {
  const d = mkdtempSync(join(tmpdir(), "exile-harden-"));
  tempDirs.push(d);
  return d;
};

afterEach(() => {
  for (const d of tempDirs.splice(0)) {
    rmSync(d, { recursive: true, force: true });
  }
});

describe("Security, Memory, Disk & CPU Hardening", () => {
  describe("SSRF & HTTP response bounds", () => {
    it("blocks hex-encoded IPv4-mapped IPv6 addresses (e.g. ::ffff:a9fe:a9fe metadata & ::ffff:7f00:1 loopback)", async () => {
      expect(isPrivateOrReservedIp("::ffff:169.254.169.254")).toBe(true);
      expect(isPrivateOrReservedIp("::ffff:a9fe:a9fe")).toBe(true);
      expect(isPrivateOrReservedIp("::ffff:7f00:1")).toBe(true);
      expect(isPrivateOrReservedIp("::ffff:a00:1")).toBe(true); // 10.0.0.1
      expect(isPrivateOrReservedIp("::ffff:c0a8:101")).toBe(true); // 192.168.1.1
      expect(isPrivateOrReservedIp("::ffff:101:101")).toBe(false); // 1.1.1.1 public

      await expect(assertSafePublicUrl("https://[::ffff:169.254.169.254]/latest/meta-data", { skipDns: true })).rejects.toThrow(
        /private\/reserved IP/i,
      );
      await expect(assertSafePublicUrl("https://[::ffff:127.0.0.1]/admin", { skipDns: true })).rejects.toThrow(
        /private\/reserved IP/i,
      );
    });

    it("rejects non-poe.ninja URLs in NinjaClient.getJson", async () => {
      const client = createNinjaClient({
        rateLimitPerSec: 0,
        fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      });
      await expect(client.getJson("http://169.254.169.254/latest/meta-data")).rejects.toThrow(/non-poe\.ninja/i);
      await expect(client.getJson("https://evil.example.com/steal")).rejects.toThrow(/non-poe\.ninja/i);
    });

    it("enforces streaming byte cap on readResponseTextWithCap (Content-Length & chunked body)", async () => {
      const clRes = new Response("small", {
        status: 200,
        headers: { "content-length": String(10_000) },
      });
      await expect(readResponseTextWithCap(clRes, 1024, "test")).rejects.toThrow(/safety limit/i);

      const bigBody = "x".repeat(4096);
      const streamRes = new Response(bigBody, { status: 200 });
      await expect(readResponseTextWithCap(streamRes, 1024, "test")).rejects.toThrow(/safety limit/i);

      const okRes = new Response("hello", { status: 200 });
      expect(await readResponseTextWithCap(okRes, 1024, "test")).toBe("hello");
    });

    it("cancels oversized chunked streams in readResponseBytesWithCap and blocks gzip bombs", async () => {
      let cancelled = false;
      let pulls = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls++;
          controller.enqueue(new Uint8Array(600).fill(0x42));
          if (pulls >= 10) controller.close();
        },
        cancel() {
          cancelled = true;
        },
      });
      const chunkedRes = new Response(stream, { status: 200 });
      await expect(readResponseBytesWithCap(chunkedRes, 1000, "release")).rejects.toThrow(/safety limit/i);
      expect(cancelled).toBe(true);
      expect(pulls).toBeLessThan(10);

      const clRes = new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-length": "5000" },
      });
      await expect(readResponseBytesWithCap(clRes, 1000, "release")).rejects.toThrow(/Content-Length/i);

      const okBytes = await readResponseBytesWithCap(new Response(new Uint8Array([1, 2, 3])), 1000, "release");
      expect([...okBytes]).toEqual([1, 2, 3]);

      // Small compressed payload that expands past the output cap (gzip bomb)
      const bomb = gzipSync(Buffer.alloc(64 * 1024, 0x41));
      expect(bomb.byteLength).toBeLessThan(1024);
      expect(() => gunzipReleaseBytes(bomb, 4096)).toThrow();
      expect(gunzipReleaseBytes(bomb, 128 * 1024).byteLength).toBe(64 * 1024);
    });
  });

  describe("Secret isolation (EXILE_MCP_POESESSID)", () => {
    it("strips EXILE_MCP_POESESSID and POESESSID from LuaJIT child env", () => {
      const safe = buildSafeEngineEnv({
        PATH: "/usr/bin",
        EXILE_MCP_POESESSID: "abcdef0123456789abcdef0123456789",
        POESESSID: "deadbeefdeadbeefdeadbeefdeadbeef",
        poesessid: "lower",
        HOME: "/home/exile",
      });
      expect(safe.EXILE_MCP_POESESSID).toBeUndefined();
      expect(safe.POESESSID).toBeUndefined();
      expect(safe.poesessid).toBeUndefined();
      expect(safe.PATH).toBe("/usr/bin");
      expect(safe.HOME).toBe("/home/exile");
    });

    it("scrubs POESESSID and bare 32+ hex cookies in sanitizeTelemetryString", () => {
      const scrubbed = sanitizeTelemetryString(
        "Failed with POESESSID=0123456789abcdef0123456789abcdef and raw 99887766554433221100aabbccddeeff",
      );
      expect(scrubbed).not.toContain("0123456789abcdef0123456789abcdef");
      expect(scrubbed).not.toContain("99887766554433221100aabbccddeeff");
      expect(scrubbed).toContain("[redacted-poesessid]");
      expect(scrubbed).toContain("[redacted-hex-token]");
    });
  });

  describe("Local file read & input size caps", () => {
    it("rejects oversized files in resolveTextOrFileInput", () => {
      const dir = mkTmp();
      const bigFile = join(dir, "huge.txt");
      writeFileSync(bigFile, Buffer.alloc(MAX_TEXT_FILE_BYTES + 1024, 0x41));
      expect(() => resolveTextOrFileInput(bigFile)).toThrow(/safety limit/i);
    });

    it("rejects oversized .build files in importPoe2BuildFromPath", () => {
      const dir = mkTmp();
      const bigBuild = join(dir, "huge.build");
      writeFileSync(bigBuild, Buffer.alloc(2 * 1024 * 1024 + 64, 0x20));
      expect(() => importPoe2BuildFromPath(bigBuild)).toThrow(/safety limit/i);
    });

    it("rejects oversized local build files in importBuild", async () => {
      const dir = mkTmp();
      const bigXml = join(dir, "huge.xml");
      writeFileSync(bigXml, Buffer.alloc(10 * 1024 * 1024 + 64, 0x20));
      await expect(importBuild(bigXml)).rejects.toThrow(/safety limit/i);
    });

    it("rejects oversized filter_text in parseLootFilter and auditLootFilter", () => {
      const giant = "Show\n".repeat(Math.ceil((MAX_FILTER_TEXT_BYTES + 1024) / 5));
      expect(() => parseLootFilter(giant)).toThrow(/safety limit/i);
      expect(() => auditLootFilter({ filter_text: giant })).toThrow(/safety limit/i);
    });

    it("rejects oversized item_text in parsePoe2Item and priceItemWithComps", async () => {
      const giantItem = "Rarity: Rare\n" + "x".repeat(MAX_ITEM_TEXT_BYTES + 128);
      expect(() => parsePoe2Item(giantItem)).toThrow(/safety limit/i);
      await expect(priceItemWithComps({ item_text: giantItem, liveComps: false })).rejects.toThrow(/safety limit/i);
    });
  });

  describe("ReDoS & CPU caps", () => {
    it("safely handles malicious ReDoS or invalid regex syntax in compilePoe2Regex exclude terms", () => {
      const start = Date.now();
      const res = compilePoe2Regex({
        domain: "waystone",
        exclude: ["(a+)+$", "[unclosed_group", "([a-zA-Z]+)*b"],
      });
      const elapsed = Date.now() - start;
      expect(elapsed).toBeLessThan(1000);
      expect(typeof res.regex).toBe("string");
    });

    it("caps sims in computeCraftPlan (including NaN and huge numbers)", () => {
      const pool = resolveBundledModPool("Solar Amulet");
      expect(pool).toBeTruthy();
      const resNaN = computeCraftPlan({
        pool: pool!,
        ilvl: 82,
        targets: ["+3 to Level of all Spell Skills"],
        sims: Number.NaN,
      });
      expect(resNaN.expected_cost_exalted).toBeGreaterThan(0);
      expect(resNaN.sims).toBe(2000);

      const resHuge = computeCraftPlan({
        pool: pool!,
        ilvl: 82,
        targets: ["+3 to Level of all Spell Skills"],
        sims: 999_999_999,
      });
      expect(resHuge.expected_cost_exalted).toBeGreaterThan(0);
      expect(resHuge.sims).toBe(MAX_CRAFT_PLAN_SIMS);
      expect(MAX_CRAFT_PLAN_SIMS).toBe(10_000);
    });
  });

  describe("Memory & Disk cache bounds", () => {
    it("evicts least-recently-used entries in lruGet/lruSet", () => {
      const m = new Map<string, number>();
      lruSet(m, "a", 1, 2);
      lruSet(m, "b", 2, 2);
      expect(lruGet(m, "a")).toBe(1); // refresh "a"
      lruSet(m, "c", 3, 2); // should evict "b", not "a"
      expect(m.has("a")).toBe(true);
      expect(m.has("b")).toBe(false);
      expect(m.has("c")).toBe(true);
    });

    it("bounds NinjaClient in-memory cache at MAX_NINJA_CACHE_ENTRIES", async () => {
      let calls = 0;
      const client = createNinjaClient({
        rateLimitPerSec: 0,
        fetchImpl: async () => {
          calls++;
          return new Response(JSON.stringify({ n: calls }), { status: 200 });
        },
      });
      const total = MAX_NINJA_CACHE_ENTRIES + 20;
      for (let i = 0; i < total; i++) {
        await client.getJson(`https://poe.ninja/poe2/api/data/item-${i}`);
      }
      // First entry should have been evicted, so re-fetching triggers a new network call
      const callsBefore = calls;
      await client.getJson("https://poe.ninja/poe2/api/data/item-0");
      expect(calls).toBe(callsBefore + 1);
    });

    it("sweeps stale .tmp files and rejects oversized entries in trade2 disk cache", () => {
      const dir = mkTmp();
      const staleTmp = join(dir, "search-deadbeef.json.tmp.1234.1000.abc");
      writeFileSync(staleTmp, "partial", "utf8");
      const oldTime = new Date(Date.now() - 20 * 60_000);
      utimesSync(staleTmp, oldTime, oldTime);

      const freshTmp = join(dir, "search-cafebabe.json.tmp.1234.2000.def");
      writeFileSync(freshTmp, "in-progress", "utf8");

      const removed = pruneTrade2DiskCache(dir, 500, Date.now());
      expect(removed).toBe(1);
      const remaining = readdirSync(dir);
      expect(remaining).not.toContain("search-deadbeef.json.tmp.1234.1000.abc");
      expect(remaining).toContain("search-cafebabe.json.tmp.1234.2000.def");

      const hugeVal = { blob: "x".repeat(MAX_DISK_CACHE_ENTRY_BYTES + 1024) };
      expect(writeTrade2DiskCache("search", "huge-key", hugeVal, 60_000, { cacheDir: dir })).toBe(false);
    });
  });
});
