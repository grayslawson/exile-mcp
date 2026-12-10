import { POE2_MECHANICS_1_0 } from "../data/mechanics-1.0.js";
import type { MechanicEntry } from "../types.js";

function scoreEntry(entry: MechanicEntry, terms: string[]): number {
  const hay = [
    entry.topic,
    entry.category,
    entry.summary,
    ...entry.rules,
    ...entry.poe1Traps,
    ...entry.keywords,
  ]
    .join(" ")
    .toLowerCase();

  let score = 0;
  for (const t of terms) {
    if (entry.keywords.some((k) => k.toLowerCase() === t)) score += 6;
    else if (entry.topic.toLowerCase().includes(t)) score += 4;
    else if (hay.includes(t)) score += 1;
  }
  return score;
}

export function explainMechanic(topic: string): {
  patch: string;
  query: string;
  matched: MechanicEntry | null;
  related: Array<{ id: string; topic: string; summary: string }>;
} {
  const terms = topic
    .toLowerCase()
    .split(/[^a-z0-9%+-]+/)
    .filter((t) => t.length >= 2);
  const ranked = POE2_MECHANICS_1_0.map((entry) => ({ entry, score: scoreEntry(entry, terms) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  const matched = ranked[0]?.entry ?? null;
  const related = ranked.slice(1, 4).map((x) => ({ id: x.entry.id, topic: x.entry.topic, summary: x.entry.summary }));
  return { patch: "1.0.0", query: topic, matched, related };
}

export function searchKnowledge(query: string, opts: { category?: string; limit?: number } = {}): {
  patch: string;
  query: string;
  results: MechanicEntry[];
} {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9%+-]+/)
    .filter((t) => t.length >= 2);
  const pool = opts.category
    ? POE2_MECHANICS_1_0.filter((e) => e.category.toLowerCase() === opts.category!.toLowerCase())
    : POE2_MECHANICS_1_0;

  const ranked = pool
    .map((entry) => ({ entry, score: terms.length ? scoreEntry(entry, terms) : 1 }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, opts.limit ?? 5)
    .map((x) => x.entry);

  return { patch: "1.0.0", query, results: ranked };
}
