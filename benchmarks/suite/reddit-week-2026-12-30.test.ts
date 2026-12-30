import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SUITE_PATH = resolve("benchmarks/suite/reddit-week-2026-12-30.json");
const PLAYER_QUESTIONS_PATH = resolve("benchmarks/player-questions.json");

const VALID_STATUSES = new Set([
  "ready_text_only",
  "needs_screenshot_ocr",
  "needs_pob_fetch",
]);

const VALID_DOMAINS = new Set(["build", "crafting"]);

interface RedditBenchmarkEntry {
  id: string;
  domain: string;
  subreddit: string;
  title: string;
  url: string;
  approx_date: string;
  patch: string;
  in_strict_window: boolean;
  status: string;
  player_question: string;
  community_answer_summary: string;
  expected_tool: string;
  image_urls: string[];
  pob_or_guide_urls: string[];
  class_ascendancy?: string;
  skills?: string[];
  item_text_or_mods?: string;
}

interface RedditBenchmarkSuite {
  schema_version: number;
  suite_id: string;
  title: string;
  description: string;
  window: string;
  patch: string;
  league: string;
  collection_method: string;
  counts: {
    total: number;
    build: number;
    crafting: number;
    strictly_dec_23_to_30: number;
    adjacent_dec_18_to_22: number;
    by_status: Record<string, number>;
  };
  needs_screenshot_ocr_ids: string[];
  needs_pob_fetch_ids: string[];
  public_pob_showcase_links: Array<{
    thread_url: string;
    approx_date: string;
    title: string;
    pob_urls: string[];
    verification_status: string;
    notes: string;
  }>;
  additional_edge_case_threads?: Array<{
    thread_url: string;
    approx_date: string;
    notes: string;
  }>;
  emergent_gaps: Array<{
    id: string;
    area: string;
    severity: string;
    entry_ids: string[];
    summary: string;
  }>;
  entries: RedditBenchmarkEntry[];
}

function isHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

function isHttpsRedditUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === "https:" &&
      (parsed.hostname === "reddit.com" || parsed.hostname.endsWith(".reddit.com"))
    );
  } catch {
    return false;
  }
}

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

describe("benchmarks/suite/reddit-week-2026-12-30.json", () => {
  const rawSuite = readFileSync(SUITE_PATH, "utf8");
  const suite = JSON.parse(rawSuite) as RedditBenchmarkSuite;
  const playerQuestions = JSON.parse(
    readFileSync(PLAYER_QUESTIONS_PATH, "utf8"),
  ) as { questions: Array<{ id: string; question: string; url?: string }> };

  it("has required top-level suite metadata and consistent counts", () => {
    expect(suite.schema_version).toBe(1);
    expect(suite.suite_id).toBe("reddit-week-2026-12-30");
    expect(suite.window).toBe("2026-12-18 to 2026-12-30 (24 strictly Dec 23-30)");
    expect(suite.patch).toBe("1.0.1");
    expect(suite.collection_method).toContain("search_web");
    expect(suite.league).toBe("Conquerors of Wraeclast");

    expect(Array.isArray(suite.entries)).toBe(true);
    expect(suite.entries).toHaveLength(29);
    expect(suite.counts.total).toBe(29);
    expect(suite.counts.build).toBe(14);
    expect(suite.counts.crafting).toBe(15);
    expect(suite.counts.strictly_dec_23_to_30).toBe(24);
    expect(suite.counts.adjacent_dec_18_to_22).toBe(5);

    const buildCount = suite.entries.filter((e) => e.domain === "build").length;
    const craftCount = suite.entries.filter((e) => e.domain === "crafting").length;
    const strictCount = suite.entries.filter((e) => e.in_strict_window).length;
    const adjacentCount = suite.entries.filter((e) => !e.in_strict_window).length;
    expect(buildCount).toBe(suite.counts.build);
    expect(craftCount).toBe(suite.counts.crafting);
    expect(strictCount).toBe(suite.counts.strictly_dec_23_to_30);
    expect(adjacentCount).toBe(suite.counts.adjacent_dec_18_to_22);

    const recomputedByStatus: Record<string, number> = {};
    for (const entry of suite.entries) {
      recomputedByStatus[entry.status] = (recomputedByStatus[entry.status] ?? 0) + 1;
    }
    expect(suite.counts.by_status).toEqual(recomputedByStatus);

    expect(suite.needs_screenshot_ocr_ids).toEqual(
      suite.entries
        .filter((e) => e.status === "needs_screenshot_ocr")
        .map((e) => e.id),
    );
    expect(suite.needs_pob_fetch_ids).toEqual(
      suite.entries
        .filter((e) => e.status === "needs_pob_fetch")
        .map((e) => e.id),
    );
  });

  it("has unique IDs and unique questions across all 29 entries", () => {
    const ids = new Set<string>();
    const questions = new Set<string>();

    for (const entry of suite.entries) {
      expect(entry.id).toMatch(/^(rb|rc)-\d{2}$/);
      expect(ids.has(entry.id), `duplicate id: ${entry.id}`).toBe(false);
      ids.add(entry.id);

      const normQ = normalizeText(entry.player_question);
      expect(
        questions.has(normQ),
        `duplicate player_question for ${entry.id}`,
      ).toBe(false);
      questions.add(normQ);
    }

    expect(ids.size).toBe(29);
  });

  it("validates every entry has required fields, valid status enum, and valid HTTPS URLs", () => {
    for (const entry of suite.entries) {
      expect(VALID_DOMAINS.has(entry.domain), `invalid domain: ${entry.id}`).toBe(true);
      expect(VALID_STATUSES.has(entry.status), `invalid status: ${entry.id}`).toBe(true);
      expect(entry.subreddit.trim().length, `empty subreddit: ${entry.id}`).toBeGreaterThan(0);
      expect(entry.title.trim().length, `empty title: ${entry.id}`).toBeGreaterThan(0);
      expect(entry.approx_date.trim().length, `empty approx_date: ${entry.id}`).toBeGreaterThan(0);
      expect(entry.patch.trim().length, `empty patch: ${entry.id}`).toBeGreaterThan(0);
      expect(
        entry.player_question.trim().length,
        `empty player_question: ${entry.id}`,
      ).toBeGreaterThan(0);
      expect(
        entry.community_answer_summary.trim().length,
        `empty community_answer_summary: ${entry.id}`,
      ).toBeGreaterThan(0);
      expect(
        entry.expected_tool.trim().length,
        `empty expected_tool: ${entry.id}`,
      ).toBeGreaterThan(0);
      expect(entry.expected_tool).toMatch(/^poe2_[a-z0-9_]+$/);

      expect(isHttpsRedditUrl(entry.url), `invalid reddit URL: ${entry.id} -> ${entry.url}`).toBe(
        true,
      );

      expect(Array.isArray(entry.image_urls)).toBe(true);
      for (const imgUrl of entry.image_urls) {
        expect(isHttpsUrl(imgUrl), `invalid image URL in ${entry.id}: ${imgUrl}`).toBe(true);
      }

      expect(Array.isArray(entry.pob_or_guide_urls)).toBe(true);
      for (const link of entry.pob_or_guide_urls) {
        expect(isHttpsUrl(link), `invalid pob/guide URL in ${entry.id}: ${link}`).toBe(true);
      }
    }
  });

  it("includes valid public PoB showcase links and emergent gaps referencing known IDs", () => {
    expect(suite.public_pob_showcase_links.length).toBeGreaterThan(0);
    for (const showcase of suite.public_pob_showcase_links) {
      expect(isHttpsRedditUrl(showcase.thread_url)).toBe(true);
      expect(showcase.pob_urls.length).toBeGreaterThan(0);
      for (const pobUrl of showcase.pob_urls) {
        expect(isHttpsUrl(pobUrl)).toBe(true);
      }
    }

    if (suite.additional_edge_case_threads) {
      for (const thread of suite.additional_edge_case_threads) {
        expect(isHttpsRedditUrl(thread.thread_url)).toBe(true);
      }
    }

    const entryIds = new Set(suite.entries.map((e) => e.id));
    expect(suite.emergent_gaps.length).toBeGreaterThan(0);
    const gapText = suite.emergent_gaps.map((g) => g.summary).join(" ");
    expect(gapText).toContain("Forgemark");
    expect(gapText).toContain("Fractur");
    expect(gapText).toContain("Sanguar");

    for (const gap of suite.emergent_gaps) {
      expect(gap.entry_ids.length).toBeGreaterThan(0);
      for (const refId of gap.entry_ids) {
        expect(entryIds.has(refId), `gap ${gap.id} references unknown id ${refId}`).toBe(true);
      }
    }
  });

  it("has zero duplicates with benchmarks/player-questions.json", () => {
    const pqRaw = readFileSync(PLAYER_QUESTIONS_PATH, "utf8");
    const pqIds = new Set(playerQuestions.questions.map((q) => q.id));
    const pqQuestions = new Set(
      playerQuestions.questions.map((q) => normalizeText(q.question)),
    );

    for (const entry of suite.entries) {
      expect(pqIds.has(entry.id), `id collides with player-questions.json: ${entry.id}`).toBe(false);
      expect(
        pqRaw.includes(entry.url),
        `url already present in player-questions.json: ${entry.id} -> ${entry.url}`,
      ).toBe(false);
      expect(
        pqQuestions.has(normalizeText(entry.player_question)),
        `question collides with player-questions.json: ${entry.id}`,
      ).toBe(false);
    }
  });

  it("avoids banned glossary phrasing", () => {
    expect(rawSuite).not.toMatch(/\bthe Divine\b/i);
    expect(rawSuite).not.toMatch(/\bagainst the Divine\b/i);
    expect(rawSuite).not.toMatch(/\bDivines\b/);
  });
});
