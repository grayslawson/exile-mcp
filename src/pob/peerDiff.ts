import { existsSync } from "node:fs";
import { basename } from "node:path";
import { importBuild, type ImportOptions } from "../character/import.js";
import { loadBasesPack10 } from "../data/gamedata.js";
import {
  extractBuildDps,
  parsePobBuild,
  pickPositiveStat,
  pickStat,
  type ParsedPobBuild,
  type PobItemSlot,
  type PobJewelSlot,
  type PobSkillGroup,
} from "./parser.js";
import { computeBuildItemRarity } from "./rarity.js";
import {
  detectSocketBoundRunesOnItem,
  isBondedActiveForBuild,
  isBondedModLine,
} from "./runes.js";
import { POE2_REMOVED_SUPPORTS_1_0 } from "./supports.js";
import {
  lookupTreeNodesById,
  MANIFOLD_MASTER_NODE_ID,
  resolveTreePack,
  type BundledTreeNode,
  type ResolvedTreeNodeLookup,
} from "./tree.js";

// ---------------------------------------------------------------------------
// Public Types
// ---------------------------------------------------------------------------

export type PeerBuildInputEntry =
  | string
  | { label?: string; code_or_xml: string }
  | { label?: string; build: ParsedPobBuild };

export interface PeerDiffOptions {
  /** Consensus threshold percentage (default 50; minimum 2 peers when >=2 peers succeed, or 1 when 1 peer succeeds). */
  consensus_threshold_pct?: number;
  /** Optional explicit main skill name override for support-gem focus and prioritization. */
  main_skill?: string;
  /** Optional path to a custom bundled `tree-1.0.json.gz` / data directory for offline testing. */
  dataPath?: string;
  /**
   * Optional shell filter: only peers that equip EVERY listed unique (case-insensitive substring match against equipped
   * unique item / jewel names, e.g. `["Constricting Command", "Mageblood"]`) join the consensus cohort.
   * Non-matching peers are reported in `filtered_out_peers`.
   */
  require_uniques?: string[];
  /** Optional archetype filter: minimum peer `CritChance` / `CombinedCritChance` (%) to join the consensus cohort (e.g. `20`). */
  min_crit_chance?: number;
}

export interface PeerDiffInput extends PeerDiffOptions {
  /** User's PoB2 build (raw XML, PoB2 export code, pobb.in/poe.ninja-pob URL, local path, or parsed build). */
  my_build: string | ParsedPobBuild;
  /** 1 to 10 peer PoB2 builds (raw XML, PoB2 export codes, share URLs, local paths, or labeled entries). */
  peers: PeerBuildInputEntry[];
  /** Whether local filesystem paths may be read for `my_build` / `peers` (default `true`; set `false` in HTTP mode). */
  allowLocalFiles?: boolean;
  /** Optional fetch implementation forwarded to `importBuild` (for testing / custom transport). */
  fetchImpl?: ImportOptions["fetchImpl"];
  /** Optional cache directory forwarded to `importBuild`. */
  cacheDir?: ImportOptions["cacheDir"];
}

export interface FailedPeerEntry {
  label: string;
  input_preview: string;
  error: string;
}

export interface PeerBuildSummary {
  label: string;
  class_name: string;
  ascendancy: string;
  level: number;
  main_skill: string | null;
}

export interface FilteredOutPeerEntry {
  label: string;
  reasons: string[];
}

export interface PeerWsPassiveCounts {
  global: number;
  ws1: number;
  ws2: number;
  ws3: number;
}

/** Compact per-peer overview row (also emitted for your own build as `my_build_overview`). */
export interface PeerOverviewSummary {
  label: string;
  level: number;
  ascendancy: string;
  dps: number | null;
  crit_chance: number | null;
  ehp: number | null;
  armour: number | null;
  life: number | null;
  rarity_pct: number;
  equipped_uniques: string[];
  ws_passive_counts: PeerWsPassiveCounts;
}

export interface PeerFilterSummary {
  require_uniques: string[];
  min_crit_chance: number | null;
  peers_before_filter: number;
  peers_after_filter: number;
  note?: string;
}

export type PassiveConsensusNodeKind = "keystone" | "jewel_socket" | "ascendancy" | "notable";
export type PassiveWsScope = "global" | "ws1" | "ws2" | "ws3";

export interface MissingConsensusNode {
  node_id: number;
  name: string;
  kind: PassiveConsensusNodeKind;
  peer_count: number;
  peer_total: number;
  peer_share_pct: number;
  peer_labels: string[];
  stats: string[];
  ws_scopes: PassiveWsScope[];
}

export interface UniqueToYouNode {
  node_id: number;
  name: string;
  kind: PassiveConsensusNodeKind;
  peer_count: number;
  peer_share_pct: number;
  stats: string[];
}

export interface ConsensusCoreTarget {
  node_id: number;
  name: string;
  kind: PassiveConsensusNodeKind;
  peer_share_pct: number;
}

export interface PointBudgetMetric {
  yours: number;
  peer_median: number;
  delta_vs_median: number;
}

export interface PointBudgetComparison {
  global_points: PointBudgetMetric;
  ws1_points: PointBudgetMetric;
  ws2_points: PointBudgetMetric;
  ws3_points: PointBudgetMetric;
  total_regular_points: PointBudgetMetric;
  ascendancy_points: PointBudgetMetric;
  jewel_sockets: PointBudgetMetric;
}

/** One notable / keystone / jewel socket / ascendancy node allocated in a given weapon-set scope by a peer majority. */
export interface WsConsensusNode {
  node_id: number;
  name: string;
  kind: PassiveConsensusNodeKind;
  /** Peers allocating this node in THIS scope. */
  peer_count: number;
  peer_total: number;
  peer_share_pct: number;
  /** Scopes in which you allocate this node (empty when you do not have it). */
  your_scopes: PassiveWsScope[];
}

export interface WsPassiveConsensus {
  global: WsConsensusNode[];
  ws1: WsConsensusNode[];
  ws2: WsConsensusNode[];
  ws3: WsConsensusNode[];
}

/** Node both you and a peer consensus allocate, but on a different weapon-set scope (e.g. you: ws3, peers: global). */
export interface WeaponSetPassiveMismatch {
  node_id: number;
  name: string;
  kind: PassiveConsensusNodeKind;
  your_scope: PassiveWsScope;
  your_scopes: PassiveWsScope[];
  peer_typical_scope: PassiveWsScope;
  peer_scope_share_pct: number;
  peer_count_with_scope: number;
  peers_with_node: number;
  peer_total: number;
  scope_counts: Partial<Record<PassiveWsScope, number>>;
  peer_labels_with_scope: string[];
  stats: string[];
}

export interface PassiveConsensusResult {
  missing_consensus_nodes: MissingConsensusNode[];
  unique_to_you_nodes: UniqueToYouNode[];
  consensus_core_targets: ConsensusCoreTarget[];
  point_budget_comparison: PointBudgetComparison;
}

export type WeaponSetBinding =
  | "WS1"
  | "WS2"
  | "WS3"
  | "WS1+WS2"
  | "WS1+WS3"
  | "WS2+WS3"
  | "all";

export interface MissingConsensusSkill {
  skill: string;
  peer_count: number;
  peer_total: number;
  peer_share_pct: number;
  peer_labels: string[];
  typical_weapon_set: WeaponSetBinding;
  weapon_set_counts: Partial<Record<WeaponSetBinding, number>>;
  common_supports: Array<{ name: string; peer_share_pct: number }>;
}

export interface WeaponSetBindingMismatch {
  skill: string;
  your_binding: WeaponSetBinding;
  peer_typical_binding: WeaponSetBinding;
  peer_binding_share_pct: number;
  peer_count_with_binding: number;
  peers_running_skill: number;
  peer_labels_with_binding: string[];
  weapon_set_counts: Partial<Record<WeaponSetBinding, number>>;
}

export interface MissingConsensusSupport {
  name: string;
  peer_count: number;
  peers_running_skill: number;
  peer_share_pct: number;
  peer_labels: string[];
}

export interface UniqueToYouSupport {
  name: string;
  peer_count: number;
  peers_running_skill: number;
  peer_share_pct: number;
}

export interface SkillSupportDiff {
  skill: string;
  is_main_skill: boolean;
  peers_running_skill: number;
  your_supports: string[];
  missing_consensus_supports: MissingConsensusSupport[];
  unique_to_you_supports: UniqueToYouSupport[];
}

export interface SkillGemDiffResult {
  missing_consensus_skills: MissingConsensusSkill[];
  weapon_set_binding_mismatches: WeaponSetBindingMismatch[];
  support_diffs_by_skill: SkillSupportDiff[];
}

export type PeerDiffStatKey =
  | "Life"
  | "ES"
  | "Armour"
  | "Evasion"
  | "PhysMaxHit"
  | "TotalEHP"
  | "CombinedDPS"
  | "CritChance"
  | "CritMultiplier"
  | "Spirit"
  | "Rarity";

export interface StatGapEntry {
  stat: PeerDiffStatKey;
  yours: number;
  peer_median: number;
  peer_p75: number;
  delta_vs_median: number;
  pct_vs_median: number | null;
  sample_count: number;
}

export interface YourSlotItemSummary {
  name: string;
  base: string;
  rarity: string;
  runes?: string[];
  socket_bound_runes?: string[];
  replaceable_sockets?: number;
  mod_themes: string[];
}

export interface PeerSlotItemConsensus {
  label: string;
  rarity: string;
  is_unique: boolean;
  peer_count: number;
  peer_total: number;
  peer_share_pct: number;
}

export interface PeerSlotModThemeConsensus {
  theme: string;
  peer_count: number;
  peer_total: number;
  peer_share_pct: number;
  your_has_theme: boolean;
}

export interface PeerSlotModConsensus {
  template: string;
  peer_count: number;
  peer_total: number;
  peer_share_pct: number;
  median_value?: number;
  your_has_mod: boolean;
}

export interface PeerSlotRuneConsensus {
  rune: string;
  peer_count: number;
  peer_total: number;
  peer_share_pct: number;
}

export interface PeerSlotSocketBoundRune {
  rune: string;
  peer_count: number;
  peer_share_pct: number;
}

export interface PeerSlotEnchantConsensus {
  template: string;
  peer_count: number;
  peer_total: number;
  peer_share_pct: number;
  your_has_enchant: boolean;
  corrupted_share_pct: number;
}

export type DefenceBaseArchetype =
  | "armour"
  | "evasion"
  | "es"
  | "armour_evasion"
  | "armour_es"
  | "evasion_es"
  | "tri_defence";

export interface PeerSlotBaseDefenceConsensus {
  archetype: DefenceBaseArchetype;
  peer_count: number;
  peer_share_pct: number;
}

export interface GearSlotConsensus {
  slot: string;
  your_items: YourSlotItemSummary[];
  top_items: PeerSlotItemConsensus[];
  dominant_mod_themes: PeerSlotModThemeConsensus[];
  top_mods?: PeerSlotModConsensus[];
  top_enchants?: PeerSlotEnchantConsensus[];
  top_runes?: PeerSlotRuneConsensus[];
  peer_socket_bound_runes?: PeerSlotSocketBoundRune[];
  peer_base_defences?: PeerSlotBaseDefenceConsensus[];
}

export interface PrioritizedActionItem {
  priority: "high" | "medium" | "low";
  category: "tree" | "gems" | "gear" | "defence";
  summary: string;
  details: string;
}

export interface PeerDiffResult {
  my_build_summary: {
    class_name: string;
    ascendancy: string;
    level: number;
    main_skill: string | null;
    bonded_active: boolean;
    bonded_mods_suppressed: boolean;
  };
  peers_analyzed: PeerBuildSummary[];
  failed_peers: FailedPeerEntry[];
  /** Peers that loaded fine but failed `require_uniques` / `min_crit_chance`; excluded from every consensus. */
  filtered_out_peers: FilteredOutPeerEntry[];
  /** Present only when `require_uniques` and/or `min_crit_chance` was requested. */
  peer_filter?: PeerFilterSummary;
  /** Compact per-peer overview table (same order as `peers_analyzed`). */
  peer_summaries: PeerOverviewSummary[];
  /** Same compact overview for your own build, for side-by-side comparison. */
  my_build_overview: PeerOverviewSummary;
  consensus_threshold_pct: number;
  consensus_min_peers: number;
  passive_consensus: PassiveConsensusResult;
  /** Weapon-set-scoped passive consensus (capped per scope; see `ws_passive_consensus_totals` for uncapped counts). */
  ws_passive_consensus: WsPassiveConsensus;
  ws_passive_consensus_totals: PeerWsPassiveCounts;
  weapon_set_passive_mismatches: WeaponSetPassiveMismatch[];
  skill_gem_diff: SkillGemDiffResult;
  stat_gaps: Record<PeerDiffStatKey, StatGapEntry>;
  gear_consensus: GearSlotConsensus[];
  prioritized_plan: PrioritizedActionItem[];
}

// ---------------------------------------------------------------------------
// Constants & Helpers
// ---------------------------------------------------------------------------

const DEFAULT_CONSENSUS_THRESHOLD_PCT = 50;
const UNIQUE_TO_YOU_MAX_PEER_SHARE_PCT = 20;
const WS_CONSENSUS_CAP_PER_SCOPE = 15;
const WS_MISMATCH_CAP = 20;

const PASSIVE_WS_SCOPES: readonly PassiveWsScope[] = ["global", "ws1", "ws2", "ws3"];

const KIND_PRIORITY: Record<PassiveConsensusNodeKind, number> = {
  keystone: 0,
  jewel_socket: 1,
  ascendancy: 2,
  notable: 3,
};

const WS_SCOPE_ORDER: Record<PassiveWsScope, number> = {
  global: 0,
  ws1: 1,
  ws2: 2,
  ws3: 3,
};

const CANONICAL_GEAR_SLOTS: readonly string[] = [
  "Weapon 1",
  "Weapon 2",
  "Weapon 1 Swap",
  "Weapon 2 Swap",
  "Helmet",
  "Body Armour",
  "Gloves",
  "Boots",
  "Amulet",
  "Ring 1",
  "Ring 2",
  "Belt",
  "Jewels",
  "Flasks",
];

const REMOVED_SUPPORTS_LOWER = new Set(POE2_REMOVED_SUPPORTS_1_0.map((n) => n.toLowerCase()));

const GEAR_MOD_THEMES: ReadonlyArray<{ theme: string; re: RegExp }> = [
  { theme: "Vampiric Sand Disks", re: /\bvampiric\s+sand\s+disks?\b|\bsand\s+disks?\b/i },
  { theme: "Runic Ward", re: /\brunic\s+ward\b|\bward\b/i },
  { theme: "Skill Effect Duration", re: /\bskill\s+effect\s+duration\b|\bduration\s+of\s+.*skills?\b/i },
  { theme: "Armour applies to Elemental", re: /\barmour\b.*\b(?:also\s+)?applies\s+to\s+elemental\b/i },
  { theme: "+Level of Melee Skills", re: /\+\s*\d+\s+to\s+level\s+of\s+all\s+melee\s+skills\b/i },
  { theme: "+Level of Attack Skills", re: /\+\s*\d+\s+to\s+level\s+of\s+all\s+attack\s+skills\b/i },
  { theme: "+Level of Projectile Skills", re: /\+\s*\d+\s+to\s+level\s+of\s+all\s+projectile\s+skills\b/i },
  {
    theme: "+Level of Spell Skills",
    re: /\+\s*\d+\s+to\s+level\s+of\s+all\s+(?:spell|fire|cold|lightning|chaos|physical|minion|all)\s+skills\b/i,
  },
  { theme: "Critical Hit Chance", re: /\bcritical\s+hit\s+chance\b|\bcrit\s+chance\b/i },
  { theme: "Critical Damage Bonus", re: /\bcritical\s+damage\s+bonus\b|\bcritical\s+strike\s+multiplier\b/i },
  { theme: "Movement Speed", re: /\bmovement\s+speed\b/i },
  { theme: "Attack Speed", re: /\battack\s+speed\b/i },
  { theme: "Cast Speed", re: /\bcast\s+speed\b/i },
  { theme: "Spirit", re: /\+\s*\d+\s+to\s+spirit\b|\b\d+%\s+increased\s+spirit\b/i },
  { theme: "Life", re: /\bmaximum\s+life\b/i },
  { theme: "Energy Shield", re: /\benergy\s+shield\b/i },
  { theme: "Armour", re: /\barmour\b/i },
  { theme: "Evasion", re: /\bevasion\b/i },
  { theme: "Deflection", re: /\bdeflect/i },
  { theme: "Block Chance", re: /\bchance\s+to\s+block\b|\bblock\s+chance\b/i },
  { theme: "Item Rarity", re: /\brarity\s+of\s+items\s+found\b/i },
  { theme: "Chaos Resistance", re: /\bchaos\s+resistance\b/i },
  {
    theme: "Elemental Resistances",
    re: /\b(?:fire|cold|lightning|all\s+elemental)\s+resistance\b/i,
  },
  {
    theme: "Attributes",
    re: /\+\s*\d+\s+to\s+(?:strength|dexterity|intelligence|all\s+attributes)\b|\b\d+%\s+increased\s+(?:strength|dexterity|intelligence|attributes)\b/i,
  },
  {
    theme: "Flat Added Physical Damage to Attacks",
    re: /\badds\s+(?:\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)|\d+(?:\.\d+)?)\s+to\s+(?:\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)|\d+(?:\.\d+)?)\s+physical\s+damage\s+to\s+attacks\b/i,
  },
  {
    theme: "Flat Added Elemental Damage to Attacks",
    re: /\badds\s+(?:\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)|\d+(?:\.\d+)?)\s+to\s+(?:\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)|\d+(?:\.\d+)?)\s+(?:fire|cold|lightning)\s+damage\s+to\s+attacks\b/i,
  },
  {
    theme: "Chill / Freeze Immunity",
    re: /\b(?:cannot\s+be\s+(?:chilled|frozen)|immune\s+to\s+(?:chill|freeze)|unaffected\s+by\s+chill|chill\s+immunity|freeze\s+immunity)\b/i,
  },
  { theme: "Physical Damage", re: /\bphysical\s+damage\b/i },
  { theme: "Elemental Damage", re: /\b(?:fire|cold|lightning|elemental)\s+damage\b/i },
  { theme: "Chaos Damage", re: /\bchaos\s+damage\b/i },
  { theme: "Extra Damage", re: /\bgain\s+(?:\(\d+-\d+\)|\d+)%\s+of\s+damage\s+as\s+extra\b/i },
  { theme: "Life Recovery / Leech", re: /\blife\s+regeneration\b|\bregenerate\b.*\blife\b|\bleech\b.*\blife\b|\blife\s+on\s+(?:kill|hit)\b/i },
  { theme: "Mana Recovery / Cost", re: /\bmana\s+regeneration\b|\bmana\s+on\s+(?:kill|hit)\b|\bmana\s+leech\b|\bmana\s+cost\b/i },
  { theme: "Cooldown Recovery", re: /\bcooldown\s+recovery\b/i },
  { theme: "Area of Effect", re: /\barea\s+of\s+effect\b/i },
  { theme: "Accuracy", re: /\baccuracy\b/i },
  { theme: "Rage", re: /\brage\b/i },
];

function round1(n: number): number {
  const r = Math.round(n * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
}

function round2(n: number): number {
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

function pctShare(count: number, total: number): number {
  if (total <= 0) return 0;
  return round1((count / total) * 100);
}

function computeQuantile(values: ReadonlyArray<number>, q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return round2(sorted[0]!);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const frac = pos - lo;
  return round2(sorted[lo]! + (sorted[hi]! - sorted[lo]!) * frac);
}

function normalizeThresholdPct(raw?: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_CONSENSUS_THRESHOLD_PCT;
  return Math.max(1, Math.min(100, raw));
}

function computeConsensusMinPeers(peerTotal: number, thresholdPct: number): number {
  if (peerTotal <= 1) return 1;
  const fromPct = Math.ceil((thresholdPct / 100) * peerTotal);
  return Math.min(peerTotal, Math.max(2, fromPct));
}

function meetsConsensus(count: number, total: number, thresholdPct: number): boolean {
  if (total <= 0 || count <= 0) return false;
  const minPeers = computeConsensusMinPeers(total, thresholdPct);
  return count >= minPeers && (count / total) * 100 >= thresholdPct - 1e-9;
}

function normalizeKey(s: string): string {
  return s.trim().replace(/\s+/g, " ").toLowerCase();
}

function makeInputPreview(raw: string): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  return clean.length <= 80 ? clean : `${clean.slice(0, 77)}...`;
}

function inferPeerLabel(entry: PeerBuildInputEntry, index: number): string {
  if (typeof entry !== "string" && entry.label?.trim()) {
    return entry.label.trim();
  }
  const raw = typeof entry === "string" ? entry.trim() : "code_or_xml" in entry ? entry.code_or_xml.trim() : "";
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      const segs = u.pathname.split("/").filter(Boolean);
      const tail = segs[segs.length - 1];
      return tail ? `${u.hostname}/${tail}` : u.hostname;
    } catch {
      // fall through
    }
  }
  if (raw.length > 0 && raw.length <= 260 && !raw.includes("\n") && /[\\/]|\.(?:xml|pob)$/i.test(raw)) {
    const base = basename(raw.replace(/^@/, ""));
    if (base) return base;
  }
  return `Peer #${index + 1}`;
}

function assertLocalFileAllowedIfPath(raw: string, allowLocalFiles: boolean): void {
  if (allowLocalFiles) return;
  const s = raw.trim();
  if (!s || s.includes("\n") || s.length > 512) return;
  if (s.startsWith("<") || s.startsWith("{") || s.startsWith("[")) return;
  if (/^https?:\/\//i.test(s)) return;
  if (/^[A-Za-z0-9_-]{6,24}$/.test(s)) return;
  const candidate = s.startsWith("@") ? s.slice(1).trim() : s;
  const looksLikePath =
    s.startsWith("@") ||
    /^[a-zA-Z]:[\\/]/.test(candidate) ||
    /^\\\\/.test(candidate) ||
    /^\.{0,2}[\\/]/.test(candidate) ||
    /\.(?:xml|pob|txt|json)$/i.test(candidate);
  if (looksLikePath || (candidate.length > 0 && existsSync(candidate))) {
    throw new Error(
      "Local file access is disabled (allowLocalFiles is false). Pass raw XML, a PoB2 export code, or a supported share URL instead.",
    );
  }
}

async function resolveBuildInput(
  raw: string | ParsedPobBuild,
  opts: { allowLocalFiles: boolean; fetchImpl?: ImportOptions["fetchImpl"]; cacheDir?: ImportOptions["cacheDir"] },
): Promise<ParsedPobBuild> {
  if (typeof raw !== "string") return raw;
  assertLocalFileAllowedIfPath(raw, opts.allowLocalFiles);
  const imported = await importBuild(raw, {
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    ...(opts.cacheDir ? { cacheDir: opts.cacheDir } : {}),
  });
  return parsePobBuild(imported.xml);
}

// ---------------------------------------------------------------------------
// Passive Tree Consensus
// ---------------------------------------------------------------------------

interface ExtractedTreeAllocation {
  globalIds: Set<number>;
  ws1Ids: Set<number>;
  ws2Ids: Set<number>;
  ws3Ids: Set<number>;
  allIds: Set<number>;
  scopeById: Map<number, PassiveWsScope>;
  /** Every scope a node is allocated in (a node may sit on several weapon sets at once). */
  scopesById: Map<number, Set<PassiveWsScope>>;
  regularGlobalCount: number;
  regularWs1Count: number;
  regularWs2Count: number;
  regularWs3Count: number;
  ascendancyCount: number;
  jewelSocketCount: number;
}

function classifyConsensusNodeKind(node: BundledTreeNode | undefined, classStartSet: ReadonlySet<number>, id: number): PassiveConsensusNodeKind | null {
  if (!node) return null;
  if (classStartSet.has(id)) return null;
  if (node.q || node.as) return null;
  if (node.k === "keystone") return "keystone";
  if (node.k === "jewel" || node.js) return "jewel_socket";
  if (node.k === "ascendancy") {
    // Include meaningful ascendancy notables/master choices/free ascendancies; skip small ascendancy travel nodes.
    return node.nb || node.mc || node.fa ? "ascendancy" : null;
  }
  if (node.k === "notable") return "notable";
  return null;
}

function isFreeOrStartNode(node: BundledTreeNode | undefined, classStartSet: ReadonlySet<number>, id: number): boolean {
  if (classStartSet.has(id)) return true;
  if (!node) return false;
  return Boolean(node.as || node.fa || node.mc || node.q);
}

function extractTreeAllocation(
  build: ParsedPobBuild,
  nodesById: Record<string, BundledTreeNode>,
  classStartSet: ReadonlySet<number>,
): ExtractedTreeAllocation {
  const ws1Ids = new Set<number>((build.weaponSet1NodeIds ?? []).filter((n) => Number.isInteger(n) && n > 0));
  const ws2Ids = new Set<number>((build.weaponSet2NodeIds ?? []).filter((n) => Number.isInteger(n) && n > 0));
  const ws3Ids = new Set<number>((build.weaponSet3NodeIds ?? []).filter((n) => Number.isInteger(n) && n > 0));
  const wsUnion = new Set<number>([...ws1Ids, ...ws2Ids, ...ws3Ids]);

  const globalIds = new Set<number>();
  for (const id of build.passiveNodeIds) {
    if (Number.isInteger(id) && id > 0 && !wsUnion.has(id)) {
      globalIds.add(id);
    }
  }

  const allIds = new Set<number>([...globalIds, ...ws1Ids, ...ws2Ids, ...ws3Ids]);
  const scopeById = new Map<number, PassiveWsScope>();
  for (const id of globalIds) scopeById.set(id, "global");
  for (const id of ws1Ids) scopeById.set(id, "ws1");
  for (const id of ws2Ids) scopeById.set(id, "ws2");
  for (const id of ws3Ids) scopeById.set(id, "ws3");
  const scopesById = new Map<number, Set<PassiveWsScope>>();
  const addScope = (id: number, scope: PassiveWsScope) => {
    let set = scopesById.get(id);
    if (!set) {
      set = new Set();
      scopesById.set(id, set);
    }
    set.add(scope);
  };
  for (const id of globalIds) addScope(id, "global");
  for (const id of ws1Ids) addScope(id, "ws1");
  for (const id of ws2Ids) addScope(id, "ws2");
  for (const id of ws3Ids) addScope(id, "ws3");

  let regularGlobalCount = 0;
  let regularWs1Count = 0;
  let regularWs2Count = 0;
  let regularWs3Count = 0;
  let ascendancyCount = 0;
  let jewelSocketCount = 0;

  for (const id of allIds) {
    const node = nodesById[String(id)];
    if (node && (node.k === "jewel" || node.js)) {
      jewelSocketCount++;
    }
    if (isFreeOrStartNode(node, classStartSet, id)) continue;
    if (node?.k === "ascendancy") {
      ascendancyCount++;
      continue;
    }
    const scope = scopeById.get(id) ?? "global";
    if (scope === "ws1") regularWs1Count++;
    else if (scope === "ws2") regularWs2Count++;
    else if (scope === "ws3") regularWs3Count++;
    else regularGlobalCount++;
  }

  return {
    globalIds,
    ws1Ids,
    ws2Ids,
    ws3Ids,
    allIds,
    scopeById,
    scopesById,
    regularGlobalCount,
    regularWs1Count,
    regularWs2Count,
    regularWs3Count,
    ascendancyCount,
    jewelSocketCount,
  };
}

function makeBudgetMetric(yours: number, peerValues: ReadonlyArray<number>): PointBudgetMetric {
  const peer_median = computeQuantile(peerValues, 0.5);
  return {
    yours,
    peer_median,
    delta_vs_median: round2(yours - peer_median),
  };
}

interface PassiveComputation {
  passive: PassiveConsensusResult;
  ws_passive_consensus: WsPassiveConsensus;
  ws_passive_consensus_totals: PeerWsPassiveCounts;
  weapon_set_passive_mismatches: WeaponSetPassiveMismatch[];
  /** Regular (non-free, non-ascendancy) allocated point counts per scope for your build, and for each peer in input order. */
  myWsCounts: PeerWsPassiveCounts;
  peerWsCounts: PeerWsPassiveCounts[];
}

function wsCountsOf(alloc: ExtractedTreeAllocation): PeerWsPassiveCounts {
  return {
    global: alloc.regularGlobalCount,
    ws1: alloc.regularWs1Count,
    ws2: alloc.regularWs2Count,
    ws3: alloc.regularWs3Count,
  };
}

function computePassiveConsensus(
  myBuild: ParsedPobBuild,
  peers: ReadonlyArray<{ label: string; build: ParsedPobBuild }>,
  thresholdPct: number,
  dataPath?: string,
): PassiveComputation {
  const { raw: pack } = resolveTreePack({ dataPath });
  const nodesById = pack.nodes ?? {};
  const classStartSet = new Set<number>(pack.classStartIds ?? []);
  const peerTotal = peers.length;

  const myAlloc = extractTreeAllocation(myBuild, nodesById, classStartSet);
  const peerAllocs = peers.map((p) => ({
    label: p.label,
    build: p.build,
    alloc: extractTreeAllocation(p.build, nodesById, classStartSet),
  }));

  // Collect all relevant node IDs (Keystones, Jewel Sockets, Ascendancy notables, Notables)
  const relevantIds = new Set<number>();
  for (const id of myAlloc.allIds) {
    if (classifyConsensusNodeKind(nodesById[String(id)], classStartSet, id) !== null) {
      relevantIds.add(id);
    }
  }
  for (const p of peerAllocs) {
    for (const id of p.alloc.allIds) {
      if (classifyConsensusNodeKind(nodesById[String(id)], classStartSet, id) !== null) {
        relevantIds.add(id);
      }
    }
  }

  // Batch-resolve node names & stats in myBuild's class/ascendancy context
  const resolvedMap: Record<number, ResolvedTreeNodeLookup> =
    relevantIds.size > 0
      ? lookupTreeNodesById([...relevantIds], { dataPath, build: myBuild }).nodes
      : {};

  // Aggregate peer ownership & WS scope counts per relevant node
  interface NodePeerStats {
    node_id: number;
    name: string;
    kind: PassiveConsensusNodeKind;
    stats: string[];
    peer_labels: string[];
    scopeCounts: Map<PassiveWsScope, number>;
    scopeLabels: Map<PassiveWsScope, string[]>;
  }

  const peerStatsByNode = new Map<number, NodePeerStats>();
  for (const id of relevantIds) {
    const rawNode = nodesById[String(id)];
    const kind = classifyConsensusNodeKind(rawNode, classStartSet, id);
    if (!kind) continue;
    const resolved = resolvedMap[id];
    const entry: NodePeerStats = {
      node_id: id,
      name: resolved?.name ?? rawNode?.n ?? `Node #${id}`,
      kind,
      stats: resolved?.stats ?? rawNode?.s ?? [],
      peer_labels: [],
      scopeCounts: new Map(),
      scopeLabels: new Map(),
    };
    for (const p of peerAllocs) {
      if (!p.alloc.allIds.has(id)) continue;
      entry.peer_labels.push(p.label);
      const scopes = p.alloc.scopesById.get(id) ?? new Set<PassiveWsScope>(["global"]);
      for (const scope of scopes) {
        entry.scopeCounts.set(scope, (entry.scopeCounts.get(scope) ?? 0) + 1);
        const labelsForScope = entry.scopeLabels.get(scope) ?? [];
        labelsForScope.push(p.label);
        entry.scopeLabels.set(scope, labelsForScope);
      }
    }
    peerStatsByNode.set(id, entry);
  }

  const missing_consensus_nodes: MissingConsensusNode[] = [];
  const unique_to_you_nodes: UniqueToYouNode[] = [];
  const consensus_core_targets: ConsensusCoreTarget[] = [];
  const wsLists: Record<PassiveWsScope, WsConsensusNode[]> = { global: [], ws1: [], ws2: [], ws3: [] };
  const weapon_set_passive_mismatches: WeaponSetPassiveMismatch[] = [];

  for (const entry of peerStatsByNode.values()) {
    const peerCount = entry.peer_labels.length;
    const sharePct = pctShare(peerCount, peerTotal);
    const isConsensus = meetsConsensus(peerCount, peerTotal, thresholdPct);
    const youHave = myAlloc.allIds.has(entry.node_id);
    const yourScopes = PASSIVE_WS_SCOPES.filter((s) => myAlloc.scopesById.get(entry.node_id)?.has(s));

    // Per-scope consensus lists (uncapped here; capped after sorting).
    for (const scope of PASSIVE_WS_SCOPES) {
      const scopeCount = entry.scopeCounts.get(scope) ?? 0;
      if (!meetsConsensus(scopeCount, peerTotal, thresholdPct)) continue;
      wsLists[scope].push({
        node_id: entry.node_id,
        name: entry.name,
        kind: entry.kind,
        peer_count: scopeCount,
        peer_total: peerTotal,
        peer_share_pct: pctShare(scopeCount, peerTotal),
        your_scopes: yourScopes,
      });
    }

    // Weapon-set scope mismatch: both you and the peer consensus allocate it, but on a different scope.
    if (youHave && isConsensus) {
      const scopeRanking = [...entry.scopeCounts.entries()].sort(
        (a, b) => b[1] - a[1] || WS_SCOPE_ORDER[a[0]] - WS_SCOPE_ORDER[b[0]],
      );
      const [typicalScope, typicalCount] = scopeRanking[0] ?? ["global" as PassiveWsScope, 0];
      const typicalHasConsensus = meetsConsensus(typicalCount, peerCount, thresholdPct);
      const youMatchAConsensusScope = yourScopes.some((s) =>
        meetsConsensus(entry.scopeCounts.get(s) ?? 0, peerCount, thresholdPct),
      );
      if (typicalHasConsensus && !youMatchAConsensusScope && yourScopes.length > 0) {
        const scope_counts: Partial<Record<PassiveWsScope, number>> = {};
        for (const [s, c] of scopeRanking) scope_counts[s] = c;
        weapon_set_passive_mismatches.push({
          node_id: entry.node_id,
          name: entry.name,
          kind: entry.kind,
          your_scope: yourScopes[0]!,
          your_scopes: yourScopes,
          peer_typical_scope: typicalScope,
          peer_scope_share_pct: pctShare(typicalCount, peerCount),
          peer_count_with_scope: typicalCount,
          peers_with_node: peerCount,
          peer_total: peerTotal,
          scope_counts,
          peer_labels_with_scope: entry.scopeLabels.get(typicalScope) ?? [],
          stats: entry.stats.slice(0, 3),
        });
      }
    }

    if (isConsensus) {
      consensus_core_targets.push({
        node_id: entry.node_id,
        name: entry.name,
        kind: entry.kind,
        peer_share_pct: sharePct,
      });
    }

    if (isConsensus && !youHave) {
      const ws_scopes = [...entry.scopeCounts.entries()]
        .sort((a, b) => b[1] - a[1] || WS_SCOPE_ORDER[a[0]] - WS_SCOPE_ORDER[b[0]])
        .map(([scope]) => scope);
      missing_consensus_nodes.push({
        node_id: entry.node_id,
        name: entry.name,
        kind: entry.kind,
        peer_count: peerCount,
        peer_total: peerTotal,
        peer_share_pct: sharePct,
        peer_labels: entry.peer_labels,
        stats: entry.stats,
        ws_scopes,
      });
    }

    if (youHave && sharePct < UNIQUE_TO_YOU_MAX_PEER_SHARE_PCT) {
      unique_to_you_nodes.push({
        node_id: entry.node_id,
        name: entry.name,
        kind: entry.kind,
        peer_count: peerCount,
        peer_share_pct: sharePct,
        stats: entry.stats,
      });
    }
  }

  missing_consensus_nodes.sort(
    (a, b) =>
      b.peer_share_pct - a.peer_share_pct ||
      KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind] ||
      a.node_id - b.node_id,
  );

  consensus_core_targets.sort(
    (a, b) =>
      b.peer_share_pct - a.peer_share_pct ||
      KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind] ||
      a.node_id - b.node_id,
  );

  unique_to_you_nodes.sort(
    (a, b) =>
      a.peer_share_pct - b.peer_share_pct ||
      KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind] ||
      a.node_id - b.node_id,
  );

  const wsNodeSort = (a: WsConsensusNode, b: WsConsensusNode) =>
    b.peer_share_pct - a.peer_share_pct ||
    KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind] ||
    a.node_id - b.node_id;
  for (const scope of PASSIVE_WS_SCOPES) wsLists[scope].sort(wsNodeSort);
  weapon_set_passive_mismatches.sort(
    (a, b) =>
      b.peer_scope_share_pct - a.peer_scope_share_pct ||
      KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind] ||
      a.node_id - b.node_id,
  );

  const point_budget_comparison: PointBudgetComparison = {
    global_points: makeBudgetMetric(
      myAlloc.regularGlobalCount,
      peerAllocs.map((p) => p.alloc.regularGlobalCount),
    ),
    ws1_points: makeBudgetMetric(
      myAlloc.regularWs1Count,
      peerAllocs.map((p) => p.alloc.regularWs1Count),
    ),
    ws2_points: makeBudgetMetric(
      myAlloc.regularWs2Count,
      peerAllocs.map((p) => p.alloc.regularWs2Count),
    ),
    ws3_points: makeBudgetMetric(
      myAlloc.regularWs3Count,
      peerAllocs.map((p) => p.alloc.regularWs3Count),
    ),
    total_regular_points: makeBudgetMetric(
      myAlloc.regularGlobalCount + myAlloc.regularWs1Count + myAlloc.regularWs2Count + myAlloc.regularWs3Count,
      peerAllocs.map(
        (p) =>
          p.alloc.regularGlobalCount +
          p.alloc.regularWs1Count +
          p.alloc.regularWs2Count +
          p.alloc.regularWs3Count,
      ),
    ),
    ascendancy_points: makeBudgetMetric(
      myAlloc.ascendancyCount,
      peerAllocs.map((p) => p.alloc.ascendancyCount),
    ),
    jewel_sockets: makeBudgetMetric(
      myAlloc.jewelSocketCount,
      peerAllocs.map((p) => p.alloc.jewelSocketCount),
    ),
  };

  return {
    passive: {
      missing_consensus_nodes,
      unique_to_you_nodes,
      consensus_core_targets,
      point_budget_comparison,
    },
    ws_passive_consensus: {
      global: wsLists.global.slice(0, WS_CONSENSUS_CAP_PER_SCOPE),
      ws1: wsLists.ws1.slice(0, WS_CONSENSUS_CAP_PER_SCOPE),
      ws2: wsLists.ws2.slice(0, WS_CONSENSUS_CAP_PER_SCOPE),
      ws3: wsLists.ws3.slice(0, WS_CONSENSUS_CAP_PER_SCOPE),
    },
    ws_passive_consensus_totals: {
      global: wsLists.global.length,
      ws1: wsLists.ws1.length,
      ws2: wsLists.ws2.length,
      ws3: wsLists.ws3.length,
    },
    weapon_set_passive_mismatches: weapon_set_passive_mismatches.slice(0, WS_MISMATCH_CAP),
    myWsCounts: wsCountsOf(myAlloc),
    peerWsCounts: peerAllocs.map((p) => wsCountsOf(p.alloc)),
  };
}

// ---------------------------------------------------------------------------
// Skill Gem & Weapon-Set Binding Diff
// ---------------------------------------------------------------------------

interface ExtractedSkillUsage {
  name: string;
  binding: WeaponSetBinding;
  supports: Map<string, string>; // normalized -> display name
}

function buildHasWeaponSet3(build: ParsedPobBuild): boolean {
  if (build.activeWeaponSet === 3) return true;
  if ((build.weaponSet3NodeIds?.length ?? 0) > 0) return true;
  if (build.passiveNodeIds.includes(MANIFOLD_MASTER_NODE_ID)) return true;
  if (build.skillGroups.some((g) => g.enabled && (g.weaponSets?.includes(3) ?? false))) return true;
  if (build.items.some((i) => /\bSet 3$/i.test(i.slot))) return true;
  return false;
}

function normalizeWeaponSetBinding(
  sets: ReadonlySet<1 | 2 | 3> | undefined,
  hasAllGroup: boolean,
  hasWs3: boolean,
): WeaponSetBinding {
  if (hasAllGroup || !sets || sets.size === 0) return "all";
  const sorted = [...sets].sort((a, b) => a - b);
  if (sorted.length === 3) return "all";
  if (sorted.length === 2) {
    if (sorted[0] === 1 && sorted[1] === 2) {
      return hasWs3 ? "WS1+WS2" : "all";
    }
    if (sorted[0] === 1 && sorted[1] === 3) return "WS1+WS3";
    return "WS2+WS3";
  }
  return sorted[0] === 1 ? "WS1" : sorted[0] === 2 ? "WS2" : "WS3";
}

function isDefaultPlaceholderSkillGroup(group: PobSkillGroup): boolean {
  if (/^Default Attack$/i.test((group.source ?? "").trim())) return true;
  const enabledActives = group.gems.filter((g) => g.enabled && !g.isSupport);
  if (enabledActives.length === 0) return true;
  if (enabledActives.every((g) => /^Default Attack$/i.test(g.name.trim()))) return true;
  return false;
}

function extractSkillUsages(build: ParsedPobBuild): Map<string, ExtractedSkillUsage> {
  const hasWs3 = buildHasWeaponSet3(build);
  const acc = new Map<
    string,
    {
      name: string;
      sets: Set<1 | 2 | 3>;
      hasAll: boolean;
      supports: Map<string, string>;
    }
  >();

  for (const group of build.skillGroups) {
    if (!group.enabled) continue;
    if (isDefaultPlaceholderSkillGroup(group)) continue;

    const activeGems = group.gems.filter(
      (g) => g.enabled && !g.isSupport && !/^Default Attack$/i.test(g.name.trim()),
    );
    if (activeGems.length === 0) continue;

    const supportGems = group.gems.filter((g) => g.enabled && g.isSupport);
    const groupWs = group.weaponSets;
    const isGroupAll =
      !groupWs ||
      groupWs.length === 0 ||
      groupWs.length >= 3 ||
      (group.staleSetFlagOverlap === true && !hasWs3);

    for (const active of activeGems) {
      const key = normalizeKey(active.name);
      if (!key) continue;
      let entry = acc.get(key);
      if (!entry) {
        entry = {
          name: active.name.trim(),
          sets: new Set(),
          hasAll: false,
          supports: new Map(),
        };
        acc.set(key, entry);
      }
      if (isGroupAll) {
        entry.hasAll = true;
      } else {
        for (const ws of groupWs) entry.sets.add(ws);
      }
      for (const sup of supportGems) {
        const supKey = normalizeKey(sup.name);
        if (supKey && !entry.supports.has(supKey)) {
          entry.supports.set(supKey, sup.name.trim());
        }
      }
    }
  }

  const out = new Map<string, ExtractedSkillUsage>();
  for (const [key, entry] of acc) {
    out.set(key, {
      name: entry.name,
      binding: normalizeWeaponSetBinding(entry.sets, entry.hasAll, hasWs3),
      supports: entry.supports,
    });
  }
  return out;
}

const BINDING_SPECIFICITY_ORDER: Record<WeaponSetBinding, number> = {
  WS1: 0,
  WS2: 1,
  WS3: 2,
  "WS1+WS2": 3,
  "WS1+WS3": 4,
  "WS2+WS3": 5,
  all: 6,
};

function computeSkillGemDiff(
  myBuild: ParsedPobBuild,
  peers: ReadonlyArray<{ label: string; build: ParsedPobBuild }>,
  thresholdPct: number,
  mainSkillOverride?: string,
): SkillGemDiffResult {
  const peerTotal = peers.length;
  const mySkills = extractSkillUsages(myBuild);
  const peerSkillMaps = peers.map((p) => ({
    label: p.label,
    skills: extractSkillUsages(p.build),
  }));

  const resolvedMainSkill = (mainSkillOverride?.trim() || myBuild.mainSkill?.trim() || "").trim();
  const resolvedMainSkillKey = resolvedMainSkill ? normalizeKey(resolvedMainSkill) : "";

  // Collect all peer skill keys
  const allPeerSkillKeys = new Map<string, string>(); // key -> display name
  for (const ps of peerSkillMaps) {
    for (const [key, usage] of ps.skills) {
      if (!allPeerSkillKeys.has(key)) allPeerSkillKeys.set(key, usage.name);
    }
  }

  const missing_consensus_skills: MissingConsensusSkill[] = [];
  const weapon_set_binding_mismatches: WeaponSetBindingMismatch[] = [];
  const support_diffs_by_skill: SkillSupportDiff[] = [];

  for (const [skillKey, peerDisplayName] of allPeerSkillKeys) {
    const runners = peerSkillMaps.filter((p) => p.skills.has(skillKey));
    const peerCount = runners.length;
    const sharePct = pctShare(peerCount, peerTotal);

    const bindingCounts = new Map<WeaponSetBinding, { count: number; labels: string[] }>();
    const supportCounts = new Map<string, { name: string; labels: string[] }>();

    for (const runner of runners) {
      const usage = runner.skills.get(skillKey)!;
      const bEntry = bindingCounts.get(usage.binding) ?? { count: 0, labels: [] };
      bEntry.count++;
      bEntry.labels.push(runner.label);
      bindingCounts.set(usage.binding, bEntry);

      for (const [supKey, supName] of usage.supports) {
        const sEntry = supportCounts.get(supKey) ?? { name: supName, labels: [] };
        sEntry.labels.push(runner.label);
        supportCounts.set(supKey, sEntry);
      }
    }

    const sortedBindings = [...bindingCounts.entries()].sort(
      (a, b) =>
        b[1].count - a[1].count ||
        BINDING_SPECIFICITY_ORDER[a[0]] - BINDING_SPECIFICITY_ORDER[b[0]],
    );
    const [typicalBinding, typicalBindingInfo] = sortedBindings[0]!;
    const weapon_set_counts: Partial<Record<WeaponSetBinding, number>> = {};
    for (const [b, info] of sortedBindings) {
      weapon_set_counts[b] = info.count;
    }

    const myUsage = mySkills.get(skillKey);

    // 1. Missing consensus active/Spirit skills
    if (!myUsage && meetsConsensus(peerCount, peerTotal, thresholdPct)) {
      const common_supports = [...supportCounts.values()]
        .filter((s) => !REMOVED_SUPPORTS_LOWER.has(s.name.toLowerCase()))
        .map((s) => ({ name: s.name, peer_share_pct: pctShare(s.labels.length, peerCount) }))
        .filter((s) => s.peer_share_pct >= thresholdPct)
        .sort((a, b) => b.peer_share_pct - a.peer_share_pct || a.name.localeCompare(b.name))
        .slice(0, 6);

      missing_consensus_skills.push({
        skill: peerDisplayName,
        peer_count: peerCount,
        peer_total: peerTotal,
        peer_share_pct: sharePct,
        peer_labels: runners.map((r) => r.label),
        typical_weapon_set: typicalBinding,
        weapon_set_counts,
        common_supports,
      });
      continue;
    }

    if (!myUsage) continue;

    // 2. Shared skill: check weapon-set binding consensus mismatch
    const bindingSharePct = pctShare(typicalBindingInfo.count, peerCount);
    const bindingHasConsensus = meetsConsensus(typicalBindingInfo.count, peerCount, thresholdPct);
    if (bindingHasConsensus && myUsage.binding !== typicalBinding) {
      weapon_set_binding_mismatches.push({
        skill: myUsage.name,
        your_binding: myUsage.binding,
        peer_typical_binding: typicalBinding,
        peer_binding_share_pct: bindingSharePct,
        peer_count_with_binding: typicalBindingInfo.count,
        peers_running_skill: peerCount,
        peer_labels_with_binding: typicalBindingInfo.labels,
        weapon_set_counts,
      });
    }

    // 3. Shared skill: support gem diff
    const missing_consensus_supports: MissingConsensusSupport[] = [];
    for (const [supKey, supInfo] of supportCounts) {
      if (myUsage.supports.has(supKey)) continue;
      if (REMOVED_SUPPORTS_LOWER.has(supKey)) continue;
      if (meetsConsensus(supInfo.labels.length, peerCount, thresholdPct)) {
        missing_consensus_supports.push({
          name: supInfo.name,
          peer_count: supInfo.labels.length,
          peers_running_skill: peerCount,
          peer_share_pct: pctShare(supInfo.labels.length, peerCount),
          peer_labels: supInfo.labels,
        });
      }
    }
    missing_consensus_supports.sort(
      (a, b) => b.peer_share_pct - a.peer_share_pct || a.name.localeCompare(b.name),
    );

    const unique_to_you_supports: UniqueToYouSupport[] = [];
    for (const [supKey, supName] of myUsage.supports) {
      const peerSupCount = supportCounts.get(supKey)?.labels.length ?? 0;
      const peerSupShare = pctShare(peerSupCount, peerCount);
      if (peerSupShare < UNIQUE_TO_YOU_MAX_PEER_SHARE_PCT) {
        unique_to_you_supports.push({
          name: supName,
          peer_count: peerSupCount,
          peers_running_skill: peerCount,
          peer_share_pct: peerSupShare,
        });
      }
    }
    unique_to_you_supports.sort(
      (a, b) => a.peer_share_pct - b.peer_share_pct || a.name.localeCompare(b.name),
    );

    const isMain = Boolean(resolvedMainSkillKey && skillKey === resolvedMainSkillKey);
    if (
      isMain ||
      missing_consensus_supports.length > 0 ||
      unique_to_you_supports.length > 0 ||
      myUsage.supports.size > 0
    ) {
      support_diffs_by_skill.push({
        skill: myUsage.name,
        is_main_skill: isMain,
        peers_running_skill: peerCount,
        your_supports: [...myUsage.supports.values()],
        missing_consensus_supports,
        unique_to_you_supports,
      });
    }
  }

  missing_consensus_skills.sort(
    (a, b) => b.peer_share_pct - a.peer_share_pct || a.skill.localeCompare(b.skill),
  );

  weapon_set_binding_mismatches.sort(
    (a, b) =>
      b.peer_binding_share_pct - a.peer_binding_share_pct ||
      b.peers_running_skill - a.peers_running_skill ||
      a.skill.localeCompare(b.skill),
  );

  support_diffs_by_skill.sort(
    (a, b) =>
      Number(b.is_main_skill) - Number(a.is_main_skill) ||
      b.peers_running_skill - a.peers_running_skill ||
      a.skill.localeCompare(b.skill),
  );

  return {
    missing_consensus_skills,
    weapon_set_binding_mismatches,
    support_diffs_by_skill,
  };
}

// ---------------------------------------------------------------------------
// Stat Gaps
// ---------------------------------------------------------------------------

function extractBuildStatValue(
  build: ParsedPobBuild,
  key: PeerDiffStatKey,
  dataPath?: string,
): { value: number; present: boolean } {
  const s = build.stats ?? {};
  const hasStats = Object.keys(s).length > 0;

  switch (key) {
    case "Life":
      return { value: round2(pickStat(s, "Life")), present: hasStats || "Life" in s };
    case "ES":
      return { value: round2(pickStat(s, "EnergyShield")), present: hasStats || "EnergyShield" in s };
    case "Armour":
      return { value: round2(pickStat(s, "Armour")), present: hasStats || "Armour" in s };
    case "Evasion":
      return { value: round2(pickStat(s, "Evasion")), present: hasStats || "Evasion" in s };
    case "PhysMaxHit":
      return {
        value: round2(pickStat(s, "PhysicalMaximumHitTaken")),
        present: hasStats || "PhysicalMaximumHitTaken" in s,
      };
    case "TotalEHP":
      return { value: round2(pickStat(s, "TotalEHP")), present: hasStats || "TotalEHP" in s };
    case "CombinedDPS": {
      const explicitCombined =
        typeof s.CombinedDPS === "number" && Number.isFinite(s.CombinedDPS) && s.CombinedDPS > 0
          ? s.CombinedDPS
          : 0;
      const val = explicitCombined > 0 ? explicitCombined : extractBuildDps(s).primary_dps;
      return { value: round2(val), present: hasStats || val > 0 };
    }
    case "CritChance": {
      const val = pickPositiveStat(s, "CritChance", "CombinedCritChance", "PreEffectiveCritChance", "EffectiveCritChance");
      return { value: round2(val), present: hasStats || val > 0 };
    }
    case "CritMultiplier": {
      const val = pickPositiveStat(s, "CritMultiplier");
      return { value: round2(val), present: hasStats || val > 0 };
    }
    case "Spirit":
      return { value: round2(pickStat(s, "Spirit")), present: hasStats || "Spirit" in s };
    case "Rarity": {
      const computed = computeBuildItemRarity(build, dataPath ? { dataPath } : undefined).total_rarity_pct;
      const statRarity = pickStat(s, "ItemRarity", "LootRarity");
      const val = computed > 0 ? computed : statRarity;
      return { value: round2(val), present: true };
    }
  }
}

const STAT_GAP_KEYS: readonly PeerDiffStatKey[] = [
  "Life",
  "ES",
  "Armour",
  "Evasion",
  "PhysMaxHit",
  "TotalEHP",
  "CombinedDPS",
  "CritChance",
  "CritMultiplier",
  "Spirit",
  "Rarity",
];

function computeStatGaps(
  myBuild: ParsedPobBuild,
  peers: ReadonlyArray<{ label: string; build: ParsedPobBuild }>,
  dataPath?: string,
): Record<PeerDiffStatKey, StatGapEntry> {
  const out = {} as Record<PeerDiffStatKey, StatGapEntry>;

  for (const stat of STAT_GAP_KEYS) {
    const mine = extractBuildStatValue(myBuild, stat, dataPath).value;
    const samples: number[] = [];
    for (const p of peers) {
      const extracted = extractBuildStatValue(p.build, stat, dataPath);
      if (extracted.present) samples.push(extracted.value);
    }
    const peer_median = computeQuantile(samples, 0.5);
    const peer_p75 = computeQuantile(samples, 0.75);
    const delta_vs_median = round2(mine - peer_median);
    const pct_vs_median =
      peer_median > 0
        ? round1(((mine - peer_median) / peer_median) * 100)
        : mine === 0
          ? 0
          : null;

    out[stat] = {
      stat,
      yours: mine,
      peer_median,
      peer_p75,
      delta_vs_median,
      pct_vs_median,
      sample_count: samples.length,
    };
  }

  return out;
}

// ---------------------------------------------------------------------------
// Gear, Jewels & Flasks Consensus
// ---------------------------------------------------------------------------

interface NormalizedSlotItem {
  name: string;
  base: string;
  rarity: string;
  corrupted: boolean;
  modLines: string[];
  enchantLines: string[];
  baseDefenceArchetype: DefenceBaseArchetype | null;
  runes: string[];
  socketBoundRunes: string[];
  replaceableSockets?: number;
  suppressedBondedCount: number;
}

function mapRawSlotToCanonical(slot: string): string | null {
  const trimmed = slot.trim();
  const lc = trimmed.toLowerCase();
  for (const canonical of CANONICAL_GEAR_SLOTS) {
    if (canonical.toLowerCase() === lc) return canonical;
  }
  if (/^flask\s*\d*$/i.test(trimmed)) return "Flasks";
  if (/^jewel\b/i.test(trimmed)) return "Jewels";
  return null;
}

const NON_MOD_METADATA_RE =
  /^(?:(?:Sockets|Item Level|Quality|Variant|Rarity|Unique ID|Armour|Evasion|Energy Shield|Physical Damage|Elemental Damage|Chaos Damage|Critical Hit Chance|Attacks per Second|Implicits|Rune|Item Class|LevelReq|Crafted|Catalyst|CatalystQuality|Chance to Block|Weapon Range|Reload Time|Talisman Tier|Spirit|Influence|Note|Prefix|Suffix):|Requires\b|Selected\s|Has Alt Variant\b|(?:Corrupted|Twice Corrupted|Mirrored|Unidentified|Fractured Item|Synthesised Item|Split|Desecrated)$)/i;

const MOD_NUMBER_OR_RANGE_RE = /\(\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*\)|(\d+(?:\.\d+)?)/g;

const TOP_MODS_CAP_PER_SLOT = 12;
const TOP_ENCHANTS_CAP_PER_SLOT = 6;
const TOP_RUNES_CAP_PER_SLOT = 6;

const ENCHANT_TAG_RE = /\{enchant\}/i;
const RUNE_ENCHANT_TAG_RE = /\{rune\}|\(rune\)\s*$/i;
const CORRUPTED_RAW_LINE_RE = /^(?:Twice\s+)?Corrupted$/im;
const ARMOUR_DEFENCE_SLOTS = new Set([
  "Helmet",
  "Body Armour",
  "Gloves",
  "Boots",
  "Weapon 2",
  "Weapon 2 Swap",
]);

const HIGH_IMPACT_ENCHANT_RE =
  /\b(?:maximum\s+(?:frenzy|power|endurance)\s+charges?|to\s+level\s+of\b.*\bskills?|critical\s+(?:hit\s+chance|damage\s+bonus|strike\s+multiplier)|(?:attack|cast|movement)\s+speed|to\s+maximum\s+(?:fire|cold|lightning|chaos|all\s+elemental)\s+resistance|additional\s+(?:arrow|projectile)|to\s+spirit|penetrates?|damage\s+as\s+extra|extra\s+(?:fire|cold|lightning|chaos|physical)\s+damage|reservation\s+efficiency|cooldown\s+recovery)\b/i;

function stripPobModTags(line: string): string {
  return line.replace(/<ModRange\b[^>]*\/?>/gi, "").replace(/\{[^}]*\}/g, " ").replace(/\s+/g, " ").trim();
}

function classifyDefenceArchetype(armour: number, evasion: number, es: number): DefenceBaseArchetype | null {
  const hasA = armour > 0;
  const hasE = evasion > 0;
  const hasS = es > 0;
  if (hasA && hasE && hasS) return "tri_defence";
  if (hasA && hasE) return "armour_evasion";
  if (hasA && hasS) return "armour_es";
  if (hasE && hasS) return "evasion_es";
  if (hasA) return "armour";
  if (hasE) return "evasion";
  if (hasS) return "es";
  return null;
}

function resolveBaseDefenceArchetype(
  item: Pick<PobItemSlot, "base" | "raw">,
  dataPath?: string,
): DefenceBaseArchetype | null {
  const baseName = item.base?.trim() ?? "";
  if (baseName) {
    try {
      const entry = loadBasesPack10(dataPath).bases[baseName];
      if (entry?.armour) {
        const arch = classifyDefenceArchetype(
          entry.armour.Armour ?? 0,
          entry.armour.Evasion ?? 0,
          entry.armour.EnergyShield ?? 0,
        );
        if (arch) return arch;
      }
    } catch {
      // Fall back to raw header lines when bases pack is unavailable.
    }
  }
  const raw = item.raw ?? "";
  if (raw) {
    const arm = Number(raw.match(/^Armour:\s*(\d+)/im)?.[1] ?? 0);
    const eva = Number(raw.match(/^Evasion(?:\s+Rating)?:\s*(\d+)/im)?.[1] ?? 0);
    const es = Number(raw.match(/^Energy Shield:\s*(\d+)/im)?.[1] ?? 0);
    return classifyDefenceArchetype(arm, eva, es);
  }
  return null;
}

function extractNonRuneEnchants(
  item: Pick<
    PobItemSlot,
    "raw" | "implicits" | "explicits" | "fracturedMods" | "craftedMods" | "desecratedMods" | "customMods"
  >,
  bondedActive: boolean,
): { enchantLines: string[]; enchantKeys: Set<string>; suppressedBondedCount: number } {
  const candidateLines: string[] = [];
  if (item.raw) {
    for (const rawLine of item.raw.split(/\r?\n/)) {
      candidateLines.push(rawLine);
    }
  }
  for (const line of [
    ...(item.implicits ?? []),
    ...(item.explicits ?? []),
    ...(item.fracturedMods ?? []),
    ...(item.craftedMods ?? []),
    ...(item.desecratedMods ?? []),
    ...(item.customMods ?? []),
  ]) {
    candidateLines.push(line);
  }

  const enchantLines: string[] = [];
  const enchantKeys = new Set<string>();
  let suppressedBondedCount = 0;

  for (const rawLine of candidateLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (!ENCHANT_TAG_RE.test(trimmed)) continue;
    if (RUNE_ENCHANT_TAG_RE.test(trimmed)) continue;
    const stripped = stripPobModTags(trimmed);
    if (!stripped || NON_MOD_METADATA_RE.test(stripped)) continue;
    if (!bondedActive && (isBondedModLine(trimmed) || isBondedModLine(stripped))) {
      suppressedBondedCount++;
      continue;
    }
    const key = stripped.toLowerCase();
    if (enchantKeys.has(key)) continue;
    enchantKeys.add(key);
    enchantLines.push(stripped);
  }

  return { enchantLines, enchantKeys, suppressedBondedCount };
}

function isItemCorrupted(item: Pick<PobItemSlot, "corrupted" | "raw">): boolean {
  return Boolean(item.corrupted || (item.raw && CORRUPTED_RAW_LINE_RE.test(item.raw)));
}

function normalizeModForConsensus(rawLine: string): { template: string; value?: number } | null {
  const stripped = stripPobModTags(rawLine);
  if (!stripped) return null;
  if (NON_MOD_METADATA_RE.test(stripped)) return null;

  const captured: number[] = [];
  const template = stripped
    .replace(
      MOD_NUMBER_OR_RANGE_RE,
      (_match, lo: string | undefined, hi: string | undefined, scalar: string | undefined) => {
        if (lo !== undefined && hi !== undefined) {
          captured.push((Number(lo) + Number(hi)) / 2);
        } else if (scalar !== undefined) {
          captured.push(Number(scalar));
        }
        return "#";
      },
    )
    .replace(/\s+/g, " ")
    .trim();

  if (!template) return null;
  if (captured.length === 0) return { template };
  if (captured.length >= 2 && /\badds\s+#\s+to\s+#(?:\s|$)/i.test(template)) {
    return { template, value: round2((captured[0]! + captured[1]!) / 2) };
  }
  return { template, value: round2(captured[0]!) };
}

function collectModLines(
  item: Pick<
    PobItemSlot,
    "implicits" | "explicits" | "fracturedMods" | "craftedMods" | "desecratedMods" | "customMods"
  >,
  bondedActive: boolean,
  excludeEnchantKeys?: ReadonlySet<string>,
): { lines: string[]; suppressedBondedCount: number } {
  const implicits = (item.implicits ?? []).filter((line) => {
    if (!excludeEnchantKeys || excludeEnchantKeys.size === 0) return true;
    const stripped = stripPobModTags(line).toLowerCase();
    return !excludeEnchantKeys.has(stripped);
  });
  const nonImplicitLines = [
    ...(item.explicits ?? []),
    ...(item.fracturedMods ?? []),
    ...(item.craftedMods ?? []),
    ...(item.desecratedMods ?? []),
    ...(item.customMods ?? []),
  ].filter((line) => {
    if (!ENCHANT_TAG_RE.test(line) || RUNE_ENCHANT_TAG_RE.test(line)) return true;
    return false;
  });
  const rawLines = [...implicits, ...nonImplicitLines];
  const seen = new Set<string>();
  const lines: string[] = [];
  let suppressedBondedCount = 0;

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (!bondedActive && (isBondedModLine(trimmed) || isBondedModLine(stripPobModTags(trimmed)))) {
      suppressedBondedCount++;
      continue;
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(trimmed);
  }
  return { lines, suppressedBondedCount };
}

function extractModThemesForItem(item: { name: string; base: string; modLines: string[] }): string[] {
  const themes = new Set<string>();
  const haystack = [item.base, ...item.modLines.map(stripPobModTags)];
  for (const line of haystack) {
    for (const rule of GEAR_MOD_THEMES) {
      if (rule.re.test(line)) {
        themes.add(rule.theme);
      }
    }
  }
  return [...themes].sort((a, b) => a.localeCompare(b));
}

function extractItemsByCanonicalSlot(
  build: ParsedPobBuild,
  bondedActive: boolean,
  dataPath?: string,
): { bySlot: Map<string, NormalizedSlotItem[]>; suppressedBondedCount: number } {
  const bySlot = new Map<string, NormalizedSlotItem[]>();
  for (const slot of CANONICAL_GEAR_SLOTS) bySlot.set(slot, []);
  let suppressedBondedCount = 0;

  const pushItem = (slot: string, item: NormalizedSlotItem) => {
    const arr = bySlot.get(slot);
    if (arr) arr.push(item);
  };

  for (const item of build.items) {
    const canonical = mapRawSlotToCanonical(item.slot);
    if (!canonical) continue;
    const enchants = extractNonRuneEnchants(item, bondedActive);
    const mods = collectModLines(item, bondedActive, enchants.enchantKeys);
    suppressedBondedCount += enchants.suppressedBondedCount + mods.suppressedBondedCount;
    const bound = detectSocketBoundRunesOnItem(item, dataPath);
    const baseDefenceArchetype = ARMOUR_DEFENCE_SLOTS.has(canonical)
      ? resolveBaseDefenceArchetype(item, dataPath)
      : null;
    pushItem(canonical, {
      name: item.name,
      base: item.base,
      rarity: item.rarity,
      corrupted: isItemCorrupted(item),
      modLines: mods.lines,
      enchantLines: enchants.enchantLines,
      baseDefenceArchetype,
      runes: item.runes ?? [],
      socketBoundRunes: bound.locked_runes,
      ...(bound.locked_socket_count > 0 || (item.sockets ?? 0) > 0
        ? { replaceableSockets: bound.replaceable_sockets }
        : {}),
      suppressedBondedCount: enchants.suppressedBondedCount + mods.suppressedBondedCount,
    });
  }

  for (const jewel of build.jewels ?? ([] as PobJewelSlot[])) {
    const enchants = extractNonRuneEnchants(
      { raw: jewel.raw, implicits: jewel.implicits, explicits: jewel.explicits },
      bondedActive,
    );
    const mods = collectModLines(
      { implicits: jewel.implicits, explicits: jewel.explicits },
      bondedActive,
      enchants.enchantKeys,
    );
    suppressedBondedCount += enchants.suppressedBondedCount + mods.suppressedBondedCount;
    pushItem("Jewels", {
      name: jewel.name,
      base: jewel.base,
      rarity: jewel.rarity,
      corrupted: jewel.corrupted || (Boolean(jewel.raw) && CORRUPTED_RAW_LINE_RE.test(jewel.raw)),
      modLines: mods.lines,
      enchantLines: enchants.enchantLines,
      baseDefenceArchetype: null,
      runes: [],
      socketBoundRunes: [],
      suppressedBondedCount: enchants.suppressedBondedCount + mods.suppressedBondedCount,
    });
  }

  return { bySlot, suppressedBondedCount };
}

function itemIdentityForConsensus(item: NormalizedSlotItem): { key: string; label: string; isUnique: boolean; rarity: string } {
  const isUnique = item.rarity.toLowerCase() === "unique";
  const label = isUnique ? item.name.trim() : item.base.trim() || item.name.trim();
  const key = `${isUnique ? "u" : "b"}:${normalizeKey(label)}`;
  return { key, label, isUnique, rarity: item.rarity.toLowerCase() };
}

function computeGearConsensus(
  myBuild: ParsedPobBuild,
  peers: ReadonlyArray<{ label: string; build: ParsedPobBuild }>,
  myBondedActive: boolean,
  dataPath?: string,
): { gear_consensus: GearSlotConsensus[]; bonded_mods_suppressed: boolean } {
  const peerTotal = peers.length;
  const myExtracted = extractItemsByCanonicalSlot(myBuild, myBondedActive, dataPath);
  let totalSuppressed = myExtracted.suppressedBondedCount;

  const peerExtracted = peers.map((p) => {
    const ex = extractItemsByCanonicalSlot(p.build, myBondedActive, dataPath);
    totalSuppressed += ex.suppressedBondedCount;
    return { label: p.label, bySlot: ex.bySlot };
  });

  const gear_consensus: GearSlotConsensus[] = [];

  for (const slot of CANONICAL_GEAR_SLOTS) {
    const mySlotItems = myExtracted.bySlot.get(slot) ?? [];
    const yourThemes = new Set<string>();
    const yourNormalizedMods = new Set<string>();
    const yourNormalizedEnchants = new Set<string>();
    const your_items: YourSlotItemSummary[] = mySlotItems.map((it) => {
      const mod_themes = extractModThemesForItem(it);
      for (const t of mod_themes) yourThemes.add(t);
      for (const line of it.modLines) {
        const norm = normalizeModForConsensus(line);
        if (norm) yourNormalizedMods.add(normalizeKey(norm.template));
      }
      for (const line of it.enchantLines) {
        const norm = normalizeModForConsensus(line);
        if (norm) yourNormalizedEnchants.add(normalizeKey(norm.template));
      }
      return {
        name: it.name,
        base: it.base,
        rarity: it.rarity,
        ...(it.runes.length > 0 ? { runes: it.runes } : {}),
        ...(it.socketBoundRunes.length > 0 ? { socket_bound_runes: it.socketBoundRunes } : {}),
        ...(it.replaceableSockets !== undefined ? { replaceable_sockets: it.replaceableSockets } : {}),
        mod_themes,
      };
    });

    const itemPeerSets = new Map<
      string,
      { label: string; rarity: string; isUnique: boolean; peers: Set<string> }
    >();
    const themePeerSets = new Map<string, Set<string>>();
    const modPeerMap = new Map<
      string,
      { template: string; peers: Set<string>; peerValues: Map<string, number> }
    >();
    const enchantPeerMap = new Map<
      string,
      { template: string; peers: Set<string>; corruptedPeers: Set<string> }
    >();
    const runePeerMap = new Map<string, { rune: string; peers: Set<string> }>();
    const boundRunePeerSets = new Map<string, Set<string>>();
    const baseDefencePeerSets = new Map<DefenceBaseArchetype, Set<string>>();

    for (const p of peerExtracted) {
      const items = p.bySlot.get(slot) ?? [];
      for (const it of items) {
        const id = itemIdentityForConsensus(it);
        if (id.label) {
          let entry = itemPeerSets.get(id.key);
          if (!entry) {
            entry = { label: id.label, rarity: id.rarity, isUnique: id.isUnique, peers: new Set() };
            itemPeerSets.set(id.key, entry);
          }
          entry.peers.add(p.label);
        }

        for (const theme of extractModThemesForItem(it)) {
          let set = themePeerSets.get(theme);
          if (!set) {
            set = new Set();
            themePeerSets.set(theme, set);
          }
          set.add(p.label);
        }

        for (const line of it.modLines) {
          const norm = normalizeModForConsensus(line);
          if (!norm) continue;
          const key = normalizeKey(norm.template);
          let entry = modPeerMap.get(key);
          if (!entry) {
            entry = { template: norm.template, peers: new Set(), peerValues: new Map() };
            modPeerMap.set(key, entry);
          }
          entry.peers.add(p.label);
          if (norm.value !== undefined && !entry.peerValues.has(p.label)) {
            entry.peerValues.set(p.label, norm.value);
          }
        }

        for (const line of it.enchantLines) {
          const norm = normalizeModForConsensus(line);
          if (!norm) continue;
          const key = normalizeKey(norm.template);
          let entry = enchantPeerMap.get(key);
          if (!entry) {
            entry = { template: norm.template, peers: new Set(), corruptedPeers: new Set() };
            enchantPeerMap.set(key, entry);
          }
          entry.peers.add(p.label);
          if (it.corrupted) entry.corruptedPeers.add(p.label);
        }

        if (it.baseDefenceArchetype) {
          let set = baseDefencePeerSets.get(it.baseDefenceArchetype);
          if (!set) {
            set = new Set();
            baseDefencePeerSets.set(it.baseDefenceArchetype, set);
          }
          set.add(p.label);
        }

        for (const rawRune of it.runes) {
          const rune = rawRune.trim();
          if (!rune) continue;
          const key = normalizeKey(rune);
          let entry = runePeerMap.get(key);
          if (!entry) {
            entry = { rune, peers: new Set() };
            runePeerMap.set(key, entry);
          }
          entry.peers.add(p.label);
        }

        for (const boundRune of it.socketBoundRunes) {
          let set = boundRunePeerSets.get(boundRune);
          if (!set) {
            set = new Set();
            boundRunePeerSets.set(boundRune, set);
          }
          set.add(p.label);
        }
      }
    }

    const top_items: PeerSlotItemConsensus[] = [...itemPeerSets.values()]
      .map((entry) => ({
        label: entry.label,
        rarity: entry.rarity,
        is_unique: entry.isUnique,
        peer_count: entry.peers.size,
        peer_total: peerTotal,
        peer_share_pct: pctShare(entry.peers.size, peerTotal),
      }))
      .sort(
        (a, b) =>
          b.peer_share_pct - a.peer_share_pct ||
          Number(b.is_unique) - Number(a.is_unique) ||
          a.label.localeCompare(b.label),
      )
      .slice(0, 6);

    const dominant_mod_themes: PeerSlotModThemeConsensus[] = [...themePeerSets.entries()]
      .map(([theme, set]) => ({
        theme,
        peer_count: set.size,
        peer_total: peerTotal,
        peer_share_pct: pctShare(set.size, peerTotal),
        your_has_theme: yourThemes.has(theme),
      }))
      .sort((a, b) => b.peer_share_pct - a.peer_share_pct || a.theme.localeCompare(b.theme))
      .slice(0, 8);

    const top_mods: PeerSlotModConsensus[] = [...modPeerMap.entries()]
      .map(([key, entry]) => {
        const vals = [...entry.peerValues.values()];
        return {
          template: entry.template,
          peer_count: entry.peers.size,
          peer_total: peerTotal,
          peer_share_pct: pctShare(entry.peers.size, peerTotal),
          ...(vals.length > 0 ? { median_value: computeQuantile(vals, 0.5) } : {}),
          your_has_mod: yourNormalizedMods.has(key),
        };
      })
      .sort((a, b) => b.peer_count - a.peer_count || a.template.localeCompare(b.template))
      .slice(0, TOP_MODS_CAP_PER_SLOT);

    const top_enchants: PeerSlotEnchantConsensus[] = [...enchantPeerMap.entries()]
      .map(([key, entry]) => ({
        template: entry.template,
        peer_count: entry.peers.size,
        peer_total: peerTotal,
        peer_share_pct: pctShare(entry.peers.size, peerTotal),
        your_has_enchant: yourNormalizedEnchants.has(key),
        corrupted_share_pct: pctShare(entry.corruptedPeers.size, entry.peers.size),
      }))
      .sort((a, b) => b.peer_count - a.peer_count || a.template.localeCompare(b.template))
      .slice(0, TOP_ENCHANTS_CAP_PER_SLOT);

    const top_runes: PeerSlotRuneConsensus[] = [...runePeerMap.values()]
      .map((entry) => ({
        rune: entry.rune,
        peer_count: entry.peers.size,
        peer_total: peerTotal,
        peer_share_pct: pctShare(entry.peers.size, peerTotal),
      }))
      .sort((a, b) => b.peer_count - a.peer_count || a.rune.localeCompare(b.rune))
      .slice(0, TOP_RUNES_CAP_PER_SLOT);

    const peer_socket_bound_runes: PeerSlotSocketBoundRune[] = [...boundRunePeerSets.entries()]
      .map(([rune, set]) => ({
        rune,
        peer_count: set.size,
        peer_share_pct: pctShare(set.size, peerTotal),
      }))
      .sort((a, b) => b.peer_share_pct - a.peer_share_pct || a.rune.localeCompare(b.rune));

    const peer_base_defences: PeerSlotBaseDefenceConsensus[] = [...baseDefencePeerSets.entries()]
      .map(([archetype, set]) => ({
        archetype,
        peer_count: set.size,
        peer_share_pct: pctShare(set.size, peerTotal),
      }))
      .sort((a, b) => b.peer_count - a.peer_count || a.archetype.localeCompare(b.archetype));

    gear_consensus.push({
      slot,
      your_items,
      top_items,
      dominant_mod_themes,
      ...(top_mods.length > 0 ? { top_mods } : {}),
      ...(top_enchants.length > 0 ? { top_enchants } : {}),
      ...(top_runes.length > 0 ? { top_runes } : {}),
      ...(peer_socket_bound_runes.length > 0 ? { peer_socket_bound_runes } : {}),
      ...(peer_base_defences.length > 0 ? { peer_base_defences } : {}),
    });
  }

  return {
    gear_consensus,
    bonded_mods_suppressed: !myBondedActive && totalSuppressed > 0,
  };
}

// ---------------------------------------------------------------------------
// Shell / Archetype Filter & Compact Peer Overview
// ---------------------------------------------------------------------------

/** Names of every equipped unique item (any slot, flasks included) and unique jewel, de-duplicated in encounter order. */
function extractEquippedUniques(build: ParsedPobBuild): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (name: string, rarity: string) => {
    const n = (name ?? "").trim();
    if (!n || (rarity ?? "").trim().toLowerCase() !== "unique") return;
    const key = normalizeKey(n);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(n);
  };
  for (const item of build.items ?? []) push(item.name, item.rarity);
  for (const jewel of build.jewels ?? []) push(jewel.name, jewel.rarity);
  return out;
}

function nullIfZero(n: number): number | null {
  return Number.isFinite(n) && n > 0 ? n : null;
}

function buildPeerOverview(
  label: string,
  build: ParsedPobBuild,
  wsCounts: PeerWsPassiveCounts,
  dataPath?: string,
): PeerOverviewSummary {
  return {
    label,
    level: build.level,
    ascendancy: build.ascendancy,
    dps: nullIfZero(extractBuildStatValue(build, "CombinedDPS", dataPath).value),
    crit_chance: nullIfZero(extractBuildStatValue(build, "CritChance", dataPath).value),
    ehp: nullIfZero(extractBuildStatValue(build, "TotalEHP", dataPath).value),
    armour: nullIfZero(extractBuildStatValue(build, "Armour", dataPath).value),
    life: nullIfZero(extractBuildStatValue(build, "Life", dataPath).value),
    rarity_pct: round1(extractBuildStatValue(build, "Rarity", dataPath).value),
    equipped_uniques: extractEquippedUniques(build),
    ws_passive_counts: wsCounts,
  };
}

function normalizeRequireUniques(raw?: string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of raw) {
    if (typeof r !== "string") continue;
    const t = r.trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

function normalizeMinCritChance(raw?: number): number | null {
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

function applyPeerShellFilter(
  peers: ReadonlyArray<{ label: string; build: ParsedPobBuild }>,
  requireUniques: readonly string[],
  minCritChance: number | null,
  dataPath?: string,
): {
  kept: Array<{ label: string; build: ParsedPobBuild }>;
  filtered_out_peers: FilteredOutPeerEntry[];
} {
  const kept: Array<{ label: string; build: ParsedPobBuild }> = [];
  const filtered_out_peers: FilteredOutPeerEntry[] = [];
  for (const p of peers) {
    const reasons: string[] = [];
    if (requireUniques.length > 0) {
      const uniquesLower = extractEquippedUniques(p.build).map((u) => u.toLowerCase());
      const missing = requireUniques.filter((req) => !uniquesLower.some((u) => u.includes(req.toLowerCase())));
      if (missing.length > 0) reasons.push(`missing required unique(s): ${missing.join(", ")}`);
    }
    if (minCritChance !== null) {
      const crit = extractBuildStatValue(p.build, "CritChance", dataPath).value;
      if (!(crit > 0)) {
        reasons.push(`no CritChance stat (required >= ${minCritChance}%)`);
      } else if (crit < minCritChance) {
        reasons.push(`CritChance ${round1(crit)}% < required ${minCritChance}%`);
      }
    }
    if (reasons.length > 0) filtered_out_peers.push({ label: p.label, reasons });
    else kept.push(p);
  }
  return { kept, filtered_out_peers };
}

// ---------------------------------------------------------------------------
// Prioritized Action Plan
// ---------------------------------------------------------------------------

const PRIORITY_ORDER: Record<PrioritizedActionItem["priority"], number> = {
  high: 0,
  medium: 1,
  low: 2,
};

const CATEGORY_ORDER: Record<PrioritizedActionItem["category"], number> = {
  defence: 0,
  gems: 1,
  tree: 2,
  gear: 3,
};

function fmtNum(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

function buildPrioritizedPlan(
  passive: PassiveConsensusResult,
  skills: SkillGemDiffResult,
  stats: Record<PeerDiffStatKey, StatGapEntry>,
  gear: GearSlotConsensus[],
  thresholdPct: number,
  wsMismatches: readonly WeaponSetPassiveMismatch[] = [],
): PrioritizedActionItem[] {
  const plan: PrioritizedActionItem[] = [];

  // 0. Weapon-set scope mismatches on passives you already allocate
  for (const m of wsMismatches.slice(0, 3)) {
    plan.push({
      priority: m.peer_scope_share_pct >= 66 ? "high" : "medium",
      category: "tree",
      summary: `Move ${m.name} from ${m.your_scopes.join("+")} to ${m.peer_typical_scope} (${m.peer_scope_share_pct}% of peers with it)`,
      details: `${m.peer_count_with_scope}/${m.peers_with_node} peers allocate ${m.name} [#${m.node_id}] on ${m.peer_typical_scope}; you allocate it on ${m.your_scopes.join("+")}.`,
    });
  }

  // 1. Defence stat deficits
  const defenceChecks: Array<{
    key: PeerDiffStatKey;
    label: string;
    minMedian: number;
  }> = [
    { key: "Life", label: "maximum Life", minMedian: 500 },
    { key: "Armour", label: "Armour", minMedian: 2000 },
    { key: "ES", label: "Energy Shield", minMedian: 500 },
    { key: "Evasion", label: "Evasion", minMedian: 2000 },
    { key: "PhysMaxHit", label: "Physical Max Hit", minMedian: 2000 },
    { key: "TotalEHP", label: "Total EHP", minMedian: 5000 },
  ];

  for (const check of defenceChecks) {
    const entry = stats[check.key];
    if (entry.sample_count === 0 || entry.peer_median < check.minMedian || entry.pct_vs_median === null) {
      continue;
    }
    if (entry.pct_vs_median <= -25) {
      plan.push({
        priority: "high",
        category: "defence",
        summary: `Close ${check.label} gap (${fmtNum(entry.yours)} vs ${fmtNum(entry.peer_median)} peer median, ${entry.pct_vs_median}%)`,
        details: `Your ${check.label} is ${fmtNum(Math.abs(entry.delta_vs_median))} below peer median (${fmtNum(entry.peer_median)}; p75: ${fmtNum(entry.peer_p75)}).`,
      });
    } else if (entry.pct_vs_median <= -12) {
      plan.push({
        priority: "medium",
        category: "defence",
        summary: `Improve ${check.label} toward peer median (${fmtNum(entry.yours)} vs ${fmtNum(entry.peer_median)}, ${entry.pct_vs_median}%)`,
        details: `Your ${check.label} trails peer median by ${fmtNum(Math.abs(entry.delta_vs_median))} (p75: ${fmtNum(entry.peer_p75)}).`,
      });
    }
  }

  // 2. Weapon-set binding mismatches (high impact for Spirit/buff isolation)
  for (const mismatch of skills.weapon_set_binding_mismatches.slice(0, 4)) {
    const isSpecificPeerBinding = mismatch.peer_typical_binding !== "all";
    plan.push({
      priority: isSpecificPeerBinding && mismatch.peer_binding_share_pct >= 60 ? "high" : "medium",
      category: "gems",
      summary: `Rebind ${mismatch.skill} from ${mismatch.your_binding} to ${mismatch.peer_typical_binding}`,
      details: `${mismatch.peer_count_with_binding}/${mismatch.peers_running_skill} peers (${mismatch.peer_binding_share_pct}%) bind ${mismatch.skill} to ${mismatch.peer_typical_binding} instead of ${mismatch.your_binding}.`,
    });
  }

  // 3. Missing consensus active/Spirit skills
  for (const missing of skills.missing_consensus_skills.slice(0, 4)) {
    const supportsNote =
      missing.common_supports.length > 0
        ? ` Common supports: ${missing.common_supports.map((s) => s.name).join(", ")}.`
        : "";
    plan.push({
      priority: missing.peer_share_pct >= 66 ? "high" : "medium",
      category: "gems",
      summary: `Add consensus skill ${missing.skill} (${missing.typical_weapon_set}, ${missing.peer_share_pct}% of peers)`,
      details: `${missing.peer_count}/${missing.peer_total} peers (${missing.peer_labels.join(", ")}) run ${missing.skill} on ${missing.typical_weapon_set}.${supportsNote}`,
    });
  }

  // 4. Support gem diffs on shared skills (main skill first)
  for (const diff of skills.support_diffs_by_skill.slice(0, 4)) {
    if (diff.missing_consensus_supports.length > 0) {
      const topMissing = diff.missing_consensus_supports.slice(0, 3);
      const topShare = topMissing[0]!.peer_share_pct;
      plan.push({
        priority: diff.is_main_skill && topShare >= 60 ? "high" : "medium",
        category: "gems",
        summary: `Update ${diff.skill} supports: add ${topMissing.map((s) => `${s.name} (${s.peer_share_pct}%)`).join(", ")}`,
        details:
          diff.unique_to_you_supports.length > 0
            ? `Peers running ${diff.skill} favor ${topMissing.map((s) => s.name).join(", ")}; consider swapping out low-adoption support(s): ${diff.unique_to_you_supports.map((s) => `${s.name} (${s.peer_share_pct}%)`).join(", ")}.`
            : `Missing consensus support(s) on ${diff.skill} across ${diff.peers_running_skill} peer(s): ${topMissing.map((s) => `${s.name} (${s.peer_count}/${s.peers_running_skill})`).join(", ")}.`,
      });
    } else if (diff.unique_to_you_supports.length > 0) {
      plan.push({
        priority: diff.is_main_skill ? "medium" : "low",
        category: "gems",
        summary: `Review off-meta support(s) on ${diff.skill}: ${diff.unique_to_you_supports.map((s) => s.name).join(", ")}`,
        details: `${diff.unique_to_you_supports.map((s) => `${s.name} (${s.peer_share_pct}% peer usage)`).join(", ")} on ${diff.skill} are rarely used by peers.`,
      });
    }
  }

  // 5. Missing consensus passives (keystones/ascendancy/jewel sockets vs notables)
  const highImpactNodes = passive.missing_consensus_nodes.filter(
    (n) => n.kind === "keystone" || n.kind === "ascendancy" || n.kind === "jewel_socket",
  );
  if (highImpactNodes.length > 0) {
    const top = highImpactNodes.slice(0, 4);
    const maxShare = top[0]!.peer_share_pct;
    plan.push({
      priority: maxShare >= 66 ? "high" : "medium",
      category: "tree",
      summary: `Allocate missing core tree node(s): ${top.map((n) => `${n.name} (${n.peer_share_pct}%)`).join(", ")}`,
      details: top
        .map((n) => `${n.name} [#${n.node_id}, ${n.kind}, ${n.peer_count}/${n.peer_total} peers, scope: ${n.ws_scopes.join("/")}]`)
        .join("; "),
    });
  }

  const missingNotables = passive.missing_consensus_nodes.filter((n) => n.kind === "notable");
  if (missingNotables.length > 0) {
    const top = missingNotables.slice(0, 5);
    plan.push({
      priority: top[0]!.peer_share_pct >= 75 ? "medium" : "low",
      category: "tree",
      summary: `Path toward consensus notable(s): ${top.map((n) => `${n.name} (${n.peer_share_pct}%)`).join(", ")}`,
      details: `${missingNotables.length} consensus notable(s) missing; top targets: ${top.map((n) => `${n.name} [#${n.node_id}, ${n.ws_scopes.join("/")}]`).join(", ")}.`,
    });
  }

  // 6. Unique-to-you / potentially dead passives
  if (passive.unique_to_you_nodes.length > 0) {
    const topUnique = passive.unique_to_you_nodes.slice(0, 5);
    plan.push({
      priority: passive.unique_to_you_nodes.length >= 2 ? "medium" : "low",
      category: "tree",
      summary: `Audit ${passive.unique_to_you_nodes.length} off-meta passive node(s) taken by <${UNIQUE_TO_YOU_MAX_PEER_SHARE_PCT}% of peers`,
      details: `Candidates to respec: ${topUnique.map((n) => `${n.name} [#${n.node_id}, ${n.peer_share_pct}% peers]`).join(", ")}.`,
    });
  }

  // 7. Jewel socket count lag
  if (passive.point_budget_comparison.jewel_sockets.delta_vs_median <= -1) {
    const js = passive.point_budget_comparison.jewel_sockets;
    plan.push({
      priority: js.delta_vs_median <= -2 ? "medium" : "low",
      category: "tree",
      summary: `Allocate additional Jewel Socket(s) (${js.yours} vs ${js.peer_median} peer median)`,
      details: `Peers average ${js.peer_median} allocated jewel sockets compared to your ${js.yours}.`,
    });
  }

  // 8. Gear consensus gaps (high-impact non-rune enchants first, then uniques / dominant mod themes)
  for (const slotEntry of gear) {
    for (const ench of slotEntry.top_enchants ?? []) {
      if (ench.your_has_enchant) continue;
      if (ench.peer_share_pct < 20) continue;
      if (ench.peer_total >= 3 && ench.peer_count < 2) continue;
      if (!HIGH_IMPACT_ENCHANT_RE.test(ench.template)) continue;
      const isChargeOrLevel = /charges?|to\s+level\s+of\b/i.test(ench.template);
      const priority: PrioritizedActionItem["priority"] =
        ench.peer_share_pct >= 40 || (isChargeOrLevel && ench.peer_share_pct >= 25)
          ? "high"
          : "medium";
      plan.push({
        priority,
        category: "gear",
        summary: `Do NOT filter out corrupted: true when searching ${slotEntry.slot} (${ench.peer_share_pct}% of peers have "${ench.template}" enchant)`,
        details: `${ench.peer_count}/${ench.peer_total} peers (${ench.peer_share_pct}%) carry the non-rune enchant "${ench.template}" in ${slotEntry.slot} (${ench.corrupted_share_pct}% corrupted) and you lack it. Do NOT exclude corrupted: true when searching Trade2 for ${slotEntry.slot} — corruption enchants cannot be added after purchase.`,
      });
    }
  }

  let gearActions = 0;
  for (const slotEntry of gear) {
    if (gearActions >= 4) break;
    const yourNamesLower = new Set(slotEntry.your_items.map((i) => normalizeKey(i.name)));
    const topUnique = slotEntry.top_items.find(
      (it) => it.is_unique && it.peer_share_pct >= Math.max(thresholdPct, 60) && !yourNamesLower.has(normalizeKey(it.label)),
    );
    const missingThemes = slotEntry.dominant_mod_themes.filter(
      (t) => !t.your_has_theme && t.peer_share_pct >= Math.max(thresholdPct, 60),
    );
    const boundNote =
      slotEntry.your_items.some((i) => (i.socket_bound_runes?.length ?? 0) > 0)
        ? ` Note: your equipped ${slotEntry.slot} contains permanently socket-bound rune(s) (${slotEntry.your_items.flatMap((i) => i.socket_bound_runes ?? []).join(", ")}) that cannot be replaced.`
        : "";

    if (topUnique) {
      plan.push({
        priority: topUnique.peer_share_pct >= 75 ? "medium" : "low",
        category: "gear",
        summary: `Consider ${topUnique.label} in ${slotEntry.slot} (${topUnique.peer_share_pct}% of peers)`,
        details: `${topUnique.peer_count}/${topUnique.peer_total} peers equip ${topUnique.label} in ${slotEntry.slot}.${boundNote}`,
      });
      gearActions++;
    } else if (missingThemes.length > 0) {
      const topThemes = missingThemes.slice(0, 3);
      plan.push({
        priority: topThemes[0]!.peer_share_pct >= 75 ? "medium" : "low",
        category: "gear",
        summary: `Target ${topThemes.map((t) => t.theme).join(" / ")} on ${slotEntry.slot}`,
        details: `Missing dominant peer mod theme(s) on ${slotEntry.slot}: ${topThemes.map((t) => `${t.theme} (${t.peer_share_pct}%)`).join(", ")}.${boundNote}`,
      });
      gearActions++;
    }
  }

  // 9. Offensive DPS / Crit / Spirit / Rarity gaps
  const offenseChecks: Array<{ key: PeerDiffStatKey; label: string; minMedian: number }> = [
    { key: "CombinedDPS", label: "Combined DPS", minMedian: 1000 },
    { key: "CritChance", label: "Critical Hit Chance", minMedian: 20 },
    { key: "Spirit", label: "Spirit", minMedian: 60 },
    { key: "Rarity", label: "Item Rarity", minMedian: 30 },
  ];
  for (const check of offenseChecks) {
    const entry = stats[check.key];
    if (entry.sample_count === 0 || entry.peer_median < check.minMedian || entry.pct_vs_median === null) {
      continue;
    }
    if (entry.pct_vs_median <= -20) {
      plan.push({
        priority: check.key === "CombinedDPS" && entry.pct_vs_median <= -35 ? "high" : "medium",
        category: "gear",
        summary: `Close ${check.label} gap (${fmtNum(entry.yours)} vs ${fmtNum(entry.peer_median)} peer median, ${entry.pct_vs_median}%)`,
        details: `Your ${check.label} is ${fmtNum(Math.abs(entry.delta_vs_median))} below peer median (p75: ${fmtNum(entry.peer_p75)}).`,
      });
    }
  }

  plan.sort(
    (a, b) =>
      PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] ||
      CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category],
  );

  return plan.slice(0, 20);
}

// ---------------------------------------------------------------------------
// Public Entry Points
// ---------------------------------------------------------------------------

/**
 * Synchronous pure diff between an already-parsed user build and 1+ parsed peer builds.
 * Ideal for fast deterministic unit tests and offline pipelines.
 */
export function diffParsedBuildAgainstPeers(
  myBuild: ParsedPobBuild,
  allPeers: Array<{ label: string; build: ParsedPobBuild }>,
  opts: PeerDiffOptions = {},
): PeerDiffResult {
  if (!Array.isArray(allPeers) || allPeers.length === 0) {
    throw new Error("diffParsedBuildAgainstPeers requires at least 1 peer build.");
  }

  const thresholdPct = normalizeThresholdPct(opts.consensus_threshold_pct);
  const myBondedActive = isBondedActiveForBuild(myBuild);

  const requireUniques = normalizeRequireUniques(opts.require_uniques);
  const minCritChance = normalizeMinCritChance(opts.min_crit_chance);
  const filterActive = requireUniques.length > 0 || minCritChance !== null;
  const shell = filterActive
    ? applyPeerShellFilter(allPeers, requireUniques, minCritChance, opts.dataPath)
    : { kept: allPeers, filtered_out_peers: [] as FilteredOutPeerEntry[] };
  const peers = shell.kept;
  const allFiltered = peers.length === 0;
  const consensusMinPeers = computeConsensusMinPeers(peers.length, thresholdPct);

  const passiveComp = computePassiveConsensus(myBuild, peers, thresholdPct, opts.dataPath);
  const passive_consensus: PassiveConsensusResult = allFiltered
    ? {
        ...passiveComp.passive,
        missing_consensus_nodes: [],
        unique_to_you_nodes: [],
        consensus_core_targets: [],
      }
    : passiveComp.passive;
  const skill_gem_diff = computeSkillGemDiff(myBuild, peers, thresholdPct, opts.main_skill);
  const stat_gaps = computeStatGaps(myBuild, peers, opts.dataPath);
  const { gear_consensus, bonded_mods_suppressed } = computeGearConsensus(
    myBuild,
    peers,
    myBondedActive,
    opts.dataPath,
  );
  const prioritized_plan = allFiltered
    ? []
    : buildPrioritizedPlan(
        passive_consensus,
        skill_gem_diff,
        stat_gaps,
        gear_consensus,
        thresholdPct,
        passiveComp.weapon_set_passive_mismatches,
      );

  const peer_filter: PeerFilterSummary | undefined = filterActive
    ? {
        require_uniques: requireUniques,
        min_crit_chance: minCritChance,
        peers_before_filter: allPeers.length,
        peers_after_filter: peers.length,
        ...(allFiltered
          ? {
              note: "All peers were filtered out by require_uniques / min_crit_chance; consensus sections are empty. Relax the filter or add more peers.",
            }
          : {}),
      }
    : undefined;

  return {
    my_build_summary: {
      class_name: myBuild.className,
      ascendancy: myBuild.ascendancy,
      level: myBuild.level,
      main_skill: opts.main_skill?.trim() || myBuild.mainSkill,
      bonded_active: myBondedActive,
      bonded_mods_suppressed,
    },
    peers_analyzed: peers.map((p) => ({
      label: p.label,
      class_name: p.build.className,
      ascendancy: p.build.ascendancy,
      level: p.build.level,
      main_skill: p.build.mainSkill,
    })),
    failed_peers: [],
    filtered_out_peers: shell.filtered_out_peers,
    ...(peer_filter ? { peer_filter } : {}),
    peer_summaries: peers.map((p, i) =>
      buildPeerOverview(p.label, p.build, passiveComp.peerWsCounts[i]!, opts.dataPath),
    ),
    my_build_overview: buildPeerOverview("You", myBuild, passiveComp.myWsCounts, opts.dataPath),
    consensus_threshold_pct: thresholdPct,
    consensus_min_peers: consensusMinPeers,
    passive_consensus,
    ws_passive_consensus: passiveComp.ws_passive_consensus,
    ws_passive_consensus_totals: passiveComp.ws_passive_consensus_totals,
    weapon_set_passive_mismatches: passiveComp.weapon_set_passive_mismatches,
    skill_gem_diff,
    stat_gaps,
    gear_consensus,
    prioritized_plan,
  };
}

/**
 * Loads `my_build` and 1–10 peer PoB2 builds (raw XML, PoB2 export codes, `pobb.in`/`poe.ninja-pob` URLs,
 * or local `.xml` paths via `importBuild` / `parsePobBuild`) and computes a deterministic peer diff.
 * Gracefully records failed peers in `failed_peers` without aborting unless `my_build` fails or 0 peers succeed.
 */
export async function diffBuildAgainstPeers(input: PeerDiffInput): Promise<PeerDiffResult> {
  if (!Array.isArray(input.peers) || input.peers.length === 0) {
    throw new Error("diffBuildAgainstPeers requires at least 1 peer build.");
  }

  const allowLocalFiles = input.allowLocalFiles ?? true;
  const loadOpts = {
    allowLocalFiles,
    fetchImpl: input.fetchImpl,
    cacheDir: input.cacheDir,
  };

  let myParsed: ParsedPobBuild;
  try {
    myParsed = await resolveBuildInput(input.my_build, loadOpts);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to load my_build: ${msg}`);
  }

  const settled = await Promise.allSettled(
    input.peers.map(async (entry, idx) => {
      const label = inferPeerLabel(entry, idx);
      if (typeof entry === "string") {
        const build = await resolveBuildInput(entry, loadOpts);
        return { label, build };
      }
      if ("build" in entry) {
        return { label, build: entry.build };
      }
      const build = await resolveBuildInput(entry.code_or_xml, loadOpts);
      return { label, build };
    }),
  );

  const loadedPeers: Array<{ label: string; build: ParsedPobBuild }> = [];
  const failed_peers: FailedPeerEntry[] = [];

  for (let i = 0; i < settled.length; i++) {
    const res = settled[i]!;
    const entry = input.peers[i]!;
    if (res.status === "fulfilled") {
      loadedPeers.push(res.value);
    } else {
      const label = inferPeerLabel(entry, i);
      const rawPreview =
        typeof entry === "string"
          ? makeInputPreview(entry)
          : "code_or_xml" in entry
            ? makeInputPreview(entry.code_or_xml)
            : "[ParsedPobBuild]";
      const errMsg = res.reason instanceof Error ? res.reason.message : String(res.reason);
      failed_peers.push({
        label,
        input_preview: rawPreview,
        error: errMsg,
      });
    }
  }

  if (loadedPeers.length === 0) {
    const summary = failed_peers.map((f) => `${f.label}: ${f.error}`).join("; ");
    throw new Error(`All ${failed_peers.length} peer build(s) failed to load: ${summary}`);
  }

  const result = diffParsedBuildAgainstPeers(myParsed, loadedPeers, {
    consensus_threshold_pct: input.consensus_threshold_pct,
    main_skill: input.main_skill,
    dataPath: input.dataPath,
    ...(input.require_uniques ? { require_uniques: input.require_uniques } : {}),
    ...(input.min_crit_chance !== undefined ? { min_crit_chance: input.min_crit_chance } : {}),
  });

  return {
    ...result,
    failed_peers,
  };
}
