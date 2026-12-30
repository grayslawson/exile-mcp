import { loadEntitiesPack10, type EntitiesPack10 } from "../data/entities.js";
import { ESSENCE_CATALOG_1_0 } from "../data/essences-1.0.js";
import { POE2_MECHANICS_1_0 } from "../data/mechanics-1.0.js";
import type { MechanicEntry } from "../types.js";
import { POE2_GUARDRAIL_MECHANICS_1_0 } from "./guardrails.js";
import { getLegacyTierZeroSupport, getLiveSupportTier } from "./supportTiers.js";

/** Entity categories produced from the generated data pack (hand-written entries use other categories). */
export const GENERATED_CATEGORIES = ["unique", "base", "gem", "essence", "key-item", "boss-area", "monster"] as const;

const normName = (s: string): string =>
  s.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const slug = (s: string): string => normName(s).replace(/ /g, "-");
const fmt = (n: number): string => n.toLocaleString("en-US");

const pct = (r: number[]): string =>
  `fire ${r[0]}%, cold ${r[1]}%, lightning ${r[2]}%, chaos ${r[3]}%`;

const POB_UNIQUE_META_LINE_RE =
  /^(?:Allow Duplicate Variants|Base Type Id|Variant|Version|Has Alt Variant(?: Two| Three)?|Selected (?:Alt )?Variant(?: Two| Three| Group)?|Selected Version|League|Source|Crafted|Requires Level|LevelReq|Implicits):/i;
const POB_INLINE_TAG_PREFIX_RE = /^(?:\{(?:variant|tags|range):[^}]*\}\s*)+/i;
const POB_IMPLICITS_COUNT_RE = /^Implicits:\s*(\d+)\s*$/i;

function buildUniqueRules(u: EntitiesPack10["uniques"][number]): string[] {
  const rules: string[] = [];
  let implicitCount = u.i;
  let seenNonMeta = 0;
  for (const line of u.m) {
    const cleaned = line.replace(POB_INLINE_TAG_PREFIX_RE, "").trim();
    if (!cleaned) continue;
    const implMatch = POB_IMPLICITS_COUNT_RE.exec(cleaned);
    if (implMatch) {
      if (u.i === 0) {
        implicitCount = Number.parseInt(implMatch[1]!, 10);
        seenNonMeta = 0;
      }
      continue;
    }
    if (POB_UNIQUE_META_LINE_RE.test(cleaned)) continue;
    const isImplicit = seenNonMeta < implicitCount;
    seenNonMeta++;
    rules.push(isImplicit ? `Implicit: ${cleaned}` : cleaned);
  }
  return rules;
}

/**
 * Builds search entries from the generated pack. Hand-written entries take precedence only when a
 * hand-written entry has an exact normalized `topic` match, an exact `id` match, or explicitly lists
 * the generated id in `replacesIds` — never merely because a hand-written entry mentions the name in
 * `keywords` or `aliases`. Output order and ids are deterministic.
 */
type HandEntry = MechanicEntry & { replacesIds?: readonly string[] };

export function buildGeneratedEntries(
  pack: EntitiesPack10,
  hand: readonly HandEntry[] = POE2_MECHANICS_1_0,
): MechanicEntry[] {
  const handTopics = new Map<string, string>();
  const handIds = new Set<string>();
  const handReplacesIds = new Set<string>();
  for (const e of hand) {
    handIds.add(e.id);
    for (const rid of e.replacesIds ?? []) handReplacesIds.add(rid);
    const k = normName(e.topic);
    if (k && !handTopics.has(k)) handTopics.set(k, e.id);
  }
  const handFor = (name: string): string | undefined => handTopics.get(normName(name));
  const isSuppressed = (prefix: string, slugSource: string, name: string): boolean => {
    const candidateId = `${prefix}-${slug(slugSource)}`;
    return handIds.has(candidateId) || handReplacesIds.has(candidateId) || handTopics.has(normName(name));
  };

  const repoeSrc = `${pack.source.repoe.url}/tree/${pack.source.repoe.commit}/data`;
  const pobSrc = `${pack.source.pob.name} ${pack.source.pob.version}`;
  const used = new Set<string>(hand.map((e) => e.id));
  const uid = (prefix: string, name: string): string => {
    let id = `${prefix}-${slug(name)}`;
    for (let i = 2; used.has(id); i++) id = `${prefix}-${slug(name)}-${i}`;
    used.add(id);
    return id;
  };
  const prov = (extra: string[] = []): string[] => [repoeSrc, ...extra];

  const entries: MechanicEntry[] = [];

  // bases first so uniques can link to them
  const baseIdByName = new Map<string, string>();
  const baseEntries: MechanicEntry[] = [];
  for (const b of pack.bases) {
    const slugSource = baseIdByName.has(b.n) ? `${b.n} ${b.c}` : b.n;
    if (isSuppressed("base", slugSource, b.n)) continue;
    const id = uid("base", slugSource);
    if (!baseIdByName.has(b.n)) baseIdByName.set(b.n, id);
    const rules: string[] = [`Item class: ${b.c}; drop level ${b.l}.`];
    if (b.r) rules.push(`Requires ${b.r.map((v, i) => (v ? `${v} ${["Str", "Dex", "Int"][i]}` : "")).filter(Boolean).join(", ")}.`);
    if (b.d) rules.push(`Base defences: ${b.d[0]} armour, ${b.d[1]} evasion, ${b.d[2]} energy shield.`);
    if (b.w) rules.push(`Base weapon: ${b.w[0]}-${b.w[1]} physical, ${(1000 / b.w[2]!).toFixed(2)} attacks/s, ${(b.w[3]! / 100).toFixed(2)}% crit.`);
    for (const m of b.m ?? []) rules.push(`Implicit: ${m}`);
    baseEntries.push({
      id,
      topic: b.n,
      category: "base",
      patch: "1.0.0",
      summary: `${b.n} is a ${b.c} base type (drop level ${b.l}).`,
      rules,
      poe1Traps: [],
      keywords: [b.n.toLowerCase(), b.c.toLowerCase(), "base type"],
      sources: prov(),
    });
  }

  const uniquesByBase = new Map<string, string[]>();
  const uniqueEntries: MechanicEntry[] = [];
  for (const u of pack.uniques) {
    if (isSuppressed("unique", u.n, u.n)) continue;
    const id = uid("unique", u.n);
    const rules = buildUniqueRules(u);
    const baseId = u.b ? baseIdByName.get(u.b) : undefined;
    if (u.b && baseId) {
      let list = uniquesByBase.get(baseId);
      if (!list) {
        list = [];
        uniquesByBase.set(baseId, list);
      }
      list.push(id);
    }
    if (rules.length === 0) rules.push("Mods are not available in the bundled data.");
    uniqueEntries.push({
      id,
      topic: u.n,
      category: "unique",
      patch: "1.0.0",
      summary: `${u.n} is a unique ${u.b ?? u.c ?? "item"}${u.l ? ` (requires level ${u.l})` : ""}${u.lg ? `, from ${u.lg}` : ""}.`,
      rules,
      poe1Traps: [],
      keywords: [u.n.toLowerCase(), ...(u.b ? [u.b.toLowerCase()] : []), ...(u.c ? [u.c.toLowerCase()] : []), "unique"],
      ...(baseId ? { related: [{ id: baseId, via: `Base type: ${u.b}.` }] } : {}),
      sources: prov([pobSrc]),
    });
  }
  for (const e of baseEntries) {
    const uniq = uniquesByBase.get(e.id);
    if (uniq) e.related = uniq.slice(0, 6).map((id) => ({ id, via: "Unique item on this base type." }));
  }

  const gemEntries: MechanicEntry[] = [];
  const seenGemTopics = new Set<string>();
  for (const g of pack.gems) {
    const slugSource = seenGemTopics.has(g.n) ? `${g.n} ${g.t}` : g.n;
    if (isSuppressed("gem", slugSource, g.n)) continue;
    const id = uid("gem", slugSource);
    seenGemTopics.add(g.n);
    const attr = ["Strength", "Dexterity", "Intelligence"].map((a, i) => (g.r[i] ? `${a} ${g.r[i]}` : "")).filter(Boolean);
    const kind = g.t === "support" ? "support gem" : g.t === "spirit" ? "meta/spirit gem" : "skill gem";
    const legacy = g.t === "support" ? getLegacyTierZeroSupport(g.n) : null;
    const live = g.t === "support" && !legacy ? getLiveSupportTier(g.n) : null;
    const tierRules = legacy
      ? [`WARNING (UNOBTAINABLE IN 1.0.0): ${legacy.reason}`]
      : live
        ? [`Support gem tier: Tier ${live.tier} (obtainable in PoE2 1.0 Uncut Support Gem pool).`]
        : [];
    gemEntries.push({
      id,
      topic: g.n,
      category: "gem",
      patch: "1.0.0",
      summary: legacy
        ? `${g.n} is a LEGACY Tier = 0 ${kind} (unobtainable in the PoE2 1.0 Uncut Support Gem pool; do NOT recommend).`
        : `${g.n} is a ${kind}${g.g.length ? ` tagged ${g.g.join(", ")}` : ""}${live ? ` (Tier ${live.tier})` : ""}.`,
      rules: [
        ...tierRules,
        `Gem type: ${g.t}.`,
        `Tags: ${g.g.join(", ") || "none"}.`,
        `Attribute requirement weighting: ${attr.join(", ") || "none"}.`,
      ],
      poe1Traps: legacy
        ? [`Do NOT recommend ${g.n} as an obtainable PoE2 1.0 support gem (Tier = 0 in PoB2 Data/Gems.lua).`]
        : [],
      keywords: [g.n.toLowerCase(), kind, ...g.g.map((t) => t.replace(/_/g, " "))],
      ...(legacy && used.has("legacy-tier-zero-support-gems-1-0")
        ? {
            related: [
              {
                id: "legacy-tier-zero-support-gems-1-0",
                via: "Full Tier = 0 unobtainable support gem guardrail and live Tier 1–5 contrast.",
              },
            ],
          }
        : {}),
      sources: prov(),
    });
  }

  const areaIdOf = new Map<string, string>();
  const areaById = new Map(pack.areas.map((a) => [a.id, a]));
  const areaEntries: MechanicEntry[] = [];
  const keysByArea = new Map<string, string[]>();
  const keyEntries: MechanicEntry[] = [];
  const keyItemByName = new Map<string, EntitiesPack10["keyItems"][number]>();
  for (const k of pack.keyItems) {
    if (!keyItemByName.has(k.n)) keyItemByName.set(k.n, k);
    if (isSuppressed("key", k.n, k.n)) continue;
    const id = uid("key", k.n);
    if (k.ar) {
      let list = keysByArea.get(k.ar);
      if (!list) {
        list = [];
        keysByArea.set(k.ar, list);
      }
      list.push(id);
    }
    keyEntries.push({
      id,
      topic: k.n,
      category: "key-item",
      patch: "1.0.0",
      summary: `${k.n} is a ${k.c} key item/fragment${k.x ? `: ${k.x}` : "."}`,
      rules: [`Item class: ${k.c}.`, ...(k.x ? [`In-game text: ${k.x}`] : [])],
      poe1Traps: [],
      keywords: [k.n.toLowerCase(), "key item", "fragment", "boss key"],
      sources: prov(),
    });
  }
  for (const a of pack.areas) {
    const slugSource = `${a.n} ${a.id}`;
    const candidateId = `area-${slug(slugSource)}`;
    const cover = a.b.map(handFor).find(Boolean) ?? handFor(a.n);
    if (handIds.has(candidateId) || handReplacesIds.has(candidateId) || (cover && a.pin)) {
      // keep the hand-written boss entry authoritative; only attach key links to it implicitly via aliases
      areaIdOf.set(a.id, cover ?? candidateId);
      continue;
    }
    const id = uid("area", slugSource);
    areaIdOf.set(a.id, id);
    const life = pack.levelStats[String(a.lv)]?.life;
    const rules = [
      `Area level ${a.lv}${a.act ? `, act ${a.act}` : ""}.`,
      `Boss monster${a.b.length > 1 ? "s" : ""}: ${a.b.join(", ")} (labels derived from ${a.bm.map((m) => m.split("/").pop()).join(", ")}).`,
      ...(life ? [`Default monster base life at level ${a.lv}: ${fmt(life)} (before boss/rarity multipliers, which the export does not include).`] : []),
    ];
    const bossKeys = keysByArea.get(a.id);
    areaEntries.push({
      id,
      topic: `${a.n}: ${a.b.join(" / ")}`,
      category: "boss-area",
      patch: "1.0.0",
      summary: `${a.n} (area level ${a.lv}) is the arena of ${a.b.join(" and ")}.`,
      rules,
      poe1Traps: [],
      keywords: [a.n.toLowerCase(), ...a.b.map((b) => b.toLowerCase()), "boss"],
      aliases: [a.id],
      related: [
        ...(cover ? [{ id: cover, via: `Hand-written entry covering ${a.b[0]}.` }] : []),
        ...(bossKeys ?? []).map((k) => ({ id: k, via: "Key item whose in-game text names this area." })),
      ],
      sources: prov(),
    });
  }
  // key item -> boss/area links (resolved after areas so hand-covered pinnacles link to the hand entry)
  for (const e of keyEntries) {
    const src = keyItemByName.get(e.topic);
    const target = src?.ar ? areaIdOf.get(src.ar) : undefined;
    if (target) {
      const area = areaById.get(src!.ar!);
      e.related = [{ id: target, via: `Used at ${area?.n ?? "its boss area"} (${area?.b.join(", ")}).` }];
      e.rules.push(`Boss link: ${area?.n} - ${area?.b.join(", ")}.`);
    }
  }
  for (const e of areaEntries) {
    e.related = (e.related ?? []).filter((r) => used.has(r.id));
  }

  const seenMonster = new Set<string>();
  const monsterEntries: MechanicEntry[] = [];
  for (const m of pack.monsters) {
    const key = `${normName(m.n)}|${m.r.join(",")}|${m.lf ?? ""}`;
    if (seenMonster.has(key) || isSuppressed("monster", m.n, m.n)) continue;
    seenMonster.add(key);
    monsterEntries.push({
      id: uid("monster", m.n),
      topic: m.n,
      category: "monster",
      patch: "1.0.0",
      summary: `${m.n}${m.c ? ` (${m.c})` : ""}: ${m.lf !== undefined ? `life x${m.lf} of the level base, ` : ""}resistances ${pct(m.r)}.`,
      rules: [
        ...(m.lf !== undefined ? [`Life multiplier: x${m.lf} relative to the base monster life of its level.`] : []),
        `Resistances: ${pct(m.r)}.`,
        ...(m.a?.length ? [`Spawns in: ${m.a.join("; ")}.`] : []),
      ],
      poe1Traps: [],
      keywords: [m.n.toLowerCase(), "monster", ...(m.c ? [m.c.toLowerCase()] : [])],
      sources: prov([pobSrc]),
    });
  }

  const essenceEntries: MechanicEntry[] = [];
  for (const es of ESSENCE_CATALOG_1_0) {
    if (isSuppressed("essence", es.name, es.name)) continue;
    const id = uid("essence", es.name);
    const mechanismSummary =
      es.mechanism === "magic_to_rare"
        ? "upgrades a Magic item to Rare with a guaranteed modifier"
        : es.mechanism === "rare_replace_fractured"
          ? "removes a random non-fractured modifier from a Rare item and adds a guaranteed Fractured modifier"
          : "removes a random non-fractured modifier from a Rare item and adds a guaranteed crafted modifier (1 crafted modifier cap unless Astrid's Creativity is socketed)";
    const trap =
      es.mechanism === "magic_to_rare"
        ? "Does NOT upgrade Normal items like PoE1 Essences; PoE2 1.0 Lesser, Normal, and Greater Essences upgrade a Magic item to Rare."
        : "Does NOT reroll all modifiers on a Rare item like PoE1 Essences; replaces one random non-fractured modifier on a Rare item.";
    const sideLabel = (s: "prefix" | "suffix" | "both") => (s === "both" ? "prefix or suffix" : s);
    const ruleLines = es.rules.map(
      (r) =>
        `${r.allowedClasses.join(", ")} (${sideLabel(r.side)}, mod ilvl ${r.modLevel}): ${r.modText}.`,
    );
    const classes = [...new Set(es.rules.flatMap((r) => r.allowedClasses.map((c) => c.toLowerCase())))];
    const modKeywords = es.rules.map((r) => r.templateText.toLowerCase());
    essenceEntries.push({
      id,
      topic: es.name,
      category: "essence",
      patch: "1.0.0",
      summary: `${es.name} is a ${es.tier} PoE2 1.0 Essence (${es.family} family) that ${mechanismSummary}.`,
      rules: [
        `Tier: ${es.tier}; family: ${es.family}; mechanism: ${es.mechanism}.`,
        `Behavior: ${mechanismSummary.charAt(0).toUpperCase()}${mechanismSummary.slice(1)}.`,
        ...ruleLines,
      ],
      poe1Traps: [trap],
      keywords: [es.name.toLowerCase(), es.family.toLowerCase(), `${es.tier} essence`, "essence", "currency", ...classes, ...modKeywords],
      sources: prov(["src/data/essences-1.0.ts (PoE2 1.0 Essence catalog)"]),
    });
  }

  entries.push(...uniqueEntries, ...baseEntries, ...gemEntries, ...essenceEntries, ...keyEntries, ...areaEntries, ...monsterEntries);
  return entries;
}

let cached: MechanicEntry[] | undefined;

/** Generated entries from the bundled pack (built once, lazily). Empty if the pack is missing. */
export function getGeneratedEntries(): MechanicEntry[] {
  if (!cached) {
    try {
      cached = buildGeneratedEntries(loadEntitiesPack10(), [
        ...POE2_MECHANICS_1_0,
        ...POE2_GUARDRAIL_MECHANICS_1_0,
      ]);
    } catch {
      cached = [];
    }
  }
  return cached;
}
