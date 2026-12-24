import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  buildElicitationHint,
  buildMissingParamElicitation,
  parseClientElicitationCapabilities,
} from "./elicitation.js";
import {
  buildBatchPriceCard,
  buildCommanderPlanCard,
  buildCraftPlanCard,
  buildFilterDiffCard,
  buildPeerDiffCard,
  buildPobAuditCard,
  buildPriceItemCard,
  buildToolUiMeta,
  buildWaystoneRegexCard,
  escapeHtml,
  formatUiCardMarkdown,
  MCP_APP_MIME_TYPE,
  MCP_UI_RESOURCES,
  renderBatchPriceCardAppHtml,
  renderCraftCardAppHtml,
  renderFilterDiffCardAppHtml,
  renderPeerDiffCardAppHtml,
  renderPriceCardAppHtml,
  renderUiCardSvg,
  sanitizeHttpsUrl,
  type ExileMcpUiCard,
} from "./uiCards.js";

describe("MCP Apps UI Cards (uiCards.ts)", () => {
  it("exports MCP App MIME type and all 5 UI resources", () => {
    expect(MCP_APP_MIME_TYPE).toBe("text/html;profile=mcp-app");
    expect(MCP_UI_RESOURCES).toHaveLength(5);
    expect(MCP_UI_RESOURCES.map((r) => r.uri)).toEqual([
      "exile-mcp://ui/craft-card",
      "exile-mcp://ui/price-card",
      "exile-mcp://ui/batch-price-card",
      "exile-mcp://ui/peer-diff-card",
      "exile-mcp://ui/filter-diff-card",
    ]);
    for (const res of MCP_UI_RESOURCES) {
      expect(res.mimeType).toBe(MCP_APP_MIME_TYPE);
    }
  });

  it("buildCraftPlanCard builds complete badges, stats, steps with recovery, warnings, and actions", () => {
    const card = buildCraftPlanCard({
      base: "Breach Ring",
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      recommended_strategy: "SSP MDP optimal policy",
      expected_cost_exalted: 145.5,
      p10_exalted: 42,
      p50_exalted: 120,
      p80_exalted: 210,
      p95_exalted: 340,
      buy_exalted: 260,
      bailout_exalted: 210,
      sunk_cost_restart_ex: 15,
      trade_vs_craft: "CRAFT",
      solver: "ssp_mdp",
      sims: 2000,
      provenance: "Community estimate mod weights for PoE2 1.0",
      tradeSearchUrl: "https://www.pathofexile.com/trade2/search/poe2/Standard",
      steps: [
        {
          step: 1,
          action: "Omen of Sinistral Exaltation + Perfect Exalted Orb",
          cost_exalted: 48,
          hit_prob: 0.28,
          notes: "Targets prefix life pool",
          recovery: {
            onHit: "Lock prefix and proceed to suffix slam",
            onMiss: "Use Omen of Whittling to remove low-ilvl junk",
            bailoutNote: "Restart base above 210 ex",
          },
        },
      ],
    });

    expect(card.schemaVersion).toBe("1.0");
    expect(card.kind).toBe("craft_plan");
    expect(card.resourceUri).toBe("exile-mcp://ui/craft-card");
    expect(card.title).toContain("Breach Ring");
    expect(card.title).toContain("ilvl 82");
    expect(card.badges.some((b) => b.label === "CRAFT" && b.tone === "positive")).toBe(true);
    expect(card.badges.some((b) => b.label === "SSP MDP" && b.tone === "gold")).toBe(true);
    expect(card.stats.some((s) => s.label === "Expected Cost" && s.value === "145.5 ex")).toBe(true);
    expect(card.stats.some((s) => s.value.includes("p50 120 ex") && s.value.includes("p80 210 ex") && s.value.includes("p95 340 ex"))).toBe(true);
    expect(card.stats.some((s) => s.label === "Bailout Threshold" && s.value === "210 ex")).toBe(true);
    expect(card.steps).toHaveLength(1);
    expect(card.steps?.[0]?.onHit).toContain("Lock prefix");
    expect(card.steps?.[0]?.onMiss).toContain("Omen of Whittling");
    expect(card.warnings?.some((w) => /Provisional weights/i.test(w))).toBe(true);
    expect(card.actions?.some((a) => a.kind === "url" && a.value.startsWith("https://"))).toBe(true);
    expect(card.actions?.some((a) => a.kind === "copy")).toBe(true);
  });

  it("buildPriceItemCard builds ex/div ranges, tier band, meta demand, start price, and safe Trade2 URL", () => {
    const card = buildPriceItemCard({
      item: {
        name: "Storm Coil",
        baseType: "Breach Ring",
        ilvl: 82,
        corrupted: false,
      },
      leagueStage: "week1_2",
      confidence: "medium",
      tierBand: "great",
      estimatedMinEx: 1200,
      estimatedMaxEx: 4200,
      estimatedMinDiv: 10,
      estimatedMaxDiv: 35,
      divineInExalted: 120,
      recommendedStartPrice: "35 div (walk down toward 10 div if unsold)",
      metaDemandMultiplier: 1.35,
      metaDemandBuilds: ["Spell / ES Caster (Stormweaver)", "Bow / Projectile Crit (Deadeye)"],
      synergyScore: 81.5,
      totalResistance: 118,
      sellingTips: ["List at top of range when zero comps exist."],
      tradeSearchUrl: "https://www.pathofexile.com/trade2/search/poe2/Standard?q=abc",
      caveat: "Fundamental zero-comp valuation estimate.",
    });

    expect(card.kind).toBe("price_item");
    expect(card.resourceUri).toBe("exile-mcp://ui/price-card");
    expect(card.title).toBe("Storm Coil — Breach Ring");
    expect(card.badges.some((b) => b.label === "Great" && b.tone === "positive")).toBe(true);
    expect(card.badges.some((b) => b.label === "Meta 1.35x" && b.tone === "gold")).toBe(true);
    expect(card.stats.some((s) => s.label === "Estimated Range (ex)" && s.value === "1,200–4,200 ex")).toBe(true);
    expect(card.stats.some((s) => s.label === "Estimated Range (div)" && s.value === "10–35 div")).toBe(true);
    expect(card.stats.some((s) => s.label === "Recommended Start Price" && s.value.includes("35 div"))).toBe(true);
    expect(card.actions?.some((a) => a.kind === "url" && a.value.startsWith("https://www.pathofexile.com/trade2/"))).toBe(true);
    expect(card.actions?.some((a) => a.kind === "copy" && a.value.includes("35 div"))).toBe(true);
    expect(card.warnings?.some((w) => w.includes("zero-comp"))).toBe(true);
  });

  it("buildPobAuditCard builds dewatered vs raw DPS, inflation ratio, EHP, bottlenecks, and inflation warnings", () => {
    const card = buildPobAuditCard({
      build: { className: "Sorceress", ascendancy: "Stormweaver", level: 92, mainSkill: "Spark" },
      stats: {
        dps: 2_000_000,
        dewatered_dps: 1_200_000,
        ehp: 42_500,
        life: 1850,
        es: 6400,
        fire_res: 75,
        cold_res: 75,
        lightning_res: 75,
        chaos_res: 20,
      },
      inflation_flags: [
        { flag: "boss_not_set", severity: "high", reason: "Target enemy is not set to Pinnacle Boss.", dps_discount_pct: 25 },
        { flag: "inflated_shock", severity: "medium", reason: "Shock effect set to 50%.", dps_discount_pct: 12 },
      ],
      bottlenecks: [
        {
          rank: 1,
          category: "defence",
          issue: "Low Chaos Resistance (20%)",
          fix: "Add Soul Core of Tacati or Amethyst Ring",
          impact: "Prevents double-ES chaos shred",
        },
      ],
      verdict: "Found 1 priority bottleneck and 2 inflation flags.",
    });

    expect(card.kind).toBe("pob_audit");
    expect(card.title).toBe("PoB2 Audit: Stormweaver (Lv 92)");
    expect(card.badges.some((b) => b.label === "2 Inflation Flags" && b.tone === "critical")).toBe(true);
    expect(card.stats.some((s) => s.label === "Heuristic Boss Est. DPS" && s.value === "1.20M")).toBe(true);
    expect(card.stats.some((s) => s.label === "Raw DPS" && s.value === "2.00M")).toBe(true);
    expect(card.stats.some((s) => s.label === "Inflation Ratio" && s.value === "1.67x")).toBe(true);
    expect(card.stats.some((s) => s.label === "Effective HP (EHP)" && s.value === "42.5k")).toBe(true);
    expect(card.steps).toHaveLength(1);
    expect(card.steps?.[0]?.title).toContain("Low Chaos Resistance");
    expect(card.warnings).toHaveLength(2);
    expect(card.warnings?.[0]).toContain("boss_not_set");
  });

  it("buildPobAuditCard surfaces 1.0.0 migration_notes in warnings without duplicating flags", () => {
    const card = buildPobAuditCard({
      build: { className: "Shadow", ascendancy: "Assassin", level: 94, mainSkill: "Viper Strike" },
      stats: { dps: 1_000_000, dewatered_dps: 950_000, ehp: 30_000 },
      inflation_flags: [
        {
          flag: "removed_volatility_1_0",
          severity: "medium",
          reason: "PoE2 1.0.0 migration: Volatility was removed in 1.0.0.",
          dps_discount_pct: 5,
        },
      ],
      migration_notes: [
        {
          flag: "removed_volatility_1_0",
          severity: "medium",
          reason: "PoE2 1.0.0 migration: Volatility was removed in 1.0.0.",
        },
        {
          flag: "removed_catharsis_1_0",
          severity: "low",
          reason: "PoE2 1.0.0 migration: Catharsis support can no longer be obtained.",
        },
        {
          flag: "removed_vision_rune_1_0",
          severity: "low",
          reason: "PoE2 1.0.0 migration: Vision Runes can no longer be obtained.",
        },
        {
          flag: "charm_slot_cap_1_0",
          severity: "low",
          reason: "PoB lists 7 Charm slots; PoE2 1.0.0 raises the maximum to 6 Charm slots.",
        },
      ],
      bottlenecks: [],
      verdict: "Found 0 priority bottlenecks.",
    });

    expect(card.warnings).toHaveLength(4);
    expect(card.warnings?.filter((w) => w.includes("removed_volatility_1_0"))).toHaveLength(1);
    expect(card.warnings?.some((w) => w.includes("removed_catharsis_1_0") && w.includes("Catharsis"))).toBe(true);
    expect(card.warnings?.some((w) => w.includes("removed_vision_rune_1_0") && w.includes("Vision Runes"))).toBe(true);
    expect(card.warnings?.some((w) => w.includes("charm_slot_cap_1_0") && w.includes("6 Charm slots"))).toBe(true);
    expect(checkPoe2Copy(JSON.stringify(card)).ok).toBe(true);
  });

  it("buildCommanderPlanCard builds recommendation badge, Net EV, Offline Success %, and hazard warnings", () => {
    const dispatchCard = buildCommanderPlanCard({
      recommendation: "DISPATCH_OFFLINE",
      estimatedSuccessRate: 0.89,
      expectedReturnExPerMap: 24.5,
      expectedNetProfitExPerMap: 16.5,
      expectedOfflineProfitEx: 594,
      mapsPerCommander: 12,
      totalMapsQueued: 36,
      riskTier: "low",
      rationale: ["Positive offline ROI (+16.5 ex/map at 89% success) across 3 Commanders."],
      tips: ["Keep all 3 Commanders queued before logging off."],
    });

    expect(dispatchCard.kind).toBe("commander_plan");
    expect(dispatchCard.badges.some((b) => b.label === "DISPATCH_OFFLINE" && b.tone === "positive")).toBe(true);
    expect(dispatchCard.stats.some((s) => s.label === "Net EV / Map" && s.value === "+16.5 ex")).toBe(true);
    expect(dispatchCard.stats.some((s) => s.label === "Offline Success %" && s.value === "89%")).toBe(true);
    expect(dispatchCard.steps).toHaveLength(1);

    const manualCard = buildCommanderPlanCard({
      recommendation: "RUN_MANUALLY",
      estimatedSuccessRate: 0.48,
      expectedReturnExPerMap: 12,
      expectedNetProfitExPerMap: -8,
      expectedOfflineProfitEx: -96,
      riskTier: "high",
      rationale: ["Commander wipeout risk is too high (48% success) for a 20 ex loadout."],
    });
    expect(manualCard.badges.some((b) => b.label === "RUN_MANUALLY" && b.tone === "warning")).toBe(true);
    expect(manualCard.warnings?.some((w) => w.includes("wipeout risk"))).toBe(true);

    const provisionalCard = buildCommanderPlanCard({
      patch: "1.0.0",
      provenance: "provisional_pre_launch_heuristic",
      caveat:
        "PoE2 1.0.0 patch notes confirm real-time Atlas Commanders clearing queued Waystones with recruited troops, while exact loot multiplier (78% baseline heuristic), success curve, and maps-per-hour clear rates are provisional pre-launch estimates until live 1.0.0 launch telemetry lands.",
      recommendation: "DISPATCH_OFFLINE",
      estimatedSuccessRate: 0.89,
      expectedReturnExPerMap: 24.5,
      expectedNetProfitExPerMap: 16.5,
      expectedOfflineProfitEx: 594,
      riskTier: "low",
      rationale: ["Positive offline ROI (+16.5 ex/map at 89% success)."],
    });
    expect(provisionalCard.badges.some((b) => b.label === "Provisional Heuristic")).toBe(true);
    expect(provisionalCard.warnings?.some((w) => /provisional pre-launch estimates/i.test(w))).toBe(true);
    expect(checkPoe2Copy(JSON.stringify(provisionalCard)).ok).toBe(true);
  });

  it("buildWaystoneRegexCard builds compiled regex, copy action, char count, and 0-FP verification badge", () => {
    const card = buildWaystoneRegexCard({
      domain: "waystone",
      regex: "!\"less rec|elem.*pen\" \"pack size\"",
      char_length: 34,
      max_chars: 50,
      within_client_limit: true,
      false_positives: 0,
      false_negatives: 0,
      clauses: [
        { kind: "exclude", label: "Avoid hazards", formatted: "!\"less rec|elem.*pen\"", matched_mods: ["less recovery", "ele pen"] },
        { kind: "include", label: "Pack size", formatted: "\"pack size\"", matched_mods: ["increased pack size"] },
      ],
      omitted_clauses: [],
      warnings: [],
    });

    expect(card.kind).toBe("waystone_regex");
    expect(card.badges.some((b) => b.label === "0 False Positives Verified" && b.tone === "positive")).toBe(true);
    expect(card.stats.some((s) => s.label === "Character Budget" && s.value === "34 / 50")).toBe(true);
    expect(card.actions?.some((a) => a.kind === "copy" && a.value === "!\"less rec|elem.*pen\" \"pack size\"")).toBe(true);
    expect(card.steps).toHaveLength(2);
  });

  it("buildBatchPriceCard builds highlights, sortable rows, live_comps vs heuristic_fallback badges, and Trade2 comp links", () => {
    const card = buildBatchPriceCard({
      league: "Standard",
      total_items: 2,
      priced_live: 1,
      rate_limited_count: 0,
      highlight_min_div: 2,
      truncated_count: 0,
      rates: { exaltedPerDivine: 120 },
      items: [
        {
          index: 0,
          name: "Grim Band",
          baseType: "Breach Ring",
          rarity: "Rare",
          pricingMethod: "heuristic_fallback",
          confidence: "low",
          tierBand: "average",
          estimatedMinEx: 20,
          estimatedMaxEx: 50,
          estimatedMinDiv: 0.17,
          estimatedMaxDiv: 0.42,
          recommendedStartPrice: "50 ex",
          tradeSearchUrl: "https://www.pathofexile.com/trade2/search/poe2/Standard?q=ring",
          compSearchUrl: null,
          rate_limited_skipped: false,
        },
        {
          index: 1,
          name: "Storm Coil",
          baseType: "Siphoning Wand",
          rarity: "Rare",
          pricingMethod: "live_comps",
          confidence: "high",
          tierBand: "gg_premium",
          estimatedMinEx: 600,
          estimatedMaxEx: 1200,
          estimatedMinDiv: 5,
          estimatedMaxDiv: 10,
          recommendedStartPrice: "10 div",
          tradeSearchUrl: "https://www.pathofexile.com/trade2/search/poe2/Standard?q=wand",
          compSearchUrl: "https://www.pathofexile.com/trade2/search/poe2/Standard/comp123",
          rate_limited_skipped: false,
        },
      ],
      warnings: [],
    });

    expect(card.kind).toBe("batch_price");
    expect(card.resourceUri).toBe("exile-mcp://ui/batch-price-card");
    expect(card.badges.some((b) => b.label.includes("1 Highlight") && b.tone === "gold")).toBe(true);
    expect(card.badges.some((b) => b.label === "1 live_comps" && b.tone === "positive")).toBe(true);
    expect(card.badges.some((b) => b.label === "1 heuristic_fallback" && b.tone === "warning")).toBe(true);
    expect(card.batchPrice?.rows).toHaveLength(2);
    // Sorted descending by max div so Storm Coil is first
    expect(card.batchPrice?.rows[0]?.name).toBe("Storm Coil");
    expect(card.batchPrice?.rows[0]?.isHighlight).toBe(true);
    expect(card.batchPrice?.rows[0]?.compUrl).toBe("https://www.pathofexile.com/trade2/search/poe2/Standard/comp123");
    expect(card.batchPrice?.rows[1]?.isHighlight).toBe(false);
    expect(card.actions?.some((a) => a.kind === "url" && a.value.includes("comp123"))).toBe(true);
    expect(card.actions?.some((a) => a.kind === "copy" && a.value.includes("Storm Coil"))).toBe(true);
  });

  it("buildPeerDiffCard builds stat percentiles, unique gaps, anoints/runes/jewels, and passive heatmap gaps", () => {
    const card = buildPeerDiffCard({
      slug: "standard-stormweaver-spark",
      fresh: true,
      age_hours: 1.5,
      peers: 20,
      imported_character: {
        className: "Sorceress",
        ascendancy: "Stormweaver",
        level: 94,
        mainSkill: "Spark",
      },
      comparison: {
        dps_source: { mine: "pob2_xml", peers: { "poe.ninja": 20 } },
        stat_percentiles: [
          { scope: "build", stat: "dps", label: "DPS", value: 1_500_000, peer_median: 2_000_000, delta: -500_000, percentile: 35, sample_size: 20 },
          { scope: "build", stat: "es", label: "Energy Shield", value: 7_200, peer_median: 6_000, delta: 1_200, percentile: 82, sample_size: 20 },
        ],
        unique_gaps: [{ name: "Ingenuity", slot: "belt", count: 16, adoption_pct: 80 }],
        anoint_consensus: {
          mine_anoint: "Lightning Rod",
          top_anoints: [{ anoint: "Spaghettification", count: 14, adoption_pct: 70 }],
        },
        rune_consensus: {
          body: {
            mine_runes: ["Iron Rune"],
            top_runes: [{ rune: "Soul Core of Tacati", count: 15, adoption_pct: 75 }],
          },
        },
        jewel_adoption: {
          mine_jewels: ["Sapphire"],
          top_jewels: [{ name: "Against the Darkness", count: 12, adoption_pct: 60, rarity: "Unique" }],
        },
        passive_heatmap: {
          sampled_peers: 18,
          high_adoption_skipped: [{ nodeId: 101, name: "Wild Storm", kind: "notable", count: 15, adoption_pct: 83.3 }],
          low_adoption_spent: [{ nodeId: 202, name: "Off-Meta Node", kind: "notable", count: 1, adoption_pct: 5.6 }],
        },
      },
    });

    expect(card.kind).toBe("peer_diff");
    expect(card.resourceUri).toBe("exile-mcp://ui/peer-diff-card");
    expect(card.title).toContain("Stormweaver");
    expect(card.peerDiff?.statPercentiles).toHaveLength(2);
    expect(card.peerDiff?.uniqueGaps[0]?.name).toBe("Ingenuity");
    expect(card.peerDiff?.topAnoints[0]?.name).toBe("Spaghettification");
    expect(card.peerDiff?.runeConsensus[0]?.slot).toBe("body");
    expect(card.peerDiff?.topJewels[0]?.name).toBe("Against the Darkness");
    expect(card.peerDiff?.highAdoptionSkipped[0]?.name).toBe("Wild Storm");
    expect(card.peerDiff?.lowAdoptionSpent[0]?.name).toBe("Off-Meta Node");
  });

  it("buildFilterDiffCard builds verdict badge, hidden valuables, clutter warnings, and copyable .filter patch", () => {
    const card = buildFilterDiffCard({
      verdict: "hiding_valuables",
      strictness: "juiced",
      league: "Standard",
      stats: { totalBlocks: 120, showBlocks: 85, hideBlocks: 30, minimalBlocks: 5 },
      hidden_valuables: [
        { item: "Divine Orb", category: "currency", matchedRuleLine: 42, reason: "Broad Hide Currency block hides Divine Orb." },
      ],
      clutter_warnings: [
        { item: "Scroll of Wisdom", matchedRuleLine: 18, suggestion: "Hide low-tier currency in juiced maps." },
      ],
      suggested_patch: 'Show\n  BaseType == "Divine Orb"\n  SetFontSize 45\n  PlayAlertSound 6 300',
    });

    expect(card.kind).toBe("filter_diff");
    expect(card.resourceUri).toBe("exile-mcp://ui/filter-diff-card");
    expect(card.badges.some((b) => b.label === "HIDING VALUABLES" && b.tone === "critical")).toBe(true);
    expect(card.filterDiff?.hiddenValuables).toHaveLength(1);
    expect(card.filterDiff?.clutterWarnings).toHaveLength(1);
    expect(card.filterDiff?.suggestedPatch).toContain('BaseType == "Divine Orb"');
    expect(card.actions?.some((a) => a.kind === "copy" && a.value.includes("Divine Orb"))).toBe(true);
  });

  it("gracefully handles empty/partial payloads across all 8 card builders", () => {
    expect(buildCraftPlanCard({}).kind).toBe("craft_plan");
    expect(buildPriceItemCard({}).kind).toBe("price_item");
    expect(buildBatchPriceCard({}).kind).toBe("batch_price");
    expect(buildPeerDiffCard({}).kind).toBe("peer_diff");
    expect(buildFilterDiffCard({}).kind).toBe("filter_diff");
    expect(buildPobAuditCard({}).kind).toBe("pob_audit");
    expect(buildCommanderPlanCard({}).kind).toBe("commander_plan");
    expect(buildWaystoneRegexCard({}).kind).toBe("waystone_regex");
  });

  it("buildToolUiMeta dispatches to the right card builder and returns meta.ui for all 5 MCP App UI cards", () => {
    const craft = buildToolUiMeta("poe2_craft_plan", { base: "Rings", ilvl: 82 });
    expect(craft?.card.kind).toBe("craft_plan");
    expect(craft?.meta).toEqual({
      ui: { resourceUri: "exile-mcp://ui/craft-card", cardKind: "craft_plan" },
    });

    const price = buildToolUiMeta("poe2_price_item", { tierBand: "good" });
    expect(price?.card.kind).toBe("price_item");
    expect(price?.meta).toEqual({
      ui: { resourceUri: "exile-mcp://ui/price-card", cardKind: "price_item" },
    });

    const batch = buildToolUiMeta("poe2_price_batch", { league: "Standard", items: [] });
    expect(batch?.card.kind).toBe("batch_price");
    expect(batch?.meta).toEqual({
      ui: { resourceUri: "exile-mcp://ui/batch-price-card", cardKind: "batch_price" },
    });

    const peer = buildToolUiMeta("poe2_meta_snapshot", { peers: 10 });
    expect(peer?.card.kind).toBe("peer_diff");
    expect(peer?.meta).toEqual({
      ui: { resourceUri: "exile-mcp://ui/peer-diff-card", cardKind: "peer_diff" },
    });

    const filter = buildToolUiMeta("poe2_filter_audit", { verdict: "safe" });
    expect(filter?.card.kind).toBe("filter_diff");
    expect(filter?.meta).toEqual({
      ui: { resourceUri: "exile-mcp://ui/filter-diff-card", cardKind: "filter_diff" },
    });

    expect(buildToolUiMeta("poe2_pob_audit", {})?.card.kind).toBe("pob_audit");
    expect(buildToolUiMeta("poe2_commander_plan", {})?.card.kind).toBe("commander_plan");
    expect(buildToolUiMeta("poe2_regex", {})?.card.kind).toBe("waystone_regex");
    expect(buildToolUiMeta("exile-mcp_status", {})).toBeNull();
  });
});

describe("MCP Apps HTML Renderers & Security", () => {
  it("escapeHtml escapes all dangerous HTML characters", () => {
    expect(escapeHtml(`<script>alert("xss" & '1')</script>`)).toBe(
      "&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;1&#39;)&lt;/script&gt;",
    );
  });

  it("sanitizeHttpsUrl allows https:// and rejects javascript:, data:, and http:", () => {
    expect(sanitizeHttpsUrl("https://www.pathofexile.com/trade2/search/poe2/Standard")).toBe(
      "https://www.pathofexile.com/trade2/search/poe2/Standard",
    );
    expect(sanitizeHttpsUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeHttpsUrl("JAVASCRIPT:alert(1)")).toBeNull();
    expect(sanitizeHttpsUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizeHttpsUrl("http://example.com")).toBeNull();
  });

  it("renderCraftCardAppHtml escapes XSS, includes MCP Apps postMessage listener, and rejects javascript: URLs", () => {
    const maliciousCard: ExileMcpUiCard = {
      schemaVersion: "1.0",
      kind: "craft_plan",
      title: `<script>alert(1)</script> Ring`,
      subtitle: `"><img src=x onerror=alert(1)>`,
      badges: [{ label: `<b>CRAFT</b>`, tone: "positive" }],
      stats: [{ label: "Expected Cost", value: `100 ex <script>evil()</script>`, tone: "gold" }],
      steps: [
        {
          index: 1,
          title: `<script>alert('step')</script>`,
          detail: "Use Exalted Orb",
          onHit: `<svg onload=alert(1)>`,
          onMiss: `Restart`,
        },
      ],
      warnings: [`<script>alert('warn')</script>`],
      actions: [
        { label: "Bad Link", kind: "url", value: "javascript:alert(1)" },
        { label: "Safe Trade2", kind: "url", value: "https://www.pathofexile.com/trade2/search/poe2/Standard" },
      ],
      resourceUri: "exile-mcp://ui/craft-card",
    };

    const html = renderCraftCardAppHtml(maliciousCard);
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("#0d0f14");
    expect(html).toContain("#c9a255");
    expect(html).toContain("#4ade80");
    expect(html).toContain("#f87171");
    expect(html).toContain('window.addEventListener("message"');
    expect(html).toContain("ui/notifications/tool-result");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<script>evil()</script>");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<svg onload");
    expect(html).not.toContain("javascript:alert(1)");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain('href="https://www.pathofexile.com/trade2/search/poe2/Standard"');
  });

  it("renderPriceCardAppHtml escapes XSS, includes MCP Apps postMessage listener, and rejects javascript: URLs", () => {
    const card = buildPriceItemCard({
      item: { name: `<script>alert(1)</script>`, baseType: "Siphoning Wand", ilvl: 82 },
      tierBand: "gg_premium",
      estimatedMinEx: 5000,
      estimatedMaxEx: 12000,
      estimatedMinDiv: 40,
      estimatedMaxDiv: 100,
      recommendedStartPrice: `100 div <script>alert(2)</script>`,
      tradeSearchUrl: "javascript:alert(1)",
    });

    // Card builder itself already drops javascript: URLs
    expect(card.actions?.some((a) => a.kind === "url")).toBe(false);

    // Even if a malicious URL action is injected directly into the card passed to renderer, it is stripped
    card.actions = [
      ...(card.actions ?? []),
      { label: "Evil", kind: "url", value: "javascript:alert(1)" },
      { label: "Trade2", kind: "url", value: "https://www.pathofexile.com/trade2/search/poe2/Standard" },
    ];

    const html = renderPriceCardAppHtml(card);
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain('window.addEventListener("message"');
    expect(html).toContain("ui/notifications/tool-result");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<script>alert(2)</script>");
    expect(html).not.toContain("javascript:alert(1)");
    expect(html).toContain('href="https://www.pathofexile.com/trade2/search/poe2/Standard"');
    expect(html).toContain("data-copy=");
  });

  it("renderBatchPriceCardAppHtml escapes XSS, renders sortable table + badges, and rejects javascript: URLs", () => {
    const card = buildBatchPriceCard({
      league: "Standard",
      highlight_min_div: 1,
      items: [
        {
          index: 0,
          name: `<script>alert("batch")</script> Wand`,
          baseType: `"><img src=x onerror=alert(1)>`,
          rarity: "Rare",
          pricingMethod: "live_comps",
          confidence: "high",
          estimatedMinEx: 240,
          estimatedMaxEx: 480,
          estimatedMinDiv: 2,
          estimatedMaxDiv: 4,
          recommendedStartPrice: `4 div </script><script>evil()</script>`,
          compSearchUrl: "javascript:alert(1)",
          tradeSearchUrl: "https://www.pathofexile.com/trade2/search/poe2/Standard?q=safe",
        },
        {
          index: 1,
          name: "Plain Ring",
          baseType: "Ruby Ring",
          rarity: "Rare",
          pricingMethod: "heuristic_fallback",
          confidence: "low",
          estimatedMinEx: 10,
          estimatedMaxEx: 25,
          estimatedMinDiv: 0.1,
          estimatedMaxDiv: 0.2,
          recommendedStartPrice: "25 ex",
          tradeSearchUrl: "javascript:alert(2)",
        },
      ],
    });

    const html = renderBatchPriceCardAppHtml(card);
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("#0d0f14");
    expect(html).toContain('data-card-kind="batch_price"');
    expect(html).toContain('data-sort="div"');
    expect(html).toContain("live_comps");
    expect(html).toContain("heuristic_fallback");
    expect(html).toContain("HIGHLIGHT");
    expect(html).toContain('window.addEventListener("message"');
    expect(html).toContain("ui/notifications/tool-result");
    expect(html).toContain('href="https://www.pathofexile.com/trade2/search/poe2/Standard?q=safe"');
    expect(html).not.toContain('<script>alert("batch")</script>');
    expect(html).not.toContain("<script>evil()</script>");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("javascript:alert(1)");
    expect(html).not.toContain("javascript:alert(2)");
  });

  it("renderPeerDiffCardAppHtml escapes XSS and renders percentile bars, unique gaps, anoints/runes/jewels, and passive heatmap", () => {
    const card = buildPeerDiffCard({
      slug: "standard-stormweaver-spark",
      peers: 15,
      imported_character: {
        ascendancy: `<script>alert("asc")</script>`,
        level: 95,
        mainSkill: "Spark",
      },
      comparison: {
        stat_percentiles: [
          { scope: "build", stat: "dps", label: "DPS <svg onload=alert(1)>", value: 1_200_000, peer_median: 1_500_000, delta: -300_000, percentile: 42, sample_size: 15 },
        ],
        unique_gaps: [{ name: "Ingenuity <script>x()</script>", slot: "belt", count: 12, adoption_pct: 80 }],
        anoint_consensus: {
          mine_anoint: "Lightning Rod",
          top_anoints: [{ anoint: "Spaghettification", count: 11, adoption_pct: 73.3 }],
        },
        rune_consensus: {
          body: { mine_runes: [], top_runes: [{ rune: "Soul Core of Tacati", count: 10, adoption_pct: 66.7 }] },
        },
        jewel_adoption: {
          mine_jewels: [],
          top_jewels: [{ name: "Against the Darkness", count: 9, adoption_pct: 60, rarity: "Unique" }],
        },
        passive_heatmap: {
          sampled_peers: 14,
          high_adoption_skipped: [{ nodeId: 11, name: "Wild Storm", kind: "notable", count: 12, adoption_pct: 85.7 }],
          low_adoption_spent: [{ nodeId: 22, name: "Niche Node", kind: "notable", count: 1, adoption_pct: 7.1 }],
        },
      },
    });

    const html = renderPeerDiffCardAppHtml(card);
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain('data-card-kind="peer_diff"');
    expect(html).toContain("Stat Percentile Bars");
    expect(html).toContain("Unique Adoption Gaps");
    expect(html).toContain("Spaghettification");
    expect(html).toContain("Soul Core of Tacati");
    expect(html).toContain("Against the Darkness");
    expect(html).toContain("Wild Storm");
    expect(html).toContain("Niche Node");
    expect(html).toContain('window.addEventListener("message"');
    expect(html).toContain("ui/notifications/tool-result");
    expect(html).not.toContain('<script>alert("asc")</script>');
    expect(html).not.toContain("<svg onload=alert(1)>");
    expect(html).not.toContain("<script>x()</script>");
  });

  it("renderFilterDiffCardAppHtml escapes XSS and renders verdict, hidden valuables table, clutter warnings, and copyable .filter patch", () => {
    const card = buildFilterDiffCard({
      verdict: "hiding_valuables",
      strictness: "uber_juiced",
      stats: { totalBlocks: 50, showBlocks: 30, hideBlocks: 20, minimalBlocks: 0 },
      hidden_valuables: [
        { item: `Divine Orb <script>alert(1)</script>`, category: "currency", matchedRuleLine: 12, reason: `Hidden by <img src=x onerror=alert(2)>` },
      ],
      clutter_warnings: [
        { item: "Armourer's Scrap", matchedRuleLine: 4, suggestion: "Hide low currency in uber_juiced maps." },
      ],
      suggested_patch: `Show\n  BaseType == "Divine Orb"\n  # </script><script>alert(3)</script>`,
    });

    const html = renderFilterDiffCardAppHtml(card);
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain('data-card-kind="filter_diff"');
    expect(html).toContain("HIDING VALUABLES");
    expect(html).toContain("Hidden Valuables Alert Table");
    expect(html).toContain("Juiced-Map Clutter Warnings");
    expect(html).toContain("Copy .filter Patch");
    expect(html).toContain("data-copy=");
    expect(html).toContain('window.addEventListener("message"');
    expect(html).toContain("ui/notifications/tool-result");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x onerror=alert(2)>");
    expect(html).not.toContain("<script>alert(3)</script>");
  });

  it("renders valid self-contained default placeholder HTML when no card is passed for all 5 UI cards", () => {
    const craftHtml = renderCraftCardAppHtml();
    const priceHtml = renderPriceCardAppHtml();
    const batchHtml = renderBatchPriceCardAppHtml();
    const peerHtml = renderPeerDiffCardAppHtml();
    const filterHtml = renderFilterDiffCardAppHtml();

    expect(craftHtml).toContain("ExileMcp Craft Plan");
    expect(priceHtml).toContain("ExileMcp Price Check");
    expect(batchHtml).toContain("ExileMcp Batch Price Table");
    expect(peerHtml).toContain("ExileMcp Peer Diff");
    expect(filterHtml).toContain("ExileMcp Loot Filter Audit");

    for (const html of [craftHtml, priceHtml, batchHtml, peerHtml, filterHtml]) {
      expect(html).toContain("<!DOCTYPE html>");
      expect(html).not.toMatch(/<script[^>]+src=/i);
      expect(html).not.toMatch(/<link[^>]+href=/i);
    }
  });
});

describe("MCP 2026-07-28 Interactive Elicitation (elicitation.ts)", () => {
  it("parseClientElicitationCapabilities handles all capability shapes cleanly", () => {
    expect(parseClientElicitationCapabilities(undefined)).toEqual({ form: false, url: false });
    expect(parseClientElicitationCapabilities({})).toEqual({ form: false, url: false });
    expect(parseClientElicitationCapabilities({ capabilities: {} })).toEqual({ form: false, url: false });
    expect(parseClientElicitationCapabilities({ capabilities: { elicitation: {} } })).toEqual({
      form: true,
      url: false,
    });
    expect(parseClientElicitationCapabilities({ capabilities: { elicitation: { form: {} } } })).toEqual({
      form: true,
      url: false,
    });
    expect(parseClientElicitationCapabilities({ capabilities: { elicitation: { form: {}, url: {} } } })).toEqual({
      form: true,
      url: true,
    });
    expect(parseClientElicitationCapabilities({ capabilities: { elicitation: { url: {} } } })).toEqual({
      form: false,
      url: true,
    });
  });

  it("buildMissingParamElicitation works for poe2_craft_plan", () => {
    const req = buildMissingParamElicitation("poe2_craft_plan", {
      base: "Breach Ring",
      ilvl: 82,
      targets: ["T1 maximum Life"],
    });
    expect(req).not.toBeNull();
    expect(req?.method).toBe("elicitation/create");
    expect(req?.params.mode).toBe("form");
    expect(Object.keys(req?.params.requestedSchema.properties ?? {})).toEqual(
      expect.arrayContaining(["buy_exalted", "buy_div", "include_essences"]),
    );
    expect(req?.params.requestedSchema.properties).not.toHaveProperty("ssf");

    expect(buildMissingParamElicitation("poe2_craft_plan", { buy_exalted: 200 })).toBeNull();
    expect(buildMissingParamElicitation("poe2_craft_plan", { buy_div: 2 })).toBeNull();
  });

  it("buildMissingParamElicitation works for poe2_price_item", () => {
    const bothMissing = buildMissingParamElicitation("poe2_price_item", { item_text: "Rarity: Rare\nBreach Ring" });
    expect(bothMissing?.method).toBe("elicitation/create");
    expect(bothMissing?.params.mode).toBe("form");
    const props = bothMissing?.params.requestedSchema.properties as Record<string, Record<string, unknown>>;
    expect(props.league_stage?.enum).toEqual(["day1_3", "week1_2", "mid_late"]);
    expect(props.divine_in_exalted?.type).toBe("number");

    const oneMissing = buildMissingParamElicitation("poe2_price_item", {
      item_text: "Rarity: Rare\nBreach Ring",
      league_stage: "week1_2",
    });
    expect(oneMissing).not.toBeNull();
    expect(Object.keys(oneMissing?.params.requestedSchema.properties ?? {})).toEqual(["divine_in_exalted"]);

    expect(
      buildMissingParamElicitation("poe2_price_item", {
        item_text: "Rarity: Rare\nBreach Ring",
        league_stage: "week1_2",
        divine_in_exalted: 120,
      }),
    ).toBeNull();
  });

  it("buildMissingParamElicitation works for poe2_commander_plan", () => {
    const missing = buildMissingParamElicitation("poe2_commander_plan", {});
    expect(missing?.method).toBe("elicitation/create");
    expect(Object.keys(missing?.params.requestedSchema.properties ?? {})).toEqual(
      expect.arrayContaining(["waystone_tier", "input_cost_ex"]),
    );

    const onlyInputCostMissing = buildMissingParamElicitation("poe2_commander_plan", { waystone_tier: 15 });
    expect(Object.keys(onlyInputCostMissing?.params.requestedSchema.properties ?? {})).toEqual(["input_cost_ex"]);

    expect(
      buildMissingParamElicitation("poe2_commander_plan", { waystone_tier: 15, input_cost_ex: 12 }),
    ).toBeNull();
  });

  it("buildMissingParamElicitation works for poe2_pob_roadmap and returns null for other tools", () => {
    const missing = buildMissingParamElicitation("poe2_pob_roadmap", {});
    expect(missing?.method).toBe("elicitation/create");
    expect(Object.keys(missing?.params.requestedSchema.properties ?? {})).toEqual(
      expect.arrayContaining(["budget_div", "ele_cap"]),
    );

    expect(buildMissingParamElicitation("poe2_pob_roadmap", { budget_div: 10 })).toBeNull();
    expect(buildMissingParamElicitation("exile-mcp_status", {})).toBeNull();
  });

  it("buildElicitationHint combines client capabilities and form request without blocking", () => {
    const unsupported = buildElicitationHint("poe2_craft_plan", { base: "Rings" }, { form: false, url: false });
    expect(unsupported.supported).toBe(false);
    expect(unsupported.request?.method).toBe("elicitation/create");

    const supported = buildElicitationHint("poe2_craft_plan", { base: "Rings" }, { form: true, url: false });
    expect(supported.supported).toBe(true);
    expect(supported.request?.params.mode).toBe("form");

    const complete = buildElicitationHint("poe2_craft_plan", { buy_exalted: 150 }, { form: true, url: true });
    expect(complete.supported).toBe(true);
    expect(complete.request).toBeNull();
  });

  it("all generated UI card copy and elicitation prompts pass PoE2 glossary copy rules", () => {
    const samples = [
      JSON.stringify(
        buildCraftPlanCard({
          base: "Breach Ring",
          ilvl: 82,
          targets: ["T1 maximum Life"],
          expected_cost_exalted: 80,
          p50_exalted: 70,
          p80_exalted: 110,
          p95_exalted: 180,
          bailout_exalted: 110,
          buy_exalted: 150,
          trade_vs_craft: "CRAFT",
          solver: "ssp_mdp",
        }),
      ),
      JSON.stringify(
        buildPriceItemCard({
          item: { name: "Storm Coil", baseType: "Breach Ring", ilvl: 82 },
          tierBand: "great",
          estimatedMinEx: 1200,
          estimatedMaxEx: 3600,
          estimatedMinDiv: 10,
          estimatedMaxDiv: 30,
          divineInExalted: 120,
          recommendedStartPrice: "30 div",
          metaDemandMultiplier: 1.2,
        }),
      ),
      JSON.stringify(
        buildPobAuditCard({
          build: { className: "Duelist", ascendancy: "Knight", level: 90, mainSkill: "Cyclone" },
          stats: { dps: 500_000, dewatered_dps: 450_000, ehp: 35_000 },
          migration_notes: [
            {
              flag: "removed_vision_rune_1_0",
              severity: "low",
              reason: "PoE2 1.0.0 migration: Vision Runes can no longer be obtained.",
            },
          ],
        }),
      ),
      JSON.stringify(
        buildCommanderPlanCard({
          provenance: "provisional_pre_launch_heuristic",
          caveat: "Exact Commander loot multiplier and clear rates are provisional pre-launch estimates.",
          recommendation: "DISPATCH_OFFLINE",
          estimatedSuccessRate: 0.85,
          expectedNetProfitExPerMap: 12,
          expectedOfflineProfitEx: 432,
          riskTier: "low",
        }),
      ),
      JSON.stringify(
        buildBatchPriceCard({
          league: "Standard",
          highlight_min_div: 1,
          items: [
            {
              index: 0,
              name: "Storm Coil",
              baseType: "Breach Ring",
              rarity: "Rare",
              pricingMethod: "live_comps",
              confidence: "high",
              estimatedMinEx: 240,
              estimatedMaxEx: 480,
              estimatedMinDiv: 2,
              estimatedMaxDiv: 4,
              recommendedStartPrice: "4 div",
            },
          ],
        }),
      ),
      JSON.stringify(
        buildPeerDiffCard({
          peers: 12,
          comparison: {
            stat_percentiles: [
              { scope: "build", stat: "dps", label: "DPS", value: 1_000_000, peer_median: 1_200_000, delta: -200_000, percentile: 45, sample_size: 12 },
            ],
            unique_gaps: [{ name: "Ingenuity", slot: "belt", count: 9, adoption_pct: 75 }],
          },
        }),
      ),
      JSON.stringify(
        buildFilterDiffCard({
          verdict: "hiding_valuables",
          strictness: "juiced",
          stats: { totalBlocks: 20, showBlocks: 12, hideBlocks: 8, minimalBlocks: 0 },
          hidden_valuables: [{ item: "Divine Orb", category: "currency", matchedRuleLine: 10, reason: "Hidden by broad rule." }],
          suggested_patch: 'Show\n  BaseType == "Divine Orb"',
        }),
      ),
      JSON.stringify(buildMissingParamElicitation("poe2_craft_plan", {})),
      JSON.stringify(buildMissingParamElicitation("poe2_price_item", {})),
      JSON.stringify(buildMissingParamElicitation("poe2_commander_plan", {})),
      JSON.stringify(buildMissingParamElicitation("poe2_pob_roadmap", {})),
    ];

    for (const sample of samples) {
      const check = checkPoe2Copy(sample);
      expect(check.ok, `Glossary violations in: ${sample} -> ${JSON.stringify(check.issues)}`).toBe(true);
    }
  });
});

describe("Shareable Proof Receipt Cards (SVG & Markdown)", () => {
  it("renderUiCardSvg escapes XML/XSS payloads, uses dark-gold tokens, and includes footer attribution", () => {
    const malicious: ExileMcpUiCard = {
      schemaVersion: "1.0",
      kind: "craft_plan",
      title: `Craft <script>alert("xss")</script> & Ring`,
      subtitle: `'><img src=x onerror=alert(1)>`,
      badges: [{ label: `CRAFT <bad>`, tone: "positive" }],
      stats: [
        { label: `Expected & Cost`, value: `145.5 ex <svg>`, hint: `Compare "buy"`, tone: "gold" },
        { label: "Bailout", value: `210 ex`, hint: `Stop at line`, tone: "warning" },
      ],
      steps: [
        { index: 1, title: `Step <1>`, detail: `Omen & Exalt`, cost: `48 ex` },
      ],
      warnings: [`Warn <script>evil()</script> & stop`],
    };

    const svg = renderUiCardSvg(malicious);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toContain("#0d0f14");
    expect(svg).toContain("#151923");
    expect(svg).toContain("#c9a255");
    expect(svg).toContain("exile-mcp · grayslawson.github.io/exile-mcp");
    expect(svg).not.toContain("<script>");
    expect(svg).not.toContain("<img ");
    expect(svg).not.toContain("<bad>");
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).toContain("&amp;");
    expect(svg).toContain("&quot;xss&quot;");
    expect(svg).toContain("&#39;");
  });

  it("formatUiCardMarkdown produces clean Reddit/Discord markdown with attribution and passes glossary check", () => {
    const card = buildCraftPlanCard({
      base: "Breach Ring",
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      expected_cost_exalted: 145.5,
      p50_exalted: 120,
      p80_exalted: 210,
      p95_exalted: 340,
      buy_exalted: 260,
      bailout_exalted: 210,
      trade_vs_craft: "CRAFT",
      solver: "ssp_mdp",
      steps: [
        {
          step: 1,
          action: "Omen of Sinistral Exaltation + Perfect Exalted Orb",
          cost_exalted: 48,
          hit_prob: 0.28,
          notes: "Targets prefix life pool",
          recovery: {
            onHit: "Lock prefix and slam suffix",
            onMiss: "Use Omen of Whittling",
          },
        },
      ],
    });

    const md = formatUiCardMarkdown(card);
    expect(md).toContain("**Craft Plan: Breach Ring (ilvl 82)**");
    expect(md).toContain("`[CRAFT]`");
    expect(md).toContain("- **Expected Cost:** 145.5 ex");
    expect(md).toContain("1. **Omen of Sinistral Exaltation + Perfect Exalted Orb** (48 ex)");
    expect(md).toContain("hit: Lock prefix and slam suffix");
    expect(md).toContain("miss: Use Omen of Whittling");
    expect(md).toContain("exile-mcp · https://grayslawson.github.io/exile-mcp");
    expect(checkPoe2Copy(md).ok, JSON.stringify(checkPoe2Copy(md).issues)).toBe(true);
  });

  it("renders Copy Summary and Download Card buttons with canvas PNG + SVG fallback across all 5 app shells", () => {
    const shells = [
      renderCraftCardAppHtml(),
      renderPriceCardAppHtml(),
      renderBatchPriceCardAppHtml(),
      renderPeerDiffCardAppHtml(),
      renderFilterDiffCardAppHtml(),
    ];
    for (const html of shells) {
      expect(html).toContain('id="btn-copy-summary"');
      expect(html).toContain(">Copy Summary</button>");
      expect(html).toContain('id="btn-download-card"');
      expect(html).toContain(">Download Card</button>");
      expect(html).toContain("exile-mcp · grayslawson.github.io/exile-mcp");
      expect(html).toContain('createElement("canvas")');
      expect(html).toContain('".svg"');
      expect(html).toContain('".png"');
      expect(html).not.toMatch(/<script[^>]+src=/i);
      expect(html).not.toMatch(/<link[^>]+href=/i);
    }
  });
});
