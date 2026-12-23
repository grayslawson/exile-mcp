import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { createExileMcpMcpHandler, type JsonRpcResponse } from "../mcp/server.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(HERE, "../..");
const FIXTURES_DIR = join(HERE, "fixtures");
const POBS_DIR = join(FIXTURES_DIR, "pobs");
const DEMO_DIR = process.env.EXILE_MCP_DEMO_DIR?.trim() || "";

interface PobManifestEntry {
  id: string;
  filePath: string;
  title?: string;
  expectedTraits?: Record<string, unknown>;
}

interface CraftScenarioSpec {
  base?: string;
  targets: string[];
  keep?: string[];
  catalyst?: string;
  quality?: number;
  buy_div?: number;
  buy_exalted?: number;
  divine_in_exalted?: number;
  expectedOpenPrefixes?: number;
  expectedOpenSuffixes?: number;
  expectedWhittlingKeeper?: boolean;
  expectNoWhittling?: boolean;
  skipOddsCrossCheck?: boolean;
}

interface ItemFixtureEntry {
  id: string;
  name?: string;
  text: string;
  expected?: {
    itemClass?: string | null;
    rarity?: string;
    baseType?: string;
    ilvl?: number;
    quality?: number;
    catalystType?: string;
    fractured?: boolean;
    corrupted?: boolean;
    minExplicits?: number;
    explicits?: string[];
    implicits?: string[];
  };
  craftScenario?: CraftScenarioSpec;
}

interface ScenarioFixtureEntry {
  id: string;
  title?: string;
  category?: string;
  prompt: string;
  files?: string[];
  fixtures?: string[];
  expectedTools?: string[];
}

const FALLBACK_AMULET_TEXT = `Item Class: Amulets
Rarity: Rare
Doom Clasp
Gold Amulet
--------
Quality: +20% (augmented)
--------
Requires: Level 74
--------
Item Level: 81
--------
15% increased Rarity of Items found (implicit)
--------
+48 to Spirit (fractured)
+3 to Level of all Projectile Skills`;

const FALLBACK_FULL_RARE_RING_TEXT = `Item Class: Rings
Rarity: Rare
Grim Loop
Breach Ring
--------
Quality (Fire Modifiers): +20% (augmented)
--------
Requires: Level 68
--------
Item Level: 82
--------
+84 to maximum Life
+62 to maximum Mana
Adds 10 to 18 Fire Damage to Attacks
+44% to Fire Resistance
+41% to Cold Resistance
+14 to Strength`;

const FALLBACK_OPEN_PREFIX_RING_TEXT = `Item Class: Rings
Rarity: Rare
Brimstone Band
Gold Ring
--------
Requires: Level 64
--------
Item Level: 82
--------
12% increased Rarity of Items found (implicit)
--------
+62 to maximum Mana`;

let rpcId = 1;

async function callMcpTool<T = Record<string, unknown>>(
  handle: ReturnType<typeof createExileMcpMcpHandler>,
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  const res: JsonRpcResponse | null = await handle({
    jsonrpc: "2.0",
    id: rpcId++,
    method: "tools/call",
    params: { name, arguments: args },
  });
  expect(res, `${name} returned null JSON-RPC response`).not.toBeNull();
  expect(res?.error, `${name} returned JSON-RPC error: ${JSON.stringify(res?.error)}`).toBeUndefined();
  const result = res?.result as
    | {
        isError?: boolean;
        content?: Array<{ type: string; text: string }>;
        structuredContent?: T;
      }
    | undefined;
  expect(result, `${name} missing result`).toBeDefined();
  expect(result?.isError, `${name} returned isError=true: ${result?.content?.[0]?.text ?? ""}`).not.toBe(true);
  expect(result?.content?.[0]?.type).toBe("text");
  const parsedText = JSON.parse(result!.content![0]!.text) as Record<string, unknown>;
  expect(parsedText.provenance).toMatchObject({
    engine: "exile-mcp",
  });
  expect(typeof (parsedText.provenance as Record<string, unknown>).verifiedByRulesEngine).toBe("boolean");
  return (result?.structuredContent ?? parsedText) as T;
}

function collectStrings(
  value: unknown,
  path = "",
  out: Array<{ path: string; text: string }> = [],
  skipKeys: Set<string> = new Set(),
): Array<{ path: string; text: string }> {
  if (typeof value === "string") {
    out.push({ path, text: value });
  } else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      collectStrings(value[i], `${path}[${i}]`, out, skipKeys);
    }
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (skipKeys.has(k)) continue;
      collectStrings(v, path ? `${path}.${k}` : k, out, skipKeys);
    }
  }
  return out;
}

function assertGlossaryClean(value: unknown, contextLabel: string, skipKeys: Set<string> = new Set()): void {
  const strings = collectStrings(value, "", [], skipKeys);
  const violations: string[] = [];
  for (const { path, text } of strings) {
    const chk = checkPoe2Copy(text);
    if (!chk.ok) {
      violations.push(
        `${path || "<root>"}: "${text}" -> ${chk.issues.map((i) => `${i.rule} (${i.match})`).join(", ")}`,
      );
    }
  }
  expect(violations, `Glossary copy violations in ${contextLabel}:\n${violations.join("\n")}`).toEqual([]);
}

function resolveFixturePath(rawPath: string, baseDir: string): string {
  if (isAbsolute(rawPath)) return rawPath;
  const candidates = [
    join(baseDir, rawPath),
    join(POBS_DIR, rawPath),
    join(FIXTURES_DIR, rawPath),
    join(PKG_ROOT, rawPath),
  ];
  return candidates.find((p) => existsSync(p)) ?? candidates[0]!;
}

function loadPobFixtures(): PobManifestEntry[] {
  const manifestPath = join(POBS_DIR, "manifest.json");
  if (existsSync(manifestPath)) {
    const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as
      | Array<Record<string, unknown>>
      | { pobs?: Array<Record<string, unknown>>; builds?: Array<Record<string, unknown>>; entries?: Array<Record<string, unknown>> };
    const list = Array.isArray(raw) ? raw : (raw.pobs ?? raw.builds ?? raw.entries ?? []);
    const entries: PobManifestEntry[] = [];
    for (const item of list) {
      const fileRef = String(item.file ?? item.path ?? item.filename ?? item.pobPath ?? "");
      if (!fileRef) continue;
      const filePath = resolveFixturePath(fileRef, POBS_DIR);
      if (!existsSync(filePath)) continue;
      entries.push({
        id: String(item.id ?? item.name ?? item.title ?? fileRef),
        filePath,
        title: typeof item.title === "string" ? item.title : undefined,
        expectedTraits:
          item.expectedTraits && typeof item.expectedTraits === "object"
            ? (item.expectedTraits as Record<string, unknown>)
            : undefined,
      });
    }
    if (entries.length > 0) return entries;
  }

  if (existsSync(POBS_DIR)) {
    const files = readdirSync(POBS_DIR)
      .filter((f) => /\.(pob|xml|txt)$/i.test(f))
      .sort();
    if (files.length > 0) {
      return files.map((f) => ({
        id: f.replace(/\.(pob|xml|txt)$/i, ""),
        filePath: join(POBS_DIR, f),
      }));
    }
  }

  const demoPob = DEMO_DIR ? join(DEMO_DIR, "rakurimosa.pob") : "";
  if (demoPob && existsSync(demoPob)) {
    return [
      {
        id: "rakurimosa-fallback",
        filePath: demoPob,
        expectedTraits: {
          className: "Witch",
          ascendancy: "Blood Mage",
          minLevel: 90,
          minDps: 1_000_000,
          dominantProfile: "bleed_dot",
        },
      },
    ];
  }

  return [];
}

function loadItemFixtures(): ItemFixtureEntry[] {
  const itemsPath = join(FIXTURES_DIR, "items.json");
  if (existsSync(itemsPath)) {
    const raw = JSON.parse(readFileSync(itemsPath, "utf8")) as
      | Array<Record<string, unknown>>
      | { items?: Array<Record<string, unknown>> };
    const list = Array.isArray(raw) ? raw : (raw.items ?? []);
    const entries: ItemFixtureEntry[] = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i]!;
      let text = typeof item.text === "string" ? item.text : typeof item.item_text === "string" ? item.item_text : typeof item.raw === "string" ? item.raw : "";
      if (!text && typeof item.file === "string") {
        const p = resolveFixturePath(item.file, FIXTURES_DIR);
        if (existsSync(p)) text = readFileSync(p, "utf8");
      }
      if (!text.trim()) continue;
      entries.push({
        id: String(item.id ?? item.name ?? `item-${i + 1}`),
        name: typeof item.name === "string" ? item.name : undefined,
        text,
        expected:
          item.expected && typeof item.expected === "object"
            ? (item.expected as ItemFixtureEntry["expected"])
            : undefined,
        craftScenario:
          item.craftScenario && typeof item.craftScenario === "object"
            ? (item.craftScenario as CraftScenarioSpec)
            : undefined,
      });
    }
    if (entries.length > 0) return entries;
  }

  const demoAmuletPath = DEMO_DIR ? join(DEMO_DIR, "amulet_start.txt") : "";
  const amuletText = demoAmuletPath && existsSync(demoAmuletPath) ? readFileSync(demoAmuletPath, "utf8") : FALLBACK_AMULET_TEXT;

  return [
    {
      id: "demo-gold-amulet",
      name: "Doom Clasp Gold Amulet (Fractured Spirit + +3 Projectile Skills)",
      text: amuletText,
      expected: {
        itemClass: "Amulets",
        rarity: "rare",
        baseType: "Gold Amulet",
        ilvl: 81,
        quality: 20,
        fractured: true,
        minExplicits: 2,
        explicits: ["+48 to Spirit", "+3 to Level of all Projectile Skills"],
        implicits: ["15% increased Rarity of Items found"],
      },
      craftScenario: {
        base: "Gold Amulet",
        targets: ["T1 all elemental resistances", "T1 maximum Life"],
        catalyst: "xoph",
        quality: 20,
        buy_div: 5,
        divine_in_exalted: 200,
        expectedOpenPrefixes: 2,
        expectedOpenSuffixes: 2,
        expectedWhittlingKeeper: true,
        expectNoWhittling: true,
      },
    },
    {
      id: "fallback-full-rare-ring",
      name: "Grim Loop Breach Ring (6-mod, low-ilvl T1 keeper vs junk)",
      text: FALLBACK_FULL_RARE_RING_TEXT,
      expected: {
        itemClass: "Rings",
        rarity: "rare",
        baseType: "Breach Ring",
        ilvl: 82,
        quality: 20,
        catalystType: "Fire Modifiers",
        fractured: false,
        minExplicits: 6,
      },
      craftScenario: {
        base: "Breach Ring",
        targets: ["T1 maximum Energy Shield"],
        keep: ["maximum Life", "Fire Resistance", "Cold Resistance"],
        expectedOpenPrefixes: 0,
        expectedOpenSuffixes: 0,
        expectedWhittlingKeeper: false,
        expectNoWhittling: false,
        skipOddsCrossCheck: true,
      },
    },
    {
      id: "fallback-open-prefix-ring",
      name: "Brimstone Band Gold Ring (1 prefix, clean suffixes)",
      text: FALLBACK_OPEN_PREFIX_RING_TEXT,
      expected: {
        itemClass: "Rings",
        rarity: "rare",
        baseType: "Gold Ring",
        ilvl: 82,
        fractured: false,
        minExplicits: 1,
      },
      craftScenario: {
        base: "Gold Ring",
        targets: ["T1 Fire Resistance", "T1 maximum Life"],
        buy_div: 2,
        divine_in_exalted: 200,
        expectedOpenPrefixes: 2,
        expectedOpenSuffixes: 3,
      },
    },
  ];
}

function loadScenarioFixtures(): ScenarioFixtureEntry[] {
  const scenariosPath = join(FIXTURES_DIR, "scenarios.json");
  if (!existsSync(scenariosPath)) return [];
  const raw = JSON.parse(readFileSync(scenariosPath, "utf8")) as
    | Array<Record<string, unknown>>
    | { scenarios?: Array<Record<string, unknown>> };
  const list = Array.isArray(raw) ? raw : (raw.scenarios ?? []);
  return list.map((s, idx) => ({
    id: String(s.id ?? `scenario-${idx + 1}`),
    title: typeof s.title === "string" ? s.title : undefined,
    category: typeof s.category === "string" ? s.category : undefined,
    prompt: String(s.prompt ?? ""),
    files: Array.isArray(s.files) ? s.files.map(String) : undefined,
    fixtures: Array.isArray(s.fixtures) ? s.fixtures.map(String) : undefined,
    expectedTools: Array.isArray(s.expectedTools) ? s.expectedTools.map(String) : undefined,
  }));
}

interface PobAuditPayload {
  build: { className: string; ascendancy: string; level: number; mainSkill: string | null };
  stats: {
    dps: number;
    raw_pob_dps: number;
    dewatered_dps: number | null;
    pinnacle_boss_dps?: number | null;
    dps_source_stat: string;
    dps_adjustment_method: string;
    dps_adjustment_note: string;
    damage_breakdown: {
      primary_dps: number;
      hit_dps: number;
      bleed_dps: number;
      ignite_dps: number;
      poison_dps: number;
      total_dot_dps: number;
      dot_share_pct: number;
      bleed_share_pct: number;
      dominant_profile: string;
    };
    ehp: number;
    life: number;
    es: number;
    spirit: number;
    fire_res: number;
    cold_res: number;
    lightning_res: number;
    chaos_res: number;
    max_hits: {
      physical: number;
      fire: number;
      cold: number;
      lightning: number;
      chaos: number;
    };
  };
  gear_summary: {
    equipped: Array<{ slot: string; name: string; base: string }>;
    empty_main_slots: string[];
    weapon_swap_items: Array<{ slot: string; name: string }>;
    notable_interactions: string[];
  };
  jewel_summary: Array<{ node_id: number; name: string; base: string }>;
  inflation_flags: Array<{ flag: string; severity: string; reason: string; dps_discount_pct: number | null }>;
  bottlenecks: Array<{ rank: number; category: string; issue: string; fix: string; impact: string }>;
  verdict: string;
}

interface PobRoadmapPayload {
  baseline: {
    dps: number;
    ehp: number;
    fireRes: number;
    coldRes: number;
    lightningRes: number;
    chaosRes: number;
  };
  candidates?: Array<{ id: string; slot: string; costDiv: number | null; deltaDpsPct: number | null }>;
  estimationSummary?: string;
  tiers: Array<{
    id: string;
    label: string;
    maxBudgetDiv: number;
    bestBundle: {
      candidates?: Array<{ id: string; slot: string; label: string; costDiv: number }>;
      items?: Array<{ id: string; slot: string; label: string; costDiv: number }>;
      totalCostDiv: number;
    } | null;
  }>;
}

function assertExpectedTraits(audit: PobAuditPayload, traits: Record<string, unknown>, id: string): void {
  if (typeof traits.className === "string") {
    expect(audit.build.className.toLowerCase(), `${id} className`).toBe(traits.className.toLowerCase());
  }
  if (typeof traits.ascendancy === "string") {
    expect(audit.build.ascendancy.toLowerCase(), `${id} ascendancy`).toBe(traits.ascendancy.toLowerCase());
  }
  if (typeof traits.level === "number") {
    expect(audit.build.level, `${id} level`).toBe(traits.level);
  }
  if (typeof traits.minLevel === "number") {
    expect(audit.build.level, `${id} minLevel`).toBeGreaterThanOrEqual(traits.minLevel);
  }
  if (typeof traits.minDps === "number") {
    expect(audit.stats.dps, `${id} minDps`).toBeGreaterThanOrEqual(traits.minDps);
  }
  if (typeof traits.maxDps === "number") {
    expect(audit.stats.dps, `${id} maxDps`).toBeLessThanOrEqual(traits.maxDps);
  }
  if (typeof traits.dominantProfile === "string") {
    expect(audit.stats.damage_breakdown.dominant_profile, `${id} dominantProfile`).toBe(traits.dominantProfile);
  }
  if (typeof traits.mainSkill === "string") {
    expect((audit.build.mainSkill ?? "").toLowerCase(), `${id} mainSkill`).toContain(traits.mainSkill.toLowerCase());
  }
  if (typeof traits.hasJewels === "boolean") {
    expect(audit.jewel_summary.length > 0, `${id} hasJewels`).toBe(traits.hasJewels);
  }
  if (typeof traits.minJewels === "number") {
    expect(audit.jewel_summary.length, `${id} minJewels`).toBeGreaterThanOrEqual(traits.minJewels);
  }
  if (Array.isArray(traits.emptyMainSlots)) {
    for (const slot of traits.emptyMainSlots) {
      expect(audit.gear_summary.empty_main_slots, `${id} emptyMainSlots`).toContain(slot);
    }
  }
  if (traits.hasKalandrasTouch === true) {
    const joined = audit.gear_summary.notable_interactions.join(" ").toLowerCase();
    expect(joined, `${id} kalandra interaction`).toContain("kalandra");
  }
}

const META_LEAK_RE =
  /^(?:Item Class:|Rarity:|Requires(?:\s*:|\s+Level\b)|Requirements:|LevelReq:|Item Level:|Quality(?:\s*\([^)]+\))?:|Sockets:|Rune:|Note:|Armour:|Evasion Rating:|Energy Shield:|Physical Damage:|Elemental Damage:|Attacks per Second:|Critical Hit Chance:)/i;

describe("exile-mcp Real-World E2E Invariant Suite (JSON-RPC MCP layer)", () => {
  const pobs = loadPobFixtures();
  const items = loadItemFixtures();
  const scenarios = loadScenarioFixtures();

  it("initializes MCP handler and exposes all 68 tools via JSON-RPC", async () => {
    const handle = createExileMcpMcpHandler({ profile: "full" });
    const init = await handle({ jsonrpc: "2.0", id: rpcId++, method: "initialize" });
    expect(init?.error).toBeUndefined();
    const list = await handle({ jsonrpc: "2.0", id: rpcId++, method: "tools/list" });
    const tools = (list?.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.length).toBe(68);
  });

  describe("Real PoB Invariants (every fixture PoB)", () => {
    it("loads at least one real PoB fixture", () => {
      expect(pobs.length).toBeGreaterThan(0);
    });

    for (const pob of pobs) {
      it(`audits, roadmaps, checks supports/gaps/spirit, and validates glossary copy for ${pob.id}`, { timeout: 300_000 }, async () => {
        const handle = createExileMcpMcpHandler({ profile: "full" });
        const codeOrXml = readFileSync(pob.filePath, "utf8");

        const audit = await callMcpTool<PobAuditPayload>(handle, "poe2_pob_audit", {
          code_or_xml: codeOrXml,
        });

        expect(typeof audit.build.className).toBe("string");
        expect(audit.build.className.length).toBeGreaterThan(0);
        expect(typeof audit.build.ascendancy).toBe("string");
        expect(Number.isFinite(audit.build.level)).toBe(true);
        expect(audit.build.level).toBeGreaterThanOrEqual(1);
        expect(audit.build.level).toBeLessThanOrEqual(100);

        expect(Number.isFinite(audit.stats.dps)).toBe(true);
        expect(Number.isFinite(audit.stats.ehp)).toBe(true);
        expect(audit.stats.dps).toBeGreaterThan(0);

        if (audit.stats.dps_adjustment_method === "pob_engine_required") {
          expect(audit.stats.dewatered_dps).toBeNull();
          expect(audit.stats.pinnacle_boss_dps ?? null).toBeNull();
        } else {
          expect(Number.isFinite(audit.stats.dewatered_dps)).toBe(true);
          expect(audit.stats.dewatered_dps!).toBeGreaterThan(0);
        }

        for (const key of ["physical", "fire", "cold", "lightning", "chaos"] as const) {
          expect(Number.isFinite(audit.stats.max_hits[key])).toBe(true);
          expect(audit.stats.max_hits[key]).toBeGreaterThanOrEqual(0);
        }

        expect(audit.stats.damage_breakdown).toBeDefined();
        expect(Number.isFinite(audit.stats.damage_breakdown.primary_dps)).toBe(true);
        expect(Number.isFinite(audit.stats.damage_breakdown.hit_dps)).toBe(true);
        expect(Number.isFinite(audit.stats.damage_breakdown.bleed_dps)).toBe(true);
        expect(Array.isArray(audit.gear_summary.equipped)).toBe(true);
        expect(Array.isArray(audit.gear_summary.empty_main_slots)).toBe(true);
        expect(Array.isArray(audit.gear_summary.weapon_swap_items)).toBe(true);
        expect(Array.isArray(audit.jewel_summary)).toBe(true);

        // Must never claim fake simulated Pinnacle DPS or fabricated % discounts
        const validMethods = new Set([
          "pob_engine_pinnacle_boss",
          "pob_engine_required",
          "none",
        ]);
        expect(validMethods.has(audit.stats.dps_adjustment_method)).toBe(true);
        expect(audit.stats.dps_adjustment_method).not.toContain("heuristic");
        expect(audit.stats.dps_adjustment_note.toLowerCase()).not.toMatch(/(?<!not\s)simulated against/);

        if (pob.expectedTraits) {
          assertExpectedTraits(audit, pob.expectedTraits, pob.id);
        }

        // Roadmap must match audit baseline DPS (never FullDPS=0 masking real DPS)
        const roadmap = await callMcpTool<PobRoadmapPayload>(handle, "poe2_pob_roadmap", {
          code_or_xml: codeOrXml,
        });
        expect(Number.isFinite(roadmap.baseline.dps)).toBe(true);
        const dpsTol = Math.max(1, audit.stats.dps * 0.01);
        expect(Math.abs(roadmap.baseline.dps - audit.stats.dps)).toBeLessThanOrEqual(dpsTol);
        expect(Array.isArray(roadmap.tiers)).toBe(true);
        expect(roadmap.tiers.length).toBeGreaterThan(0);

        const nonNullTiers = roadmap.tiers.filter((t) => t.bestBundle !== null);
        // Without a live PoB2 engine or caller-supplied candidates, synthesized non-craft slots have
        // null costDiv / DPS deltas instead of invented numbers, so budgets may legitimately yield 0 bundles.
        if (roadmap.estimationSummary === "pob_engine_required") {
          expect(Array.isArray(roadmap.candidates)).toBe(true);
        } else {
          expect(nonNullTiers.length).toBeGreaterThan(0);
        }
        for (const tier of nonNullTiers) {
          const bundle = tier.bestBundle!;
          const bundleItems = bundle.candidates ?? bundle.items ?? [];
          expect(Array.isArray(bundleItems)).toBe(true);
          expect(bundleItems.length).toBeGreaterThan(0);
          expect(Number.isFinite(bundle.totalCostDiv)).toBe(true);
          expect(bundle.totalCostDiv).toBeGreaterThan(0);
          expect(bundle.totalCostDiv).toBeLessThanOrEqual(tier.maxBudgetDiv + 1e-6);
        }

        // Supports, resistance/attribute gap solver, Spirit knapsack
        const supports = await callMcpTool<{
          main_skill: string;
          recommendations: Array<{ name: string; legal: boolean }>;
        }>(handle, "poe2_pob_supports", { code_or_xml: codeOrXml });
        expect(typeof supports.main_skill).toBe("string");
        expect(Array.isArray(supports.recommendations)).toBe(true);

        const gaps = await callMcpTool<{
          recommended_sockets: Array<{ rune: string; count: number }>;
          remaining_deficits: Record<string, number>;
        }>(handle, "poe2_pob_fix_gaps", {
          fire_res: audit.stats.fire_res,
          cold_res: audit.stats.cold_res,
          lightning_res: audit.stats.lightning_res,
          chaos_res: audit.stats.chaos_res,
        });
        expect(Array.isArray(gaps.recommended_sockets)).toBe(true);
        expect(gaps.remaining_deficits).toBeDefined();

        const maxSpirit = Number.isFinite(audit.stats.spirit) && audit.stats.spirit >= 30 ? Math.round(audit.stats.spirit) : 100;
        const spirit = await callMcpTool<{
          max_spirit: number;
          used_spirit: number;
          selected: Array<{ name: string; cost: number }>;
        }>(handle, "poe2_pob_spirit", { max_spirit: maxSpirit });
        expect(Array.isArray(spirit.selected)).toBe(true);
        expect(spirit.used_spirit).toBeLessThanOrEqual(spirit.max_spirit);

        // Glossary compliance across every string in audit & roadmap JSON
        assertGlossaryClean(audit, `audit:${pob.id}`);
        assertGlossaryClean(roadmap, `roadmap:${pob.id}`);
      });
    }
  });

  describe("Real Item & Crafting Invariants (every fixture item)", () => {
    it("loads at least one real item fixture", () => {
      expect(items.length).toBeGreaterThan(0);
    });

    for (const item of items) {
      it(`parses ${item.id} cleanly without metadata leaks and validates crafting invariants`, async () => {
        const handle = createExileMcpMcpHandler({ profile: "full" });
        const parsed = await callMcpTool<{
          itemClass: string | null;
          rarity: string;
          baseType: string;
          ilvl: number;
          quality: number;
          catalystType?: string;
          fractured: boolean;
          corrupted: boolean;
          implicits: string[];
          explicits: string[];
          desecrated: string[];
        }>(handle, "poe2_parse_item", { text: item.text });

        // Never leak metadata/requirements into explicits or desecrated
        for (const line of [...parsed.explicits, ...parsed.desecrated]) {
          expect(META_LEAK_RE.test(line), `${item.id} leaked metadata line into explicits: "${line}"`).toBe(false);
        }

        if (item.expected) {
          if (item.expected.itemClass !== undefined) expect(parsed.itemClass).toBe(item.expected.itemClass);
          if (item.expected.rarity !== undefined) expect(parsed.rarity).toBe(item.expected.rarity);
          if (item.expected.baseType !== undefined) expect(parsed.baseType).toBe(item.expected.baseType);
          if (item.expected.ilvl !== undefined) expect(parsed.ilvl).toBe(item.expected.ilvl);
          if (item.expected.quality !== undefined) expect(parsed.quality).toBe(item.expected.quality);
          if (item.expected.catalystType !== undefined) expect(parsed.catalystType).toBe(item.expected.catalystType);
          if (item.expected.fractured !== undefined) expect(parsed.fractured).toBe(item.expected.fractured);
          if (item.expected.corrupted !== undefined) expect(parsed.corrupted).toBe(item.expected.corrupted);
          if (item.expected.minExplicits !== undefined) {
            expect(parsed.explicits.length).toBeGreaterThanOrEqual(item.expected.minExplicits);
          }
          if (item.expected.explicits) {
            for (const exp of item.expected.explicits) expect(parsed.explicits).toContain(exp);
          }
          if (item.expected.implicits) {
            for (const imp of item.expected.implicits) expect(parsed.implicits).toContain(imp);
          }
        }

        if (item.craftScenario) {
          const sc = item.craftScenario;
          const next = await callMcpTool<{
            open_prefixes: number;
            open_suffixes: number;
            matched_targets: string[];
            missing_targets: string[];
            recommended_action: string;
            collateral_risk: string;
            next_step_hit_prob: number;
            expected_remaining_exalted: number;
            whittling_target?: { line: string; ilvl: number; side: string; is_keeper: boolean } | null;
            strategic_notes?: string[];
            alternatives: Array<{ action: string; hit_prob: number; cost_exalted: number; risk: string }>;
          }>(handle, "poe2_craft_next", {
            item_text: item.text,
            ...(sc.base ? { base: sc.base } : {}),
            targets: sc.targets,
            ...(sc.keep ? { keep: sc.keep } : {}),
            ...(sc.catalyst ? { catalyst: sc.catalyst } : {}),
            ...(sc.quality !== undefined ? { quality: sc.quality } : {}),
            ...(sc.buy_div !== undefined ? { buy_div: sc.buy_div } : {}),
            ...(sc.buy_exalted !== undefined ? { buy_exalted: sc.buy_exalted } : {}),
            ...(sc.divine_in_exalted !== undefined ? { divine_in_exalted: sc.divine_in_exalted } : {}),
          });

          if (sc.expectedOpenPrefixes !== undefined) expect(next.open_prefixes).toBe(sc.expectedOpenPrefixes);
          if (sc.expectedOpenSuffixes !== undefined) expect(next.open_suffixes).toBe(sc.expectedOpenSuffixes);
          if (sc.expectedWhittlingKeeper !== undefined && next.whittling_target) {
            expect(next.whittling_target.is_keeper).toBe(sc.expectedWhittlingKeeper);
          }

          // Protected keepers (targets + explicit keep) must never have whittling_target.is_keeper === false
          if (next.whittling_target && sc.keep?.length) {
            const wLower = next.whittling_target.line.toLowerCase();
            const matchesExplicitKeep = sc.keep.some((k) => {
              const tokens = k
                .toLowerCase()
                .replace(/^t\d+\s+/i, "")
                .split(/\s+/)
                .filter((w) => w.length >= 3);
              return tokens.length > 0 && tokens.every((t) => wLower.includes(t));
            });
            if (matchesExplicitKeep) {
              expect(next.whittling_target.is_keeper).toBe(true);
            }
          }

          // Never recommend Whittling when whittling_target.is_keeper === true
          if (next.whittling_target?.is_keeper === true || sc.expectNoWhittling) {
            expect(next.recommended_action.toLowerCase()).not.toContain("omen of whittling");
            expect(next.alternatives.some((a) => a.action.toLowerCase().startsWith("omen of whittling"))).toBe(false);
          }

          // Glossary check on generated craft_next prose (skip raw tooltip fields)
          assertGlossaryClean(next, `craft_next:${item.id}`, new Set(["item", "raw"]));

          // Cross-tool odds consistency & Perfect Exalted Orb minModLevel === 50
          const baseName = sc.base ?? parsed.baseType ?? parsed.itemClass ?? "Rings";
          const targetForOdds = next.missing_targets[0] ?? sc.targets[0]!;
          if (!sc.skipOddsCrossCheck) {
            const perfectOdds = await callMcpTool<{
              minModLevel: number;
              hitProbability: number;
              matchedTiers: Array<{ side: string }>;
            }>(handle, "poe2_craft_odds", {
              base: baseName,
              ilvl: parsed.ilvl,
              target: targetForOdds,
              lever: "Perfect Exalted Orb",
            });
            expect(perfectOdds.minModLevel).toBe(50);
            expect(perfectOdds.hitProbability).toBeGreaterThan(0);

            // Compare matching exalt/omen option between poe2_craft_odds and poe2_craft_next
            const targetSide = perfectOdds.matchedTiers[0]?.side;
            const sideOmen =
              targetSide === "prefix" ? "Omen of Sinistral Exaltation" : targetSide === "suffix" ? "Omen of Dextral Exaltation" : undefined;

            const oddsWithOmen = await callMcpTool<{
              minModLevel: number;
              hitProbability: number;
            }>(handle, "poe2_craft_odds", {
              base: baseName,
              ilvl: parsed.ilvl,
              target: targetForOdds,
              lever: "Perfect Exalted Orb",
              ...(sideOmen ? { omen: sideOmen } : {}),
            });
            expect(oddsWithOmen.minModLevel).toBe(50);

            // Look for matching alternative in craft_next (or catalysing variant if catalyst was used)
            const matchingAlt = next.alternatives.find(
              (a) =>
                a.action.includes("Perfect Exalted Orb") &&
                (!sideOmen || a.action.includes(sideOmen)) &&
                !a.action.includes("Catalysing"),
            );
            if (matchingAlt) {
              // On clean target side, probabilities match identically; with existing mods on that side, excluding existing groups only increases hit_prob slightly.
              expect(matchingAlt.hit_prob).toBeGreaterThanOrEqual(oddsWithOmen.hitProbability - 1e-9);
              expect(matchingAlt.hit_prob).toBeLessThanOrEqual(Math.min(1, oddsWithOmen.hitProbability * 1.25 + 1e-6));
            }
          }

          // Craft plan buy_div vs buy_exalted conversion, realistic strategy, and finite positive quantiles
          if (sc.buy_div !== undefined) {
            const rate = sc.divine_in_exalted ?? 200;
            const expectedEx = Math.round(sc.buy_div * rate);
            const planArgsBase = {
              base: baseName,
              ilvl: parsed.ilvl,
              targets: sc.targets,
              sims: 250,
            };
            const planDiv = await callMcpTool<{
              expected_cost_exalted: number;
              p10_exalted: number;
              p50_exalted: number;
              p80_exalted: number;
              p95_exalted: number;
              buy_exalted: number | null;
              trade_vs_craft: string;
              recommended_strategy: string;
              steps: Array<{ action: string }>;
              mechanics_used?: string[];
            }>(handle, "poe2_craft_plan", {
              ...planArgsBase,
              buy_div: sc.buy_div,
              divine_in_exalted: rate,
            });
            const planEx = await callMcpTool<typeof planDiv>(handle, "poe2_craft_plan", {
              ...planArgsBase,
              buy_exalted: expectedEx,
            });

            expect(planDiv.buy_exalted).toBe(expectedEx);
            expect(planEx.buy_exalted).toBe(expectedEx);
            expect(planDiv.expected_cost_exalted).toBe(planEx.expected_cost_exalted);
            expect(planDiv.trade_vs_craft).toBe(planEx.trade_vs_craft);

            expect(planDiv.expected_cost_exalted).toBeGreaterThan(0);
            expect(Number.isFinite(planDiv.p10_exalted)).toBe(true);
            expect(planDiv.p10_exalted).toBeGreaterThan(0);
            expect(planDiv.p10_exalted).toBeLessThanOrEqual(planDiv.p50_exalted);
            expect(planDiv.p50_exalted).toBeLessThanOrEqual(planDiv.p80_exalted);
            expect(planDiv.p80_exalted).toBeLessThanOrEqual(planDiv.p95_exalted);

            // Multi-target crafts must use realistic omens / tiered orbs (never blind 1-ex spam only)
            if (sc.targets.length >= 2) {
              const allStrategyText = [planDiv.recommended_strategy, ...planDiv.steps.map((s) => s.action), ...(planDiv.mechanics_used ?? [])]
                .join(" ")
                .toLowerCase();
              expect(allStrategyText).toMatch(/omen|perfect|greater|essence|catalys|desecrat|whittl/);
            }

            assertGlossaryClean(planDiv, `craft_plan:${item.id}`);
          }
        }
      });
    }

    it("enforces exact cross-tool odds agreement on a clean-side item and catalyst monotonicity on jewelry", async () => {
      const handle = createExileMcpMcpHandler({ profile: "full" });

      // Exact cross-tool agreement when target side (suffix) has 0 existing mods
      const cleanSideNext = await callMcpTool<{
        alternatives: Array<{ action: string; hit_prob: number }>;
      }>(handle, "poe2_craft_next", {
        item_text: FALLBACK_OPEN_PREFIX_RING_TEXT,
        base: "Gold Ring",
        targets: ["T1 Fire Resistance", "T1 maximum Life"],
      });
      const cleanOdds = await callMcpTool<{ minModLevel: number; hitProbability: number }>(handle, "poe2_craft_odds", {
        base: "Gold Ring",
        ilvl: 82,
        target: "T1 Fire Resistance",
        lever: "Perfect Exalted Orb",
        omen: "Omen of Dextral Exaltation",
      });
      expect(cleanOdds.minModLevel).toBe(50);
      const dexPerfAlt = cleanSideNext.alternatives.find(
        (a) => a.action.includes("Omen of Dextral Exaltation") && a.action.includes("Perfect Exalted Orb") && !a.action.includes("Catalysing"),
      );
      expect(dexPerfAlt).toBeDefined();
      expect(Math.abs(dexPerfAlt!.hit_prob - cleanOdds.hitProbability)).toBeLessThan(1e-9);

      // Catalyst monotonicity on Amulets for "T1 all elemental resistances"
      const baseline = await callMcpTool<{ hitProbability: number; minModLevel: number }>(handle, "poe2_craft_odds", {
        base: "Gold Amulet",
        ilvl: 81,
        target: "T1 all elemental resistances",
        lever: "Perfect Exalted Orb",
        omen: "Omen of Dextral Exaltation",
      });
      const xophBoosted = await callMcpTool<{ hitProbability: number; minModLevel: number; catalystMultiplier?: number }>(
        handle,
        "poe2_craft_odds",
        {
          base: "Gold Amulet",
          ilvl: 81,
          target: "T1 all elemental resistances",
          lever: "Perfect Exalted Orb",
          omen: "Omen of Dextral Exaltation + Omen of Catalysing Exaltation",
          catalyst: "xoph",
          quality: 20,
        },
      );
      const fleshMismatched = await callMcpTool<{ hitProbability: number; warnings?: string[] }>(handle, "poe2_craft_odds", {
        base: "Gold Amulet",
        ilvl: 81,
        target: "T1 all elemental resistances",
        lever: "Perfect Exalted Orb",
        omen: "Omen of Dextral Exaltation + Omen of Catalysing Exaltation",
        catalyst: "flesh",
        quality: 20,
      });
      const missingCatalyst = await callMcpTool<{ hitProbability: number; warnings?: string[] }>(handle, "poe2_craft_odds", {
        base: "Gold Amulet",
        ilvl: 81,
        target: "T1 all elemental resistances",
        lever: "Perfect Exalted Orb",
        omen: "Omen of Dextral Exaltation + Omen of Catalysing Exaltation",
      });

      expect(baseline.minModLevel).toBe(50);
      expect(xophBoosted.minModLevel).toBe(50);
      expect(xophBoosted.hitProbability).toBeGreaterThan(baseline.hitProbability);
      expect(fleshMismatched.hitProbability).toBeLessThan(xophBoosted.hitProbability);
      expect(fleshMismatched.hitProbability).toBeLessThanOrEqual(baseline.hitProbability);
      expect(Array.isArray(missingCatalyst.warnings)).toBe(true);
      expect(missingCatalyst.warnings!.length).toBeGreaterThan(0);
    });
  });

  describe("Trade2 URL Invariants", () => {
    const tradeCases = [
      {
        label: "ring",
        args: {
          category: "accessory.ring",
          min_ilvl: 82,
          stats: [
            { text: "+# to maximum Life", min: 70 },
            { text: "+#% to Fire Resistance", min: 35 },
          ],
        },
      },
      {
        label: "amulet",
        args: {
          category: "accessory.amulet",
          stats: [
            { text: "+# to Spirit", min: 40 },
            { text: "+# to Level of all Projectile Skills", min: 3 },
          ],
        },
      },
      {
        label: "weapon",
        args: {
          category: "weapon.bow",
          stats: [
            { text: "#% increased Physical Damage", min: 120 },
            { text: "#% increased Attack Speed", min: 15 },
          ],
        },
      },
      {
        label: "shield",
        args: {
          category: "armour.shield",
          stats: [
            { text: "#% increased Block chance", min: 20 },
            { text: "+# to maximum Life", min: 80 },
          ],
        },
      },
      {
        label: "jewel",
        args: {
          category: "jewel",
          stats: [
            { text: "#% to Critical Damage Bonus", min: 15 },
            { text: "#% increased Critical Damage Bonus", min: 15 },
          ],
        },
      },
    ];

    for (const tc of tradeCases) {
      it(`resolves verified stat IDs for ${tc.label} without dropping filters`, async () => {
        const handle = createExileMcpMcpHandler({ profile: "full" });
        const res = await callMcpTool<{
          url: string;
          query: { query: { stats: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }> } };
          unresolved_stats?: string[];
          warnings?: string[];
        }>(handle, "poe2_trade_url", tc.args);

        expect(res.url).toContain("https://www.pathofexile.com/trade2/search/poe2/");
        const filters = res.query.query.stats[0]?.filters ?? [];
        expect(filters.length).toBe(tc.args.stats.length);
        for (const f of filters) {
          expect(f.id).toMatch(/^(?:explicit|implicit|pseudo|enchant|fractured|desecrated|crafted|sanctified)\./);
        }
        expect(res.unresolved_stats ?? []).toEqual([]);
        assertGlossaryClean(res, `trade_url:${tc.label}`, new Set(["url", "query"]));
      });
    }

    it("surfaces unknown stat texts in unresolved_stats and warnings (never silently drops)", async () => {
      const handle = createExileMcpMcpHandler({ profile: "full" });
      const badStat = "+999 to Fake Cosmic Quantum Damage";
      const res = await callMcpTool<{
        query: { query: { stats: Array<{ filters: unknown[] }> } };
        unresolved_stats?: string[];
        warnings?: string[];
      }>(handle, "poe2_trade_url", {
        category: "accessory.ring",
        stats: [{ text: badStat, min: 10 }],
      });

      expect(res.query.query.stats[0]?.filters ?? []).toEqual([]);
      expect(res.unresolved_stats).toContain(badStat);
      expect(Array.isArray(res.warnings)).toBe(true);
      expect(res.warnings!.length).toBeGreaterThan(0);
    });
  });

  describe("Knowledge Invariants", () => {
    it("resolves single-topic and compound ';'-separated queries, and flags out-of-domain queries with coverage_gap", async () => {
      const handle = createExileMcpMcpHandler({ profile: "full" });

      const single = await callMcpTool<{
        matched: { id: string; topic: string } | null;
        matches: Array<{ id: string; topic: string }>;
        coverage_gap?: string;
      }>(handle, "poe2_explain_mechanic", { topic: "Omen of Whittling" });
      expect(single.matched).not.toBeNull();
      expect(single.matches.length).toBeGreaterThan(0);
      expect(single.matches.map((m) => m.topic.toLowerCase()).join(" ")).toContain("whittling");
      assertGlossaryClean(single, "explain_mechanic:single");

      const compound = await callMcpTool<{
        matched: { id: string; topic: string } | null;
        matches: Array<{ id: string; topic: string }>;
        coverage_gap?: string;
      }>(handle, "poe2_explain_mechanic", {
        topic: "Omen of Whittling; Fracturing Orb; Chaos Inoculation",
      });
      expect(compound.matched).not.toBeNull();
      expect(compound.matches.length).toBeGreaterThanOrEqual(2);
      const joinedTopics = compound.matches.map((m) => m.topic.toLowerCase()).join(" | ");
      expect(joinedTopics).toContain("whittling");
      expect(joinedTopics).toContain("chaos inoculation");
      assertGlossaryClean(compound, "explain_mechanic:compound");

      const gibberish = await callMcpTool<{
        matched: unknown;
        matches: unknown[];
        coverage_gap?: string;
      }>(handle, "poe2_explain_mechanic", {
        topic: "xyzzy quantum hyperdrive flux capacitor 9999",
      });
      expect(gibberish.matched).toBeNull();
      expect(gibberish.matches).toEqual([]);
      expect(typeof gibberish.coverage_gap).toBe("string");
      expect(gibberish.coverage_gap!.length).toBeGreaterThan(0);

      const searchBad = await callMcpTool<{
        results: unknown[];
        coverage_gap?: string;
      }>(handle, "poe2_search_knowledge", {
        query: "world of warcraft mythic keystone rating",
      });
      expect(searchBad.results).toEqual([]);
      expect(typeof searchBad.coverage_gap).toBe("string");
      expect(searchBad.coverage_gap!.length).toBeGreaterThan(0);
    });
  });

  if (scenarios.length > 0) {
    describe("Agent Scenario Fixture Integrity", () => {
      for (const sc of scenarios) {
        it(`validates scenario ${sc.id} prompt and fixture references`, () => {
          expect(sc.prompt.trim().length).toBeGreaterThan(10);
          for (const rel of [...(sc.files ?? []), ...(sc.fixtures ?? [])]) {
            const resolved = resolveFixturePath(rel, FIXTURES_DIR);
            expect(existsSync(resolved), `Missing scenario fixture file: ${rel} (${resolved})`).toBe(true);
          }
        });
      }
    });
  }
});
