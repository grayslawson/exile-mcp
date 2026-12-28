import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import {
  escapeXml,
  renderItemTooltipSvg,
  renderPassiveTreeClusterSvg,
  renderPassiveTreeOverviewSvg,
} from "./renderSvg.js";

function assertValidSvg(svg: string): void {
  expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
  expect(svg.endsWith("</svg>")).toBe(true);
  expect(svg).toMatch(/viewBox="0 0 \d+ \d+"/);
  expect(svg).not.toMatch(/\bNaN\b/);
  expect(svg).not.toMatch(/\bInfinity\b/);
  expect(svg).not.toMatch(/\bundefined\b/);
  // Ban glossary violations
  expect(svg).not.toMatch(/\bthe Divine\b|\bagainst the Divine\b|\bDivines\b/);
}

function loadDeadeyeAllocated(): number[] {
  const xml = readFileSync(resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-ice-shot-lvl92.xml"), "utf8");
  return xml.match(/<Spec[^>]*nodes="([^"]+)"/)![1]!.split(",").map(Number).filter(Boolean);
}

describe("PoE 2 SVG visual renderers (v3)", () => {
  const dir = mkdtempSync(join(tmpdir(), "exile-svg-v3-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("escapes XML special characters cleanly", () => {
    expect(escapeXml(`<script>&"test"'`)).toBe("&lt;script&gt;&amp;&quot;test&quot;&apos;");
  });

  it("renders a tight passive tree cluster zoom with exact curved arcs, mini-map, anchor, click-order key, and <= 5 callouts", () => {
    const allocatedIds = loadDeadeyeAllocated();
    const svg = renderPassiveTreeClusterSvg({
      title: "Deadeye - Next 6 Points",
      subtitle: "Path to Spectral Ward · +31.4% EHP",
      allocatedIds,
      highlightPathIds: [51741, 57821, 26034, 42805, 56838, 34324],
      contextHops: 2,
    });
    assertValidSvg(svg);
    expect(svg).toMatch(/viewBox="0 0 700 \d+"/);
    // Exact curved SVG circular arcs from PoB2 connection.orbit metadata + same-group orbits
    expect(svg).toMatch(/ A \d+\.\d+ \d+\.\d+ 0 0 [01] /);
    // Destination notable labeled + step numbers 1..6
    expect(svg).toContain("Spectral Ward");
    for (const n of [1, 2, 3, 4, 5, 6]) {
      expect(svg).toContain(`>${n}</text>`);
    }
    // Mini-map locator inset with compass/sector label
    expect(svg).toContain("NE · Monk");
    // Anchor node marker & in-game search tip pill
    expect(svg).toContain("Start here");
    expect(svg).toContain("In-game search: &quot;Spectral Ward&quot;");
    // Integrated numbered click-order key panel with exact node names and stats
    expect(svg).toContain("CLICK ORDER (6 PTS)");
    expect(svg).toContain("+5 to any Attribute");
    expect(svg).toContain("Evasion and Energy Shield");
    expect(svg).toContain("12% increased Evasion Rating");
    // Strictly <= 5 callout label plates on the graph canvas
    const calloutCount = (svg.match(/fill="#0b0d12" fill-opacity="0\.94"/g) ?? []).length;
    expect(calloutCount).toBeGreaterThanOrEqual(1);
    expect(calloutCount).toBeLessThanOrEqual(5);
  });

  it("uses exact connection.orbit curved arcs on mismatched-radius Spectral Ward edges", () => {
    const allocatedIds = loadDeadeyeAllocated();
    const svg = renderPassiveTreeClusterSvg({
      title: "Spectral Ward Arcs",
      allocatedIds,
      highlightPathIds: [26034, 42805, 56838, 34324],
      contextHops: 1,
    });
    assertValidSvg(svg);
    // All 3 edges along the wheel (26034->42805->56838->34324) are curved arcs in tree.lua
    const highlightArcs = svg.match(/<path d="M [\d.]+ [\d.]+ A [\d.]+ [\d.]+ 0 0 [01] [\d.]+ [\d.]+" fill="none" stroke="#86efac"/g) ?? [];
    expect(highlightArcs.length).toBeGreaterThanOrEqual(3);
  });

  it("renders remove/respec badge and jewel socket radius ring in cluster zoom", () => {
    const allocatedIds = loadDeadeyeAllocated();
    const svg = renderPassiveTreeClusterSvg({
      title: "Jewel Socket & Respec",
      allocatedIds,
      removeIds: [31683],
      jewelSockets: [{ id: 32671, radius: 1300, label: "Controlled Metamorphosis" }],
      contextHops: 1,
    });
    assertValidSvg(svg);
    expect(svg).toContain("Controlled Metamorphosis");
    expect(svg).toContain("RESPEC / DROP");
    expect(svg).toContain('stroke="#ef4444"');
  });

  it("falls back cleanly to BFS coordinates when tree pack omits x/y", () => {
    const dataPath = join(dir, "no-xy-tree.json.gz");
    writeFileSync(
      dataPath,
      gzipSync(
        JSON.stringify({
          version: "1_0",
          nodeCount: 5,
          classes: {},
          nodes: {
            "1": { n: "Start", k: "small" },
            "2": { n: "Step A", k: "small" },
            "3": { n: "Power Notable", k: "notable" },
            "4": { n: "Iron Keystone", k: "keystone" },
            "5": { n: "Socket", k: "jewel", js: 1 },
          },
          smallNodeIds: [1, 2],
          adj: { "1": [2], "2": [1, 3, 5], "3": [2, 4], "4": [3], "5": [2] },
        }),
      ),
    );
    const svg = renderPassiveTreeClusterSvg({
      title: "Fallback <Tree>",
      allocatedIds: [1, 2],
      highlightPathIds: [3, 4],
      jewelSockets: [{ id: 5, radius: 300 }],
      dataPath,
    });
    assertValidSvg(svg);
    expect(svg).toContain("FALLBACK &lt;TREE&gt;");
    expect(svg).toContain("Power Notable");
    expect(svg).toContain("Iron Keystone");
  });

  it("handles empty passive tree cluster inputs gracefully", () => {
    const svg = renderPassiveTreeClusterSvg({ title: "Empty", allocatedIds: [99999999] });
    assertValidSvg(svg);
    expect(svg).toContain("No matching passive tree nodes");
  });

  it("renders the full PoE 2 passive tree overview constellation with 6-class directional labels and glowing build", () => {
    const allocatedIds = loadDeadeyeAllocated();
    const svg = renderPassiveTreeOverviewSvg({
      title: "Deadeye Ice Shot - Level 92",
      subtitle: "Full passive constellation silhouette",
      className: "Ranger",
      ascendancy: "Deadeye",
      allocatedIds,
      highlightPathIds: [51741, 57821, 26034, 42805, 56838, 34324],
    });
    assertValidSvg(svg);
    expect(svg).toContain('viewBox="0 0 700 520"');
    // Curved orbital arcs appear in the full constellation web
    expect(svg).toMatch(/ A \d+\.\d+ \d+\.\d+ 0 0 [01] /);
    // All 6 PoE 2 class hub directional labels present
    expect(svg).toContain("WITCH / SORCERESS");
    expect(svg).toContain("MONK / SHADOW");
    expect(svg).toContain("RANGER / HUNTRESS");
    expect(svg).toContain("MERCENARY / DUELIST");
    expect(svg).toContain("WARRIOR / MARAUDER");
    expect(svg).toContain("DRUID / TEMPLAR");
    // Warm burnished gold allocated build + class start perimeter callout + compact bottom legend
    expect(svg).toContain("#e8bc68");
    expect(svg).toContain("Ranger Start");
    expect(svg).toContain("Deadeye (Ranger)");
    expect(svg).toContain("Keystones:");
  });

  it("renders narrow 440px authentic PoE 2 item tooltips across all rarities and mod colors", () => {
    for (const rarity of ["normal", "magic", "rare", "unique"] as const) {
      const s = renderItemTooltipSvg({
        name: `Test ${rarity}`,
        baseType: "Solar Amulet",
        rarity,
        mods: [{ text: "+12 to Spirit", kind: "implicit" }],
      });
      assertValidSvg(s);
      expect(s).toContain('viewBox="0 0 440 ');
    }

    const tooltip = renderItemTooltipSvg({
      name: "Empyrean Collar",
      baseType: "Solar Amulet",
      rarity: "rare",
      itemLevel: 82,
      quality: "+28%",
      requirements: "Requires Level 64",
      price: "85 div",
      mods: [
        { text: "+15 to Spirit", kind: "implicit" },
        { text: "+3 to Level of all Projectile Skills", kind: "fractured", tier: "T1", keep: true },
        { text: "+48 to maximum Energy Shield", kind: "explicit", tier: "T2", keep: true },
        { text: "+42 to Spirit", kind: "explicit", tier: "T1", keep: true },
        { text: "14% increased Rarity of Items found", kind: "explicit", ilvl: 41 },
        { text: "+27% to Cold Resistance", kind: "desecrated" },
        { text: "+12 to all Attributes", kind: "rune" },
      ],
      dangerModIndex: 4,
      dangerLabel: "Omen of Whittling targets lowest-ilvl mod (ilvl 41 Rarity) — safe once, but rerolling risks tying your ilvl 42 T1 Spirit.",
    });
    assertValidSvg(tooltip);
    expect(tooltip).toContain('width="440"');
    expect(tooltip).toContain("EMPYREAN COLLAR");
    expect(tooltip).toContain("SOLAR AMULET");
    expect(tooltip).toContain("#ffff77"); // rare title
    expect(tooltip).toContain("#c8a15a"); // rare border
    expect(tooltip).toContain("#8888ff"); // implicit/explicit
    expect(tooltip).toContain("#a29162"); // fractured
    expect(tooltip).toContain("#56d364"); // desecrated
    expect(tooltip).toContain("#4fd1c5"); // rune
    expect(tooltip).toContain('fill="#dc2626" fill-opacity="0.18"'); // single danger row wash
    expect(tooltip).toContain("Omen of Whittling targets lowest-ilvl mod");
    expect(tooltip).not.toContain("—"); // em-dash normalized in warning footer
    expect(tooltip).toContain("85 div");
  });

  it("handles non-finite dimensions, radii, node coordinates, and unknown rarities without NaN/Infinity or throwing", () => {
    const nanCoordPath = join(dir, "non-finite-tree.json.gz");
    writeFileSync(
      nanCoordPath,
      gzipSync(
        JSON.stringify({
          version: "1_0",
          nodeCount: 4,
          classes: {},
          nodes: {
            "1": { n: "Valid A", k: "small", x: 0, y: 0 },
            "2": { n: "Bad Node", k: "small", x: "INF_PLACEHOLDER", y: 100 },
            "3": { n: "Valid B", k: "notable", x: 200, y: 50 },
            "4": { n: "Socket", k: "jewel", js: 1, x: 100, y: -100 },
          },
          smallNodeIds: [1, 2],
          adj: { "1": [2, 3], "2": [1, 4], "3": [1, 4], "4": [2, 3] },
        }).replace('"INF_PLACEHOLDER"', "1e400"),
      ),
    );

    const cluster = renderPassiveTreeClusterSvg({
      title: "Non-finite Cluster",
      width: Number.NaN,
      height: Number.POSITIVE_INFINITY,
      allocatedIds: [1, 2, 3],
      highlightPathIds: [4],
      jewelSockets: [{ id: 4, radius: Number.POSITIVE_INFINITY, label: "Infinite Jewel" }],
      dataPath: nanCoordPath,
    });
    assertValidSvg(cluster);

    const overview = renderPassiveTreeOverviewSvg({
      title: "Non-finite Overview",
      width: Number.NaN,
      height: Number.POSITIVE_INFINITY,
      allocatedIds: [1, 2, 3, 4],
      dataPath: nanCoordPath,
    });
    assertValidSvg(overview);

    const tooltip = renderItemTooltipSvg({
      name: "Unknown Rarity Item",
      baseType: "Solar Amulet",
      rarity: "mythic" as unknown as "normal",
      width: Number.NaN,
      mods: [{ text: "+10 to Spirit", kind: "implicit" }],
    });
    assertValidSvg(tooltip);
  });
});
