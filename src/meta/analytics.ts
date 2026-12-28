/**
 * Pure TypeScript meta analytics engine for PoE2 ladder snapshots and decoded PoB2 character data.
 */

export interface AscendancyRow {
  ascendancy: string;
  className?: string | null;
  characterCount: number;
  totalCharacters: number;
  share: number;
}

export interface LadderChar {
  league: string;
  account: string;
  name: string;
  className?: string | null;
  ascendancy: string;
  level: number;
  mainSkill?: string | null;
  supports: string[];
  keystones: string[];
  dps?: number | null;
  ehp?: number | null;
  life?: number | null;
  es?: number | null;
  moveSpeed?: number | null;
  spirit?: number | null;
  uniques: string[];
  rareBases: Array<{ slot: string; base: string }>;
  modsBySlot: Record<string, string[]>;
  passiveNodes: number[];
  pobCode?: string | null;
}

export interface CharacterFilter {
  ascendancy?: string;
  skill?: string;
  unique?: string;
  name?: string;
  minLevel?: number;
  maxLevel?: number;
  minDps?: number;
  maxDps?: number;
  minEhp?: number;
  maxEhp?: number;
  minLife?: number;
  maxLife?: number;
  minEs?: number;
  maxEs?: number;
}

export type StatKey = "dps" | "ehp" | "life" | "es" | "moveSpeed" | "spirit" | "level";

function normSlot(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function matchTerm(haystack: string | null | undefined, expr?: string): boolean {
  if (!expr?.trim()) return true;
  const h = (haystack ?? "").toLowerCase();
  const terms = expr.split(",").map((t) => t.trim()).filter(Boolean);
  const pos = terms.filter((t) => !t.startsWith("!"));
  const neg = terms.filter((t) => t.startsWith("!")).map((t) => t.slice(1).toLowerCase());
  if (neg.some((n) => n && h.includes(n))) return false;
  if (pos.length && !pos.some((p) => h.includes(p.toLowerCase()))) return false;
  return true;
}

export function filterCharacters(chars: readonly LadderChar[], f: CharacterFilter = {}): LadderChar[] {
  return chars.filter((c) => {
    if (!matchTerm(c.ascendancy, f.ascendancy)) return false;
    if (!matchTerm(c.mainSkill, f.skill)) return false;
    if (f.name && !c.name.toLowerCase().includes(f.name.toLowerCase()) && !c.account.toLowerCase().includes(f.name.toLowerCase())) return false;
    if (f.unique) {
      const joined = c.uniques.join(" | ");
      if (!matchTerm(joined, f.unique)) return false;
    }
    if (f.minLevel != null && c.level < f.minLevel) return false;
    if (f.maxLevel != null && c.level > f.maxLevel) return false;
    if (f.minDps != null && (c.dps ?? 0) < f.minDps) return false;
    if (f.maxDps != null && (c.dps ?? Infinity) > f.maxDps) return false;
    if (f.minEhp != null && (c.ehp ?? 0) < f.minEhp) return false;
    if (f.maxEhp != null && (c.ehp ?? Infinity) > f.maxEhp) return false;
    if (f.minLife != null && (c.life ?? 0) < f.minLife) return false;
    if (f.maxLife != null && (c.life ?? Infinity) > f.maxLife) return false;
    if (f.minEs != null && (c.es ?? 0) < f.minEs) return false;
    if (f.maxEs != null && (c.es ?? Infinity) > f.maxEs) return false;
    return true;
  });
}

function topCounts(items: Iterable<string>, total: number, limit = 20) {
  const counts = new Map<string, number>();
  for (const raw of items) {
    const k = raw.trim();
    if (!k) continue;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name, count]) => ({
      name,
      count,
      share: total > 0 ? Math.round((count / total) * 10000) / 10000 : 0,
    }));
}

export function computeMetaOverview(
  chars: readonly LadderChar[],
  ascRows: readonly AscendancyRow[],
  limit = 15,
  ascendancyLimit = Math.max(limit, 30),
) {
  const totalChars = chars.length;
  const ascendancies = ascRows.length
    ? [...ascRows]
        .sort((a, b) => b.share - a.share)
        .slice(0, ascendancyLimit)
        .map((r) => ({ name: r.ascendancy, className: r.className ?? null, count: r.characterCount, share: r.share }))
    : topCounts(chars.map((c) => c.ascendancy), totalChars, ascendancyLimit);

  const skills = topCounts(chars.map((c) => c.mainSkill ?? "").filter(Boolean), totalChars, limit);
  const keystones = topCounts(chars.flatMap((c) => c.keystones), totalChars, limit);
  const uniques = topCounts(chars.flatMap((c) => c.uniques), totalChars, limit);
  const supports = topCounts(chars.flatMap((c) => c.supports), totalChars, limit);

  return {
    totalLadderCharacters: ascRows[0]?.totalCharacters ?? totalChars,
    sampledCharacters: totalChars,
    ascendancies,
    skills,
    keystones,
    uniques,
    supports,
  };
}

export function computeAscendancyTrend(
  current: readonly AscendancyRow[],
  previous: readonly AscendancyRow[],
) {
  const prevMap = new Map(previous.map((r) => [r.ascendancy, r]));
  const changes = current
    .map((cur) => {
      const prev = prevMap.get(cur.ascendancy);
      const prevShare = prev?.share ?? 0;
      const shareDelta = cur.share - prevShare;
      const deltaPct = Math.round(shareDelta * 10000) / 100;
      return {
        name: cur.ascendancy,
        currentShare: Math.round(cur.share * 10000) / 100,
        previousShare: Math.round(prevShare * 10000) / 100,
        shareDelta,
        deltaPct,
        characterCount: cur.characterCount,
      };
    })
    .sort((a, b) => Math.abs(b.deltaPct) - Math.abs(a.deltaPct));

  return {
    risers: changes.filter((c) => c.deltaPct > 0).sort((a, b) => b.deltaPct - a.deltaPct).slice(0, 10),
    fallers: changes.filter((c) => c.deltaPct < 0).sort((a, b) => a.deltaPct - b.deltaPct).slice(0, 10),
    changes: changes.slice(0, 15),
  };
}

export function computeLeagueCompare(
  leagueA: { name: string; rows: readonly AscendancyRow[] },
  leagueB: { name: string; rows: readonly AscendancyRow[] },
) {
  const mapA = new Map(leagueA.rows.map((r) => [r.ascendancy, r.share]));
  const mapB = new Map(leagueB.rows.map((r) => [r.ascendancy, r.share]));
  const all = new Set([...mapA.keys(), ...mapB.keys()]);
  const rows = [...all]
    .map((name) => {
      const a = (mapA.get(name) ?? 0) * 100;
      const b = (mapB.get(name) ?? 0) * 100;
      return {
        name,
        [leagueA.name]: Math.round(a * 100) / 100,
        [leagueB.name]: Math.round(b * 100) / 100,
        deltaPct: Math.round((a - b) * 100) / 100,
      };
    })
    .sort((x, y) => Math.abs(y.deltaPct) - Math.abs(x.deltaPct));
  return { leagueA: leagueA.name, leagueB: leagueB.name, rows };
}

function readStat(c: LadderChar, stat: StatKey): number | null {
  const v = c[stat];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function computeDistribution(
  chars: readonly LadderChar[],
  stat: StatKey,
  opts: { bucketCount?: number; playerValue?: number } = {},
) {
  const values = chars
    .map((c) => readStat(c, stat))
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);

  if (!values.length) {
    return { stat, sampleSize: 0, buckets: [], summary: null, playerPercentile: null };
  }

  const min = values[0]!;
  const max = values[values.length - 1]!;
  const pct = (p: number) => values[Math.min(values.length - 1, Math.floor((values.length - 1) * p))]!;
  const bucketCount = Math.max(3, Math.min(16, opts.bucketCount ?? 8));
  const step = max > min ? (max - min) / bucketCount : 1;

  const buckets = Array.from({ length: bucketCount }, (_, i) => {
    const lo = min + i * step;
    const hi = i === bucketCount - 1 ? max : min + (i + 1) * step;
    const count = values.filter((v) => (i === bucketCount - 1 ? v >= lo && v <= hi : v >= lo && v < hi)).length;
    const fmt = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 10_000 ? `${(n / 1_000).toFixed(0)}k` : `${Math.round(n)}`);
    return { label: `${fmt(lo)}–${fmt(hi)}`, min: Math.round(lo), max: Math.round(hi), count };
  });

  let playerPercentile: number | null = null;
  if (opts.playerValue != null && Number.isFinite(opts.playerValue)) {
    const below = values.filter((v) => v <= opts.playerValue!).length;
    playerPercentile = Math.round((below / values.length) * 1000) / 10;
  }

  return {
    stat,
    sampleSize: values.length,
    summary: { min, p25: pct(0.25), median: pct(0.5), p75: pct(0.75), p90: pct(0.9), max },
    playerPercentile,
    buckets,
  };
}

export function computePassiveHeatmap(chars: readonly LadderChar[], limit = 30) {
  const total = chars.length;
  const counts = new Map<number, number>();
  for (const c of chars) {
    const seen = new Set(c.passiveNodes);
    for (const id of seen) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const nodes = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([nodeId, count]) => ({
      nodeId,
      count,
      share: total > 0 ? Math.round((count / total) * 10000) / 10000 : 0,
    }));
  return { sampledCharacters: total, nodes };
}

export function computeTopBases(chars: readonly LadderChar[], slot?: string, limit = 20) {
  const want = slot ? normSlot(slot) : null;
  const bases: string[] = [];
  for (const c of chars) {
    for (const rb of c.rareBases) {
      if (want && normSlot(rb.slot) !== want) continue;
      bases.push(rb.base);
    }
  }
  return { slot: slot ?? "all", sampledCharacters: chars.length, bases: topCounts(bases, chars.length, limit) };
}

export function computeBaseMods(chars: readonly LadderChar[], base: string, slot?: string, limit = 25) {
  const wantBase = base.toLowerCase();
  const wantSlot = slot ? normSlot(slot) : null;
  let matchingChars = 0;
  const mods: string[] = [];
  for (const c of chars) {
    const slots = c.rareBases
      .filter((rb) => rb.base.toLowerCase().includes(wantBase) && (!wantSlot || normSlot(rb.slot) === wantSlot))
      .map((rb) => rb.slot);
    if (!slots.length) continue;
    matchingChars++;
    for (const s of slots) {
      for (const m of c.modsBySlot[s] ?? []) mods.push(m);
    }
  }
  return { base, slot: slot ?? "any", matchingCharacters: matchingChars, mods: topCounts(mods, matchingChars, limit) };
}

export function computeModComboLift(chars: readonly LadderChar[], slot: string, opts: { minCount?: number; limit?: number } = {}) {
  const want = normSlot(slot);
  const minCount = opts.minCount ?? 2;
  const limit = opts.limit ?? 20;
  const slotItems: string[][] = [];

  for (const c of chars) {
    for (const [s, mods] of Object.entries(c.modsBySlot)) {
      if (normSlot(s) !== want) continue;
      const uniq = [...new Set(mods.map((m) => m.trim()).filter(Boolean))];
      if (uniq.length >= 2) slotItems.push(uniq);
    }
  }

  const total = slotItems.length;
  const single = new Map<string, number>();
  const pairs = new Map<string, { modA: string; modB: string; count: number }>();

  for (const mods of slotItems) {
    for (const m of mods) single.set(m, (single.get(m) ?? 0) + 1);
    for (let i = 0; i < mods.length; i++) {
      for (let j = i + 1; j < mods.length; j++) {
        const [a, b] = mods[i]! < mods[j]! ? [mods[i]!, mods[j]!] : [mods[j]!, mods[i]!];
        const key = `${a} || ${b}`;
        const cur = pairs.get(key);
        if (cur) cur.count++;
        else pairs.set(key, { modA: a, modB: b, count: 1 });
      }
    }
  }

  const combos = [...pairs.values()]
    .filter((p) => p.count >= minCount)
    .map((p) => {
      const pA = (single.get(p.modA) ?? 1) / Math.max(1, total);
      const pB = (single.get(p.modB) ?? 1) / Math.max(1, total);
      const pAB = p.count / Math.max(1, total);
      const lift = pA * pB > 0 ? Math.round((pAB / (pA * pB)) * 100) / 100 : 1;
      return {
        modA: p.modA,
        modB: p.modB,
        count: p.count,
        share: Math.round(pAB * 10000) / 10000,
        lift,
      };
    })
    .sort((a, b) => b.count * b.lift - a.count * a.lift)
    .slice(0, limit);

  return { slot, sampledItems: total, combos };
}

export function diffCharacters(a: LadderChar, b: LadderChar) {
  const numDelta = (x?: number | null, y?: number | null) =>
    x != null && y != null ? Math.round((y - x) * 100) / 100 : null;
  const setA = new Set(a.uniques);
  const setB = new Set(b.uniques);
  const supA = new Set(a.supports);
  const supB = new Set(b.supports);
  const nodesA = new Set(a.passiveNodes);
  const nodesB = new Set(b.passiveNodes);

  return {
    characterA: `${a.account}/${a.name} (${a.ascendancy} Lv ${a.level})`,
    characterB: `${b.account}/${b.name} (${b.ascendancy} Lv ${b.level})`,
    deltas: {
      dps: numDelta(a.dps, b.dps),
      ehp: numDelta(a.ehp, b.ehp),
      life: numDelta(a.life, b.life),
      es: numDelta(a.es, b.es),
      moveSpeed: numDelta(a.moveSpeed, b.moveSpeed),
      spirit: numDelta(a.spirit, b.spirit),
    },
    uniquesOnlyInA: [...setA].filter((u) => !setB.has(u)),
    uniquesOnlyInB: [...setB].filter((u) => !setA.has(u)),
    supportsOnlyInA: [...supA].filter((s) => !supB.has(s)),
    supportsOnlyInB: [...supB].filter((s) => !supA.has(s)),
    passiveNodesAdded: [...nodesB].filter((n) => !nodesA.has(n)).length,
    passiveNodesRemoved: [...nodesA].filter((n) => !nodesB.has(n)).length,
  };
}

export type EntityKind = "unique" | "skill" | "support" | "keystone";

export interface EntityRef {
  kind: EntityKind;
  name: string;
}

export interface EntityCooccurrenceAnomalyOptions {
  minLevel?: number;
  ascendancy?: string;
  minCount?: number;
  maxShare?: number;
  minLift?: number;
  limit?: number;
  previousChars?: readonly LadderChar[];
  crossKindOnly?: boolean;
}

export interface EntityCooccurrenceAnomaly {
  entityA: EntityRef;
  entityB: EntityRef;
  count: number;
  countA: number;
  countB: number;
  share: number;
  shareA: number;
  shareB: number;
  lift: number;
  pmi: number;
  shareChangePct: number | null;
}

export interface EntityCooccurrenceAnomalyResult {
  sampledCharacters: number;
  matchedPanelCharacters: number | null;
  minLevel: number;
  ascendancy: string | null;
  anomalies: EntityCooccurrenceAnomaly[];
}

function charIdentityKey(c: LadderChar): string {
  return `${c.account.trim().toLowerCase()}\0${c.name.trim().toLowerCase()}`;
}

function extractCharacterEntityKeys(c: LadderChar, displayByKey: Map<string, EntityRef>): string[] {
  const seen = new Set<string>();
  const add = (kind: EntityKind, raw: string | null | undefined) => {
    const name = raw?.trim();
    if (!name) return;
    const key = `${kind}\0${name.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (!displayByKey.has(key)) {
      displayByKey.set(key, { kind, name });
    }
  };

  add("skill", c.mainSkill);
  for (const u of c.uniques) add("unique", u);
  for (const s of c.supports) add("support", s);
  for (const k of c.keystones) add("keystone", k);

  return [...seen].sort();
}

function countEntityPairs(
  chars: readonly LadderChar[],
  displayByKey: Map<string, EntityRef>,
  crossKindOnly: boolean,
): {
  total: number;
  singleCounts: Map<string, number>;
  pairCounts: Map<string, { keyA: string; keyB: string; count: number }>;
} {
  const singleCounts = new Map<string, number>();
  const pairCounts = new Map<string, { keyA: string; keyB: string; count: number }>();

  for (const c of chars) {
    const keys = extractCharacterEntityKeys(c, displayByKey);
    for (const k of keys) {
      singleCounts.set(k, (singleCounts.get(k) ?? 0) + 1);
    }
    for (let i = 0; i < keys.length; i++) {
      const keyA = keys[i]!;
      const kindA = displayByKey.get(keyA)?.kind;
      for (let j = i + 1; j < keys.length; j++) {
        const keyB = keys[j]!;
        if (crossKindOnly && kindA === displayByKey.get(keyB)?.kind) continue;
        const pairKey = `${keyA}\x01${keyB}`;
        const existing = pairCounts.get(pairKey);
        if (existing) existing.count++;
        else pairCounts.set(pairKey, { keyA, keyB, count: 1 });
      }
    }
  }

  return { total: chars.length, singleCounts, pairCounts };
}

/**
 * Cross-entity co-occurrence anomaly radar using PMI and lift across
 * (`unique`, `skill`, `support`, `keystone`) entities per character.
 * Supports optional matched-panel `previousChars` intersected on account+character identity.
 */
export function computeEntityCooccurrenceAnomalies(
  chars: readonly LadderChar[],
  opts: EntityCooccurrenceAnomalyOptions = {},
): EntityCooccurrenceAnomalyResult {
  const minLevel = opts.minLevel ?? 88;
  const minCount = opts.minCount ?? 3;
  const maxShare = opts.maxShare ?? 0.35;
  const minLift = opts.minLift ?? 1.5;
  const limit = opts.limit ?? 25;
  const crossKindOnly = opts.crossKindOnly ?? false;
  const ascendancy = opts.ascendancy?.trim() || null;

  const filtered = filterCharacters(chars, {
    minLevel,
    ...(ascendancy ? { ascendancy } : {}),
  });

  if (filtered.length === 0) {
    return {
      sampledCharacters: 0,
      matchedPanelCharacters: opts.previousChars ? 0 : null,
      minLevel,
      ascendancy,
      anomalies: [],
    };
  }

  const displayByKey = new Map<string, EntityRef>();
  const current = countEntityPairs(filtered, displayByKey, crossKindOnly);

  let matchedPanelCharacters: number | null = null;
  let panelCurrPairs: Map<string, { keyA: string; keyB: string; count: number }> | null = null;
  let panelPrevPairs: Map<string, { keyA: string; keyB: string; count: number }> | null = null;

  if (opts.previousChars) {
    const prevById = new Map<string, LadderChar>();
    for (const pc of opts.previousChars) {
      prevById.set(charIdentityKey(pc), pc);
    }

    const panelCurrChars: LadderChar[] = [];
    const panelPrevChars: LadderChar[] = [];
    const seenIds = new Set<string>();
    for (const cc of filtered) {
      const id = charIdentityKey(cc);
      if (seenIds.has(id)) continue;
      const matchedPrev = prevById.get(id);
      if (!matchedPrev) continue;
      seenIds.add(id);
      panelCurrChars.push(cc);
      panelPrevChars.push(matchedPrev);
    }

    matchedPanelCharacters = panelCurrChars.length;
    if (matchedPanelCharacters > 0) {
      panelCurrPairs = countEntityPairs(panelCurrChars, displayByKey, crossKindOnly).pairCounts;
      panelPrevPairs = countEntityPairs(panelPrevChars, displayByKey, crossKindOnly).pairCounts;
    }
  }

  const total = current.total;
  const anomalies: EntityCooccurrenceAnomaly[] = [];

  for (const [pairKey, pair] of current.pairCounts.entries()) {
    if (pair.count < minCount) continue;
    const countA = current.singleCounts.get(pair.keyA) ?? 0;
    const countB = current.singleCounts.get(pair.keyB) ?? 0;
    if (countA === 0 || countB === 0) continue;

    const pA = countA / total;
    const pB = countB / total;
    const pAB = pair.count / total;
    if (pAB > maxShare) continue;

    const rawLift = pAB / (pA * pB);
    if (!Number.isFinite(rawLift) || rawLift < minLift) continue;

    const rawPmi = Math.log2(rawLift);
    let shareChangePct: number | null = null;
    if (matchedPanelCharacters !== null && matchedPanelCharacters > 0 && panelCurrPairs && panelPrevPairs) {
      const currPanelCount = panelCurrPairs.get(pairKey)?.count ?? 0;
      const prevPanelCount = panelPrevPairs.get(pairKey)?.count ?? 0;
      const currPanelShare = currPanelCount / matchedPanelCharacters;
      const prevPanelShare = prevPanelCount / matchedPanelCharacters;
      shareChangePct = Math.round((currPanelShare - prevPanelShare) * 10000) / 100;
    }

    anomalies.push({
      entityA: displayByKey.get(pair.keyA)!,
      entityB: displayByKey.get(pair.keyB)!,
      count: pair.count,
      countA,
      countB,
      share: Math.round(pAB * 10000) / 10000,
      shareA: Math.round(pA * 10000) / 10000,
      shareB: Math.round(pB * 10000) / 10000,
      lift: Math.round(rawLift * 10000) / 10000,
      pmi: Math.round(rawPmi * 10000) / 10000,
      shareChangePct,
    });
  }

  anomalies.sort((a, b) => b.pmi - a.pmi || b.count - a.count);

  return {
    sampledCharacters: total,
    matchedPanelCharacters,
    minLevel,
    ascendancy,
    anomalies: anomalies.slice(0, Math.max(1, limit)),
  };
}
