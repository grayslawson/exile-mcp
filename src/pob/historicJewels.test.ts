import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import {
  HISTORIC_JEWELS,
  TinyMT32,
  buildHistoricJewelTrade2Chunks,
  computeParetoFrontier,
  deriveHistoricHiddenSeed,
  deriveHistoricNodeRng,
  formatHistoricJewelPob2ItemText,
  listHistoricJewelSockets,
  resolveSocketNotablesInRadius,
  solveHistoricJewelSeeds,
  tinymt32InitByArray,
  tinymt32NextUint32,
} from "./historicJewels.js";

const tmpDirs: string[] = [];

afterAll(() => {
  for (const dir of tmpDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function createCoordlessTreePack(): string {
  const dir = mkdtempSync(join(tmpdir(), "exile-mcp-historic-tree-"));
  tmpDirs.push(dir);
  const path = join(dir, "tree-no-coords.json.gz");
  const pack = {
    version: "1_0",
    nodeCount: 4,
    classes: {},
    smallNodeIds: [2],
    nodes: {
      "1": { n: "Jewel Socket", k: "jewel", js: 1 },
      "2": { n: "Small Node", k: "small", s: ["+10 to Strength"] },
      "3": { n: "Alpha Notable", k: "notable", nb: 1, s: ["20% increased Damage"] },
      "4": { n: "Beta Notable", k: "notable", nb: 1, s: ["10% increased maximum Life"] },
    },
    adj: {
      "1": [2],
      "2": [1, 3, 4],
      "3": [2],
      "4": [2],
    },
  };
  writeFileSync(path, gzipSync(Buffer.from(JSON.stringify(pack), "utf8")));
  return path;
}

describe("TinyMT32 PRNG (PoE 2 parameters)", () => {
  it("is deterministic and bit-exact across repeated calls with the same key", () => {
    const key = [1234, 6, 1, 14, 0];
    const a = tinymt32InitByArray(key);
    const b = new TinyMT32().initByArray(key);

    const seqA = Array.from({ length: 16 }, () => tinymt32NextUint32(a));
    const seqB = Array.from({ length: 16 }, () => b.nextUint32());

    expect(seqA).toEqual(seqB);
    for (const v of seqA) {
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(0xffffffff);
    }
  });

  it("diverges for distinct seed keys", () => {
    const a = tinymt32InitByArray([100, 6, 1, 0, 0]);
    const b = tinymt32InitByArray([101, 6, 1, 0, 0]);
    expect(tinymt32NextUint32(a)).not.toBe(tinymt32NextUint32(b));
  });

  it("derives valid 16-bit hidden seeds (0..65535) for both jewel types", () => {
    for (const jewelType of [6, 7] as const) {
      const seen = new Set<number>();
      for (const printedSeed of [100, 101, 500, 1337, 8000]) {
        const hidden = deriveHistoricHiddenSeed(printedSeed, jewelType, 3);
        expect(Number.isInteger(hidden)).toBe(true);
        expect(hidden).toBeGreaterThanOrEqual(0);
        expect(hidden).toBeLessThanOrEqual(0xffff);
        // Repeatability check
        expect(deriveHistoricHiddenSeed(printedSeed, jewelType, 3)).toBe(hidden);
        seen.add(hidden);
      }
      expect(seen.size).toBeGreaterThan(1);
    }

    // Jewel type and socket index must change the derived hidden seed
    const hHeroic = deriveHistoricHiddenSeed(1234, 6, 2);
    const hUndying = deriveHistoricHiddenSeed(1234, 7, 2);
    const hOtherSocket = deriveHistoricHiddenSeed(1234, 6, 5);
    expect(hHeroic).not.toBe(hUndying);
    expect(hHeroic).not.toBe(hOtherSocket);
  });

  it("derives deterministic per-node RNG streams in Step 2", () => {
    const hidden = deriveHistoricHiddenSeed(420, 6, 10);
    const r1 = tinymt32NextUint32(deriveHistoricNodeRng(46565, hidden));
    const r2 = tinymt32NextUint32(deriveHistoricNodeRng(46565, hidden));
    const rOther = tinymt32NextUint32(deriveHistoricNodeRng(27290, hidden));
    expect(r1).toBe(r2);
    expect(r1).not.toBe(rOther);
  });

  it("matches PoE 2 1.0.1 in-game break values using GGG's swapped-x/y TinyMT32 variant", () => {
    // Verified against PathOfBuilding-PoE2 PR #3194 (PassiveJewelSlots 0-based indices):
    // Heroic Tragedy seed 5998 (version 6) across 6 sockets.
    const heroicRecords: Array<[slotIndex: number, expectedBreak: number]> = [
      [0, 12545],   // socket 26725
      [4, 32675],   // socket 60735
      [5, -21986],  // socket 61834
      [11, -7487],  // socket 7960
      [13, -32132], // socket 55190
      [18, 3179],   // socket 26196
    ];
    for (const [slotIndex, expectedBreak] of heroicRecords) {
      const hidden = deriveHistoricHiddenSeed(5998, 6, slotIndex);
      const signedBreak = (hidden << 16) >> 16;
      expect(signedBreak).toBe(expectedBreak);
    }

    // Undying Hate (version 7) spot-checks from PR #3194 OVERRIDE_RECORDS.
    const undyingRecords: Array<[seed: number, slotIndex: number, expectedBreak: number]> = [
      [20173, 4, 29315],  // socket 60735
      [15242, 4, 9986],   // socket 60735
      [15340, 4, -5703],  // socket 60735
      [7717, 5, 29476],   // socket 61834
    ];
    for (const [seed, slotIndex, expectedBreak] of undyingRecords) {
      const hidden = deriveHistoricHiddenSeed(seed, 7, slotIndex);
      const signedBreak = (hidden << 16) >> 16;
      expect(signedBreak).toBe(expectedBreak);
    }
  });
});

describe("HISTORIC_JEWELS catalog", () => {
  it("contains verified Heroic Tragedy & Undying Hate specs and leader Trade2 option IDs", () => {
    expect(HISTORIC_JEWELS.heroic_tragedy.jewel_type).toBe(6);
    expect(HISTORIC_JEWELS.heroic_tragedy.seed_min).toBe(100);
    expect(HISTORIC_JEWELS.heroic_tragedy.seed_max).toBe(8000);
    expect(HISTORIC_JEWELS.heroic_tragedy.sinister_socket_compatible).toBe(false);
    expect(HISTORIC_JEWELS.heroic_tragedy.leaders.vorana?.trade2_stat_id).toBe("explicit.stat_3418580811|21");
    expect(HISTORIC_JEWELS.heroic_tragedy.leaders.vorana?.keystone).toBe("Black Scythe Training");
    expect(HISTORIC_JEWELS.heroic_tragedy.leaders.vorana?.keystone_verified).toBe(true);
    expect(HISTORIC_JEWELS.heroic_tragedy.leaders.medved?.trade2_stat_id).toBe("explicit.stat_3418580811|22");
    expect(HISTORIC_JEWELS.heroic_tragedy.leaders.medved?.keystone).toBe("Circular Teachings");
    expect(HISTORIC_JEWELS.heroic_tragedy.leaders.medved?.keystone_verified).toBe(true);
    expect(HISTORIC_JEWELS.heroic_tragedy.leaders.olroth?.trade2_stat_id).toBe("explicit.stat_3418580811|23");
    expect(HISTORIC_JEWELS.heroic_tragedy.leaders.olroth?.keystone).toBe("Knightly Tenets");
    expect(HISTORIC_JEWELS.heroic_tragedy.leaders.olroth?.keystone_verified).toBe(true);

    expect(HISTORIC_JEWELS.undying_hate.jewel_type).toBe(7);
    expect(HISTORIC_JEWELS.undying_hate.seed_min).toBe(79);
    expect(HISTORIC_JEWELS.undying_hate.seed_max).toBe(30977);
    expect(HISTORIC_JEWELS.undying_hate.sinister_socket_compatible).toBe(false);
    expect(HISTORIC_JEWELS.undying_hate.desecration_warning).toMatch(/unstable/i);
    expect(HISTORIC_JEWELS.undying_hate.leaders.amanamu?.trade2_stat_id).toBe("explicit.stat_3418580811|24");
    expect(HISTORIC_JEWELS.undying_hate.leaders.amanamu?.keystone).toBe("Sacrifice of Flesh");
    expect(HISTORIC_JEWELS.undying_hate.leaders.kulemak?.trade2_stat_id).toBe("explicit.stat_3418580811|25");
    expect(HISTORIC_JEWELS.undying_hate.leaders.kulemak?.keystone).toBe("Sacrifice of Loyalty");
    expect(HISTORIC_JEWELS.undying_hate.leaders.kurgal?.trade2_stat_id).toBe("explicit.stat_3418580811|26");
    expect(HISTORIC_JEWELS.undying_hate.leaders.kurgal?.keystone).toBe("Sacrifice of Mind");
    expect(HISTORIC_JEWELS.undying_hate.leaders.tecrod?.trade2_stat_id).toBe("explicit.stat_3418580811|27");
    expect(HISTORIC_JEWELS.undying_hate.leaders.tecrod?.keystone).toBe("Sacrifice of Blood");
    expect(HISTORIC_JEWELS.undying_hate.leaders.ulaman?.trade2_stat_id).toBe("explicit.stat_3418580811|28");
    expect(HISTORIC_JEWELS.undying_hate.leaders.ulaman?.keystone).toBe("Sacrifice of Sight");
    for (const leader of Object.values(HISTORIC_JEWELS.undying_hate.leaders)) {
      expect(leader.keystone_verified).toBe(true);
      expect(leader.keystone_description).toBeTruthy();
    }
  });
});

describe("Historic jewel socket & radius resolution", () => {
  it("lists bundled tree jewel sockets sorted by node_id with deterministic socket_index", () => {
    const sockets = listHistoricJewelSockets();
    expect(sockets.length).toBeGreaterThan(50);
    for (let i = 0; i < sockets.length; i++) {
      expect(sockets[i]!.socket_index).toBe(i);
      if (i > 0) expect(sockets[i]!.node_id).toBeGreaterThan(sockets[i - 1]!.node_id);
    }
    const zarokh = sockets.find((s) => s.node_id === 11184);
    expect(zarokh?.sinister).toBe(true);
    const normal = sockets.find((s) => s.node_id === 7960);
    expect(normal?.sinister).toBe(false);
  });

  it("resolves notables using node coordinates on bundled tree-1.0.json.gz", () => {
    const res = resolveSocketNotablesInRadius(7960);
    expect(res.resolution_mode).toBe("coordinates");
    expect(res.socket.sinister).toBe(false);
    expect(res.notables.length).toBeGreaterThan(5);
    expect(res.notables[0]!.distance).toBeLessThanOrEqual(res.radius_units);
  });

  it("falls back to BFS graph hop distance when coordinates are absent", () => {
    const dataPath = createCoordlessTreePack();
    const res = resolveSocketNotablesInRadius(1, { dataPath, maxHops: 3 });
    expect(res.resolution_mode).toBe("graph_hops");
    expect(res.notables.map((n) => n.name).sort()).toEqual(["Alpha Notable", "Beta Notable"]);
    expect(res.notables.every((n) => n.metric === "graph_hops" && n.distance === 2)).toBe(true);
  });

  it("rejects Sinister Jewel Socket #11184 with a clear warning", () => {
    const result = solveHistoricJewelSeeds({
      jewel: "heroic_tragedy",
      leader: "vorana",
      socket_node_id: 11184,
      seeds: [100, 101, 102],
    });
    expect(result.sinister_socket_rejected).toBe(true);
    expect(result.evaluated_seed_count).toBe(0);
    expect(result.top_seeds).toEqual([]);
    expect(result.trade2_chunks).toEqual([]);
    expect(result.warnings.some((w) => /Sinister Jewel Socket/i.test(w) && w.includes("11184"))).toBe(true);
  });
});

describe("solveHistoricJewelSeeds", () => {
  it("respects keep_original_node_ids and skips replacing kept notables", () => {
    const radius = resolveSocketNotablesInRadius(7960);
    const keepIds = radius.notables.slice(0, 2).map((n) => n.node_id);

    const res = solveHistoricJewelSeeds({
      jewel: "heroic_tragedy",
      leader: "olroth",
      socket_node_id: 7960,
      keep_original_node_ids: keepIds,
      seeds: [500, 501, 502, 503],
      goal: "dps",
    });

    expect(res.sinister_socket_rejected).toBe(false);
    expect(res.evaluated_seed_count).toBe(4);
    for (const ev of res.top_seeds) {
      expect(ev.kept_original_count).toBe(2);
      for (const id of keepIds) {
        const node = ev.notables.find((n) => n.node_id === id);
        expect(node?.kept_original).toBe(true);
        expect(node?.dps_score).toBe(0);
        expect(node?.ehp_score).toBe(0);
      }
    }
    expect(res.verification_note).toMatch(/solvedexile\.com/i);
  });

  it("supports 'at least K of N' desired_notables + min_desired_match bucket matching", () => {
    const desired = ["crit", "life", "spirit"];
    const res = solveHistoricJewelSeeds({
      jewel: "heroic_tragedy",
      leader: "medved",
      socket_node_id: 7960,
      desired_notables: desired,
      min_desired_match: 2,
      seed_start: 100,
      seed_end: 299,
      goal: "notables",
      limit: 20,
    });

    expect(res.min_desired_match).toBe(2);
    expect(res.matched_seed_count).toBeGreaterThan(0);
    expect(res.matched_seed_count).toBeLessThanOrEqual(res.evaluated_seed_count);
    for (const ev of res.top_seeds) {
      expect(ev.desired_match_count).toBeGreaterThanOrEqual(2);
      expect(ev.desired_matches.length).toBe(ev.desired_match_count);
    }
  });

  it("maintains strict Pareto frontier non-dominance invariants", () => {
    const res = solveHistoricJewelSeeds({
      jewel: "heroic_tragedy",
      leader: "vorana",
      socket_node_id: 7960,
      seed_start: 100,
      seed_end: 249,
      goal: "balanced",
    });

    expect(res.pareto_frontier.length).toBeGreaterThan(0);
    for (const a of res.pareto_frontier) {
      for (const b of res.pareto_frontier) {
        const strictlyDominated =
          b.dps_score >= a.dps_score &&
          b.ehp_score >= a.ehp_score &&
          (b.dps_score > a.dps_score || b.ehp_score > a.ehp_score);
        expect(strictlyDominated).toBe(false);
      }
    }

    // Synthetic unit check for exact tie handling
    const mk = (seed: number, dps: number, ehp: number) => ({
      seed,
      hidden_seed: seed,
      dps_score: dps,
      ehp_score: ehp,
      utility_score: 0,
      combined_score: dps + ehp,
      desired_matches: [],
      desired_match_count: 0,
      kept_original_count: 0,
      notables: [],
      pob2_item_text: "",
    });
    const frontier = computeParetoFrontier([
      mk(1, 100, 50),
      mk(2, 80, 90),
      mk(3, 70, 40), // dominated by 1 and 2
      mk(4, 100, 50), // tie with 1
      mk(5, 50, 110),
    ]);
    expect(frontier.map((p) => p.seed)).toEqual([1, 4, 2, 5]);
  });

  it("generates PoB2 item text and warns about desecration on Undying Hate", () => {
    const textHeroic = formatHistoricJewelPob2ItemText(
      HISTORIC_JEWELS.heroic_tragedy,
      HISTORIC_JEWELS.heroic_tragedy.leaders.vorana!,
      1234,
    );
    expect(textHeroic).toContain("Heroic Tragedy");
    expect(textHeroic).toContain("Remembrancing 1234 songworthy deeds by the line of Vorana");
    expect(textHeroic).toContain("Passives in radius are Conquered by the Kalguur");
    expect(textHeroic).toContain("Limited to: 1 Historic");

    const textUndying = formatHistoricJewelPob2ItemText(
      HISTORIC_JEWELS.undying_hate,
      HISTORIC_JEWELS.undying_hate.leaders.tecrod!,
      9876,
    );
    expect(textUndying).toContain("Undying Hate");
    expect(textUndying).toContain("Glorifying the defilement of 9876 souls in tribute to Tecrod");
    expect(textUndying).toContain("Passives in radius are Conquered by the Abyssals");
    expect(textUndying).toContain("Desecration makes this item unstable");

    const res = solveHistoricJewelSeeds({
      jewel: "undying_hate",
      leader: "tecrod",
      socket_node_id: 7960,
      seeds: [79, 500, 1000],
    });
    expect(res.warnings.some((w) => /Desecration/i.test(w))).toBe(true);
    expect(res.top_seeds[0]?.pob2_item_text).toContain("Undying Hate");
  });

  it("builds chunked zero-rate-limit Trade2 URLs (<= 30 seeds per URL) with stat_3418580811|<id>", () => {
    const seeds = Array.from({ length: 65 }, (_, i) => 100 + i);
    const chunks = buildHistoricJewelTrade2Chunks(
      HISTORIC_JEWELS.heroic_tragedy,
      HISTORIC_JEWELS.heroic_tragedy.leaders.vorana!,
      seeds,
      "Conquerors of Wraeclast",
    );

    expect(chunks.map((c) => c.seeds.length)).toEqual([30, 30, 5]);
    for (const chunk of chunks) {
      expect(chunk.link.url).toContain("https://www.pathofexile.com/trade2/search/poe2/");
      const stats = (chunk.link.query as { query: { stats: Array<{ type: string; value?: { min?: number }; filters: Array<{ id: string; value?: { min?: number; max?: number } }> }> } }).query.stats;
      const countGroup = stats.find((g) => g.type === "count");
      expect(countGroup).toBeDefined();
      expect(countGroup?.value?.min).toBe(1);
      expect(countGroup?.filters.length).toBe(chunk.seeds.length);
      for (let i = 0; i < chunk.seeds.length; i++) {
        expect(countGroup?.filters[i]?.id).toBe("explicit.stat_3418580811|21");
        expect(countGroup?.filters[i]?.value).toEqual({ min: chunk.seeds[i], max: chunk.seeds[i] });
      }
      expect(chunk.link.unresolved_stats).toBeUndefined();
    }
  });

  it("completes default bounded scan quickly without banned glossary phrasing", () => {
    const t0 = performance.now();
    const res = solveHistoricJewelSeeds({
      jewel: "heroic_tragedy",
      leader: "olroth",
      socket_node_id: 7960,
    });
    const elapsedMs = performance.now() - t0;

    expect(res.evaluated_seed_count).toBe(256);
    expect(res.trade2_chunks.length).toBe(Math.ceil(256 / 30));
    expect(elapsedMs).toBeLessThan(1000);

    const serialized = JSON.stringify(res);
    expect(serialized).not.toMatch(/\bthe Divine\b/i);
    expect(serialized).not.toMatch(/\bagainst the Divine\b/i);
    expect(serialized).not.toMatch(/\bDivines\b/);
  });
});
