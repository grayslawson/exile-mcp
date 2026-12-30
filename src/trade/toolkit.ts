import { adviseMidCraft } from "../crafting/midcraft.js";
import { computeCraftOdds, matchesTargetMod } from "../crafting/odds.js";
import { computeIlvlSweetspot } from "../crafting/sweetspot.js";
import { extractItemHeaderMetrics } from "../economy/pricing.js";
import {
  findMatchingBloodvials,
  findMatchingForgemarks,
} from "../data/conquerors-1.0.js";
import { resolveBundledModPool } from "../data/pools.js";
import { auditPobBuild } from "../pob/audit.js";
import { POE2_EXPOSURE_PENALTY_PCT } from "../pob/invariants.js";
import { parsePobBuild, pickStat, type ParsedPobBuild, type PobItemSlot } from "../pob/parser.js";
import { solveBuildSpirit } from "../pob/spirit.js";
import type { ModPoolSpec } from "../types.js";
import { candidateStats } from "./upgradeSearch.js";
import {
  searchTrade2,
  type Trade2SearchItem,
  type Trade2SearchOptions,
  type Trade2SearchProvenance,
} from "./search.js";
import {
  baseSuitabilityReasons,
  defenceExclusionFilters,
  lookupBase,
  resolveDefenceProfile,
  type DefenceOverride,
  type ItemDefenceProfile,
} from "./defence.js";
import {
  buildTrade2SearchUrl,
  getTrade2SkillLevelCap,
  resolveTrade2Category,
  type ResolvedTrade2Stat,
  type Trade2SearchParams,
  type Trade2SortOption,
  type Trade2StatFilterInput,
} from "./url.js";

const TWO_HANDED_CATEGORIES = new Set([
  "armour.chest",
  "weapon.bow",
  "weapon.crossbow",
  "weapon.staff",
  "weapon.warstaff",
  "weapon.twosword",
  "weapon.twoaxe",
  "weapon.twomace",
  "weapon.trap",
]);

const NON_SOCKETABLE_CATEGORIES = new Set([
  "accessory.ring",
  "accessory.amulet",
  "accessory.belt",
  "armour.quiver",
  "jewel",
]);

const SLOT_TO_CATEGORY: Record<string, string> = {
  helmet: "armour.helmet",
  helm: "armour.helmet",
  "body armour": "armour.chest",
  "body armor": "armour.chest",
  chest: "armour.chest",
  armour: "armour.chest",
  gloves: "armour.gloves",
  glove: "armour.gloves",
  boots: "armour.boots",
  boot: "armour.boots",
  amulet: "accessory.amulet",
  "ring 1": "accessory.ring",
  "ring 2": "accessory.ring",
  ring: "accessory.ring",
  belt: "accessory.belt",
  quiver: "armour.quiver",
  focus: "armour.focus",
  shield: "armour.shield",
  buckler: "armour.buckler",
  jewel: "jewel",
  bow: "weapon.bow",
  crossbow: "weapon.crossbow",
  wand: "weapon.wand",
  staff: "weapon.staff",
  quarterstaff: "weapon.warstaff",
  sceptre: "weapon.sceptre",
  spear: "weapon.spear",
  trap: "weapon.trap",
  "weapon 1": "",
  "weapon 2": "",
};

function unresolvedStatsWarning(unresolved: readonly string[]): string[] {
  if (!unresolved.length) return [];
  return [`Unresolved trade stat filter(s) were omitted from the query: ${unresolved.join(", ")}.`];
}

function resolveSlotOrCategory(slot?: string, category?: string): string | undefined {
  if (category?.trim()) return resolveTrade2Category(category);
  if (!slot?.trim()) return undefined;
  const norm = slot.trim().toLowerCase().replace(/\s+/g, " ");
  if (norm in SLOT_TO_CATEGORY) {
    return SLOT_TO_CATEGORY[norm] || undefined;
  }
  return resolveTrade2Category(slot);
}

function deriveModPoolIlvl(
  pool: ModPoolSpec | null,
  targetMods?: string[],
  useSweetspot?: boolean,
): { ilvl: number; rationale: string; warning?: string } {
  if (!pool || !targetMods || targetMods.length === 0) {
    return {
      ilvl: 82,
      rationale: "Defaulted to ilvl 82 (standard PoE2 endgame T1 crafting base threshold).",
    };
  }

  if (useSweetspot) {
    const sweet = computeIlvlSweetspot({ pool, targets: targetMods });
    if (sweet.bestIlvl == null) {
      return {
        ilvl: 82,
        rationale: `Defaulted to ilvl 82 because computeIlvlSweetspot found 0 matching tiers on ${pool.itemClass} for [${targetMods.join(", ")}].`,
        warning: sweet.provenance,
      };
    }
    const ilvl = Math.max(1, sweet.bestIlvl);
    const warning =
      sweet.dilutionRatio != null && sweet.dilutionRatio >= 1.15 && ilvl < 82
        ? `ilvl ${ilvl} sweetspot avoids ${sweet.dilutionRatio}x pool dilution vs ilvl 82 (best hit ${(sweet.bestHitProbability * 100).toFixed(2)}% vs ${(sweet.ilvl82HitProbability * 100).toFixed(2)}%).`
        : undefined;
    return {
      ilvl,
      rationale: `Derived from computeIlvlSweetspot on ${pool.itemClass} for [${targetMods.join(", ")}] -> ilvl ${ilvl}.`,
      ...(warning ? { warning } : {}),
    };
  }

  let maxReq = 0;
  const matchedNames: string[] = [];
  for (const target of targetMods) {
    const matching = pool.tiers.filter((t) => matchesTargetMod(t, target));
    if (matching.length > 0) {
      // Find lowest T1 ilvl among matching mods (T1 is tier 1)
      const t1 = matching.reduce((best, cur) => (cur.tier < best.tier ? cur : best), matching[0]!);
      maxReq = Math.max(maxReq, t1.ilvl);
      matchedNames.push(`${t1.text} (T${t1.tier} ilvl ${t1.ilvl})`);
    }
  }

  if (maxReq > 0) {
    return {
      ilvl: maxReq,
      rationale: `Derived from ${pool.itemClass} mod pool T1 floors: ${matchedNames.join("; ")}.`,
    };
  }
  return {
    ilvl: 82,
    rationale: `Target mods [${targetMods.join(", ")}] did not match specific tiers in ${pool.itemClass}; defaulted to ilvl 82.`,
  };
}

function toStatFilterWithDomain(
  mod: Trade2StatFilterInput | string,
  domain: "fractured" | "desecrated" | "implicit" | null,
): Trade2StatFilterInput {
  const base: Trade2StatFilterInput =
    typeof mod === "string" ? { text: mod } : { ...mod };
  if (domain === "fractured") base.fractured = true;
  else if (domain === "desecrated") base.desecrated = true;
  else if (domain === "implicit") base.implicit = true;
  return base;
}

export interface FindCraftingBasesParams {
  league?: string;
  base_type?: string;
  category?: string;
  slot?: string;
  target_ilvl?: number;
  min_ilvl?: number;
  max_ilvl?: number;
  target_mods?: string[];
  use_sweetspot?: boolean;
  exceptional?: boolean;
  exceptional_mode?: "sockets" | "quality";
  rarity?: "nonunique" | "normal" | "magic" | "rare";
  /** Explicitly filter for white (Normal) crafting bases. Defaults to true when no target_mods, fractured_mod, or exceptional flag is provided. */
  white_only?: boolean;
  fractured_mod?: Trade2StatFilterInput | string;
  uncorrupted?: boolean;
  non_mirrored?: boolean;
  sanctified?: boolean;
  min_quality?: number;
  min_rune_sockets?: number;
  min_charm_slots?: number;
  min_armour?: number;
  min_evasion?: number;
  min_es?: number;
  max_price?: string | { amount: number; currency: string };
  indexed?: string;
  status?: "securable" | "available" | "onlineleague" | "online" | "any";
  sort?: Trade2SortOption | string;
  limit?: number;
  /** Max ms to block on rate-limit cooldowns before giving up (default 7000). */
  max_wait_ms?: number;
  execute?: boolean;
  live?: boolean;
  dataPath?: string;
}

export interface TradeBasesResult {
  executed: boolean;
  total: number | null;
  trade_url: string;
  live_url: string | null;
  league: string;
  derived_ilvl: number;
  ilvl_rationale: string;
  filters: string[];
  query: Record<string, unknown>;
  items: Trade2SearchItem[];
  resolved_stats: ResolvedTrade2Stat[];
  unresolved_stats: string[];
  warnings: string[];
  provenance: Trade2SearchProvenance | { engine: "exile-mcp"; source: "offline-url-builder"; league: string };
}

/**
 * Finds PoE2 crafting bases with mod-pool ilvl floor/sweetspot derivation,
 * Exceptional extra rune sockets or >20% quality filters, and uncorrupted/non-mirrored/non-sanctified guards.
 */
export async function findCraftingBases(
  params: FindCraftingBasesParams,
  opts: Trade2SearchOptions = {},
): Promise<TradeBasesResult> {
  const category = resolveSlotOrCategory(params.slot, params.category);
  if (!params.base_type?.trim() && !category) {
    throw new Error("poe2_trade_bases requires at least one of `base_type`, `category`, or `slot`.");
  }

  const pool = resolveBundledModPool(params.base_type ?? category ?? params.slot ?? "", params.dataPath);
  const explicitIlvl = params.target_ilvl ?? params.min_ilvl;
  const ilvlInfo =
    explicitIlvl != null && Number.isFinite(explicitIlvl)
      ? { ilvl: explicitIlvl, rationale: `Explicit target ilvl ${explicitIlvl}+.` }
      : deriveModPoolIlvl(pool, params.target_mods, params.use_sweetspot);

  const warnings: string[] = [];
  if (ilvlInfo.warning) warnings.push(ilvlInfo.warning);

  let minRuneSockets = params.min_rune_sockets;
  let minQuality = params.min_quality;
  if (params.exceptional) {
    const inferredCategory = category ?? (pool ? resolveTrade2Category(pool.itemClass) : undefined);
    const canHaveSockets = !inferredCategory || !NON_SOCKETABLE_CATEGORIES.has(inferredCategory);
    if (params.exceptional_mode === "quality" || !canHaveSockets) {
      minQuality = minQuality ?? 21;
    } else {
      const defaultExtra = inferredCategory && TWO_HANDED_CATEGORIES.has(inferredCategory) ? 3 : 2;
      minRuneSockets = minRuneSockets ?? defaultExtra;
    }
  }

  const stats: Trade2StatFilterInput[] = [];
  let fracturedFlag: boolean | undefined;
  const wantsWhiteOnly =
    params.white_only === true ||
    (params.white_only !== false &&
      !params.rarity &&
      !(params.target_mods?.length) &&
      !params.fractured_mod &&
      !params.exceptional);
  let rarity = params.rarity ?? (wantsWhiteOnly ? "normal" : "nonunique");
  if (params.fractured_mod) {
    stats.push(toStatFilterWithDomain(params.fractured_mod, "fractured"));
    fracturedFlag = true;
    if (rarity === "normal" || rarity === "magic") {
      rarity = "nonunique";
    }
  }

  const searchParams: Trade2SearchParams & { limit?: number } = {
    league: params.league,
    base_type: params.base_type,
    category,
    rarity,
    min_ilvl: ilvlInfo.ilvl,
    max_ilvl: params.max_ilvl,
    min_quality: minQuality,
    min_rune_sockets: minRuneSockets,
    min_charm_slots: params.min_charm_slots,
    min_armour: params.min_armour,
    min_evasion: params.min_evasion,
    min_es: params.min_es,
    ...(stats.length ? { stats } : {}),
    ...(fracturedFlag !== undefined ? { fractured: fracturedFlag } : {}),
    uncorrupted: params.uncorrupted ?? true,
    non_mirrored: params.non_mirrored ?? true,
    sanctified: params.sanctified ?? false,
    max_price: params.max_price,
    indexed: params.indexed,
    status: params.status,
    sort: params.sort ?? "price_asc",
    live: params.live,
  };

  if (params.execute === false) {
    const built = buildTrade2SearchUrl(searchParams, opts.defaultLeague);
    return {
      executed: false,
      total: null,
      trade_url: built.url,
      live_url: built.live_url ?? null,
      league: built.league,
      derived_ilvl: ilvlInfo.ilvl,
      ilvl_rationale: ilvlInfo.rationale,
      filters: built.filters,
      query: built.query,
      items: [],
      resolved_stats: built.resolved_stats ?? [],
      unresolved_stats: built.unresolved_stats ?? [],
      warnings: [...new Set([...warnings, ...(built.warnings ?? []), ...unresolvedStatsWarning(built.unresolved_stats ?? [])])],
      provenance: {
        engine: "exile-mcp",
        source: "offline-url-builder",
        league: built.league,
      },
    };
  }

  const builtMeta = buildTrade2SearchUrl(searchParams, opts.defaultLeague);
  const res = await searchTrade2({ ...searchParams, limit: params.limit, max_wait_ms: params.max_wait_ms }, opts);
  return {
    executed: true,
    total: res.total,
    trade_url: res.trade_url,
    live_url: res.live_url,
    league: res.league,
    derived_ilvl: ilvlInfo.ilvl,
    ilvl_rationale: ilvlInfo.rationale,
    filters: builtMeta.filters,
    query: builtMeta.query,
    items: res.items,
    resolved_stats: res.resolved_stats,
    unresolved_stats: res.unresolved_stats,
    warnings: [...new Set([...warnings, ...res.warnings, ...unresolvedStatsWarning(res.unresolved_stats)])],
    provenance: res.provenance,
  };
}

export interface FindCraftSnipesParams {
  league?: string;
  base_type?: string;
  category?: string;
  slot?: string;
  rarity?: "rare" | "magic" | "nonunique";
  min_ilvl?: number;
  keeper_mods?: Array<Trade2StatFilterInput | string>;
  optional_mods?: Array<Trade2StatFilterInput | string>;
  min_optional_match?: number;
  fractured_mod?: Trade2StatFilterInput | string;
  open_prefixes?: number;
  open_suffixes?: number;
  open_affixes?: number;
  fractured?: boolean;
  desecrated?: boolean;
  unrevealed?: boolean;
  uncorrupted?: boolean;
  non_mirrored?: boolean;
  sanctified?: boolean;
  exclude_mods?: Array<Trade2StatFilterInput | string>;
  min_dps?: number;
  min_pdps?: number;
  min_es?: number;
  min_spirit?: number;
  min_rune_sockets?: number;
  max_price?: string | { amount: number; currency: string };
  indexed?: string;
  status?: "securable" | "available" | "onlineleague" | "online" | "any";
  sort?: Trade2SortOption | string;
  limit?: number;
  /** Max ms to block on rate-limit cooldowns before giving up (default 7000). */
  max_wait_ms?: number;
  execute?: boolean;
  live?: boolean;
  dataPath?: string;
}

export interface CraftSnipeItemAnalysis {
  item: Trade2SearchItem;
  mod_counts: {
    fractured: number;
    explicit: number;
    desecrated: number;
    implicit: number;
  };
  validated_finish?: {
    open_prefixes: number;
    open_suffixes: number;
    recommended_action: string;
    rationale: string;
  };
}

export interface TradeCraftSnipeResult {
  executed: boolean;
  total: number | null;
  trade_url: string;
  live_url: string | null;
  league: string;
  filters: string[];
  query: Record<string, unknown>;
  items: CraftSnipeItemAnalysis[];
  rules_engine_guidance: string[];
  resolved_stats: ResolvedTrade2Stat[];
  unresolved_stats: string[];
  warnings: string[];
  provenance: Trade2SearchProvenance | { engine: "exile-mcp"; source: "offline-url-builder"; league: string };
}

function synthesizeItemTextForMidCraft(item: Trade2SearchItem, itemClassHint?: string): string {
  const lines: string[] = [];
  if (itemClassHint) lines.push(`Item Class: ${itemClassHint}`);
  lines.push("Rarity: Rare");
  if (item.name && item.name !== item.baseType) {
    lines.push(item.name);
  }
  lines.push(item.baseType || item.name || "Unknown Base");
  lines.push("--------");
  if (item.ilvl != null) lines.push(`Item Level: ${item.ilvl}`);
  if (item.quality > 0) lines.push(`Quality: +${item.quality}%`);
  if ((item.enchantMods ?? []).length > 0) {
    lines.push("--------");
    for (const ench of item.enchantMods ?? []) lines.push(`${ench} (enchant)`);
  }
  if (item.implicits.length > 0) {
    lines.push("--------");
    for (const imp of item.implicits) lines.push(`${imp} (implicit)`);
  }
  lines.push("--------");
  for (const frac of item.fracturedMods) lines.push(`${frac} (fractured)`);
  for (const exp of item.explicitMods) lines.push(exp);
  for (const des of item.desecratedMods) lines.push(`${des} (desecrated)`);
  if (item.corrupted) {
    lines.push("--------");
    lines.push("Corrupted");
  }
  return lines.join("\n");
}

function extractModLabel(m: Trade2StatFilterInput | string): string {
  if (typeof m === "string") return m;
  return m.text ?? m.stat ?? m.mod ?? m.name ?? m.id ?? "";
}

/**
 * Finds "finish-me" craft snipes with keeper mods, guaranteed open prefix/suffix/affix slots,
 * optional fractured/desecrated guards, and rules-engine-validated mid-craft finish strategies.
 */
export async function findCraftSnipes(
  params: FindCraftSnipesParams,
  opts: Trade2SearchOptions = {},
): Promise<TradeCraftSnipeResult> {
  const category = resolveSlotOrCategory(params.slot, params.category);
  if (!params.base_type?.trim() && !category && !(params.keeper_mods?.length || params.fractured_mod || params.optional_mods?.length)) {
    throw new Error("poe2_trade_craft_snipe requires a `base_type`, `category`/`slot`, or at least one keeper/fractured mod.");
  }

  const openAffixDefault =
    params.open_prefixes == null && params.open_suffixes == null && params.open_affixes == null
      ? 1
      : params.open_affixes;

  const stats: Array<Trade2StatFilterInput | string> = [...(params.keeper_mods ?? [])];
  let fracturedFlag = params.fractured;
  if (params.fractured_mod) {
    stats.push(toStatFilterWithDomain(params.fractured_mod, "fractured"));
    if (fracturedFlag === undefined) fracturedFlag = true;
  }

  const searchParams: Trade2SearchParams = {
    league: params.league,
    base_type: params.base_type,
    category,
    rarity: params.rarity ?? "rare",
    min_ilvl: params.min_ilvl ?? 78,
    ...(stats.length ? { stats } : {}),
    ...(params.optional_mods?.length ? { any_stats: params.optional_mods } : {}),
    min_any_match: params.min_optional_match,
    ...(params.exclude_mods?.length ? { exclude_stats: params.exclude_mods } : {}),
    open_prefixes: params.open_prefixes,
    open_suffixes: params.open_suffixes,
    open_affixes: openAffixDefault,
    fractured: fracturedFlag,
    desecrated: params.desecrated,
    unrevealed: params.unrevealed,
    uncorrupted: params.uncorrupted ?? true,
    non_mirrored: params.non_mirrored ?? true,
    sanctified: params.sanctified ?? false,
    min_dps: params.min_dps,
    min_pdps: params.min_pdps,
    min_es: params.min_es,
    min_spirit: params.min_spirit,
    min_rune_sockets: params.min_rune_sockets,
    max_price: params.max_price,
    indexed: params.indexed,
    status: params.status,
    sort: params.sort ?? "price_asc",
    live: params.live,
  };

  const keeperTargets = [
    ...(params.keeper_mods ?? []).map(extractModLabel),
    ...(params.optional_mods ?? []).map(extractModLabel),
    ...(params.fractured_mod ? [extractModLabel(params.fractured_mod)] : []),
  ].filter(Boolean);

  const rulesGuidance: string[] = [
    "Paste any listed item into `poe2_craft_next` before slamming to verify exact collateral-safe Omen/Exalt steps.",
  ];

  if (params.execute === false) {
    const built = buildTrade2SearchUrl(searchParams, opts.defaultLeague);
    return {
      executed: false,
      total: null,
      trade_url: built.url,
      live_url: built.live_url ?? null,
      league: built.league,
      filters: built.filters,
      query: built.query,
      items: [],
      rules_engine_guidance: rulesGuidance,
      resolved_stats: built.resolved_stats ?? [],
      unresolved_stats: built.unresolved_stats ?? [],
      warnings: [...new Set([...(built.warnings ?? []), ...unresolvedStatsWarning(built.unresolved_stats ?? [])])],
      provenance: {
        engine: "exile-mcp",
        source: "offline-url-builder",
        league: built.league,
      },
    };
  }

  const builtMeta = buildTrade2SearchUrl(searchParams, opts.defaultLeague);
  const res = await searchTrade2({ ...searchParams, limit: params.limit, max_wait_ms: params.max_wait_ms }, opts);

  const analyzedItems: CraftSnipeItemAnalysis[] = res.items.map((item) => {
    const pool = resolveBundledModPool(item.baseType || params.base_type || category || "", params.dataPath);
    let validatedFinish: CraftSnipeItemAnalysis["validated_finish"];
    if (pool && keeperTargets.length > 0) {
      try {
        const synthesized = synthesizeItemTextForMidCraft(item, pool.itemClass);
        const advice = adviseMidCraft({
          item_text: synthesized,
          pool,
          targets: keeperTargets,
        });
        validatedFinish = {
          open_prefixes: advice.open_prefixes,
          open_suffixes: advice.open_suffixes,
          recommended_action: advice.recommended_action,
          rationale: advice.collateral_risk,
        };
      } catch {
        // Leave validatedFinish undefined if pool/mod classification fails on an unusual item
      }
    }

    return {
      item,
      mod_counts: {
        fractured: item.fracturedMods.length,
        explicit: item.explicitMods.length,
        desecrated: item.desecratedMods.length,
        implicit: item.implicits.length,
      },
      ...(validatedFinish ? { validated_finish: validatedFinish } : {}),
    };
  });

  return {
    executed: true,
    total: res.total,
    trade_url: res.trade_url,
    live_url: res.live_url,
    league: res.league,
    filters: builtMeta.filters,
    query: builtMeta.query,
    items: analyzedItems,
    rules_engine_guidance: rulesGuidance,
    resolved_stats: res.resolved_stats,
    unresolved_stats: res.unresolved_stats,
    warnings: [...new Set([...res.warnings, ...unresolvedStatsWarning(res.unresolved_stats)])],
    provenance: res.provenance,
  };
}

export interface FindCraftFixSnipesParams {
  league?: string;
  base_type?: string;
  category?: string;
  slot?: string;
  fix_method?: "forgemark" | "bloodvial" | "any";
  forgemark_tier?: "standard" | "greater" | "perfect";
  min_ilvl?: number;
  max_ilvl?: number;
  keeper_mods?: Array<Trade2StatFilterInput | string>;
  optional_mods?: Array<Trade2StatFilterInput | string>;
  min_optional_match?: number;
  junk_mods?: Array<Trade2StatFilterInput | string>;
  target_replacement_mods?: string[];
  exclude_locked_sockets?: boolean;
  exclude_base_types?: string[];
  min_dps?: number;
  min_pdps?: number;
  min_es?: number;
  min_spirit?: number;
  min_rune_sockets?: number;
  max_price?: string | { amount: number; currency: string };
  indexed?: string;
  status?: "securable" | "available" | "onlineleague" | "online" | "any";
  sort?: Trade2SortOption | string;
  limit?: number;
  /** Max ms to block on rate-limit cooldowns before giving up (default 7000). */
  max_wait_ms?: number;
  execute?: boolean;
  live?: boolean;
  dataPath?: string;
}

export interface CraftFixPlan {
  method: "forgemark" | "bloodvial" | "annul_or_chaos";
  recommended_currency: string;
  class_legal_currencies: string[];
  estimated_hit_probability: number | null;
  expected_attempts: number | null;
  min_mod_level: number | null;
  target_mod_evaluated: string | null;
  fixable_junk_mods: string[];
  desecrated_blocker_warning?: string;
  steps: string[];
  score: number;
}

export interface CraftFixSnipeItemAnalysis {
  item: Trade2SearchItem;
  eligible_for_reforge: boolean;
  ineligible_reason?: string;
  mod_counts: {
    fractured: number;
    explicit: number;
    desecrated: number;
    crafted: number;
    implicit: number;
  };
  advice: {
    open_prefixes: number;
    open_suffixes: number;
    recommended_action: string;
    collateral_risk: string;
  } | null;
  fix_plan: CraftFixPlan;
}

export interface TradeCraftFixSnipeResult {
  executed: boolean;
  total: number | null;
  trade_url: string;
  live_url: string | null;
  league: string;
  fix_method: "forgemark" | "bloodvial" | "any";
  filters: string[];
  query: Record<string, unknown>;
  items: CraftFixSnipeItemAnalysis[];
  rules_engine_guidance: string[];
  resolved_stats: ResolvedTrade2Stat[];
  unresolved_stats: string[];
  warnings: string[];
  provenance: Trade2SearchProvenance | { engine: "exile-mcp"; source: "offline-url-builder"; league: string };
}

const JUNK_MOD_PATTERNS: readonly RegExp[] = [
  /light radius/i,
  /stun recovery|block and stun/i,
  /reflects \d+ .* damage to attackers/i,
  /life regeneration per second/i,
  /accuracy rating/i,
  /reduced attribute requirements/i,
  /mana gained on kill|life gained on kill/i,
  /charm charges gained/i,
];

function detectFixableJunkMods(
  item: Trade2SearchItem,
  keeperTargets: string[],
  explicitJunkLabels: string[],
): string[] {
  const keeperLower = keeperTargets.map((t) => t.toLowerCase().replace(/^#+\s*%?\s*/, ""));
  const junkLower = explicitJunkLabels.map((t) => t.toLowerCase().replace(/^#+\s*%?\s*/, ""));
  const out: string[] = [];

  for (const mod of item.explicitMods) {
    const lower = mod.toLowerCase();
    const isExplicitJunk = junkLower.some((j) => j.length > 2 && lower.includes(j));
    const matchesKeeper = keeperLower.some((k) => k.length > 2 && lower.includes(k));
    if (isExplicitJunk && !matchesKeeper) {
      out.push(mod);
      continue;
    }
    if (matchesKeeper) continue;
    if (JUNK_MOD_PATTERNS.some((re) => re.test(mod))) {
      out.push(mod);
      continue;
    }
    // Low flat roll heuristic on explicit mod lines (e.g., "+8 to maximum Life", "12% increased ...")
    const numMatch = mod.match(/(\d+(?:\.\d+)?)/);
    if (numMatch) {
      const val = Number(numMatch[1]);
      if (
        (/\bto (?:strength|dexterity|intelligence|all attributes)\b/i.test(mod) && val <= 14) ||
        (/\bto maximum (?:life|mana)\b/i.test(mod) && val <= 35) ||
        (/\bto (?:fire|cold|lightning|chaos) resistance\b/i.test(mod) && val <= 15)
      ) {
        out.push(mod);
      }
    }
  }
  return out;
}

/**
 * Snipes unfractured, uncorrupted, non-mirrored, non-sanctified Rare items carrying keeper mods
 * plus 1-2 fixable junk mods, and validates Conquerors 1.0 Forgemark / Bloodvial / mid-craft fix plans.
 */
export async function findCraftFixSnipes(
  params: FindCraftFixSnipesParams,
  opts: Trade2SearchOptions = {},
): Promise<TradeCraftFixSnipeResult> {
  const category = resolveSlotOrCategory(params.slot, params.category);
  if (
    !params.base_type?.trim() &&
    !category &&
    !(params.keeper_mods?.length || params.optional_mods?.length || params.junk_mods?.length)
  ) {
    throw new Error(
      "poe2_trade_craft_fix_snipe requires a `base_type`, `category`/`slot`, or at least one keeper/junk mod.",
    );
  }

  const fixMethod: "forgemark" | "bloodvial" | "any" = params.fix_method ?? "any";
  const stats: Array<Trade2StatFilterInput | string> = [
    ...(params.keeper_mods ?? []),
    ...(params.junk_mods ?? []),
  ];

  const derivedMinIlvl =
    fixMethod === "bloodvial"
      ? Math.max(params.min_ilvl ?? 65, 65)
      : params.min_ilvl ?? (params.forgemark_tier === "standard" ? undefined : 65);
  const derivedMaxIlvl =
    params.max_ilvl ?? (params.forgemark_tier === "standard" ? 64 : undefined);

  const searchParams: Trade2SearchParams = {
    league: params.league,
    base_type: params.base_type,
    category,
    rarity: "rare",
    min_ilvl: derivedMinIlvl,
    max_ilvl: derivedMaxIlvl,
    ...(stats.length ? { stats } : {}),
    ...(params.optional_mods?.length ? { any_stats: params.optional_mods } : {}),
    min_any_match: params.min_optional_match,
    fractured: false,
    uncorrupted: true,
    non_mirrored: true,
    sanctified: false,
    exclude_locked_sockets: params.exclude_locked_sockets,
    exclude_base_types: params.exclude_base_types,
    min_dps: params.min_dps,
    min_pdps: params.min_pdps,
    min_es: params.min_es,
    min_spirit: params.min_spirit,
    min_rune_sockets: params.min_rune_sockets,
    max_price: params.max_price,
    indexed: params.indexed,
    status: params.status,
    sort: params.sort ?? "price_asc",
    live: params.live,
  };

  const keeperTargets = [
    ...(params.keeper_mods ?? []).map(extractModLabel),
    ...(params.optional_mods ?? []).map(extractModLabel),
  ].filter(Boolean);
  const junkLabels = (params.junk_mods ?? []).map(extractModLabel).filter(Boolean);
  const replacementTargets = (params.target_replacement_mods ?? []).filter(Boolean);

  const rulesGuidance: string[] = [
    "Forgemarks and Bloodvials require unfractured, uncorrupted, non-mirrored, non-sanctified Rare items.",
    "Varric's Reforging Bench allows 1 Reforge per item; replaced mods become Fractured.",
    "Desecrated mods cannot be fractured by Forgemarks or Bloodvials; Bloodvials (ilvl 65+) target suffixes only.",
    "Paste any sniped item into `poe2_craft_next` before slamming to verify collateral-safe steps.",
  ];

  if (params.execute === false) {
    const built = buildTrade2SearchUrl(searchParams, opts.defaultLeague);
    return {
      executed: false,
      total: null,
      trade_url: built.url,
      live_url: built.live_url ?? null,
      league: built.league,
      fix_method: fixMethod,
      filters: built.filters,
      query: built.query,
      items: [],
      rules_engine_guidance: rulesGuidance,
      resolved_stats: built.resolved_stats ?? [],
      unresolved_stats: built.unresolved_stats ?? [],
      warnings: [...new Set([...(built.warnings ?? []), ...unresolvedStatsWarning(built.unresolved_stats ?? [])])],
      provenance: {
        engine: "exile-mcp",
        source: "offline-url-builder",
        league: built.league,
      },
    };
  }

  const builtMeta = buildTrade2SearchUrl(searchParams, opts.defaultLeague);
  const res = await searchTrade2({ ...searchParams, limit: params.limit, max_wait_ms: params.max_wait_ms }, opts);

  const analyzed: CraftFixSnipeItemAnalysis[] = res.items.map((item) => {
    const pool = resolveBundledModPool(item.baseType || params.base_type || category || "", params.dataPath);
    const itemClass = pool?.itemClass ?? "";
    const ilvl = item.ilvl ?? derivedMinIlvl ?? 82;

    const eligible =
      item.fracturedMods.length === 0 &&
      !item.corrupted &&
      !item.mirrored &&
      !item.sanctified;
    const ineligibleReason = !eligible
      ? item.fracturedMods.length > 0
        ? "Already fractured — ineligible for Varric's Reforging Bench."
        : "Corrupted, mirrored, or sanctified — cannot be modified or reforged."
      : undefined;

    const junkMods = detectFixableJunkMods(item, keeperTargets, junkLabels);
    const desecratedWarning =
      item.desecratedMods.length > 0
        ? `Item has ${item.desecratedMods.length} Desecrated mod(s); Desecrated mods cannot be fractured via Forgemarks or Bloodvials.`
        : undefined;

    const legalForgemarks = findMatchingForgemarks(itemClass, ilvl).filter((fm) => fm.tier !== "upgrading");
    const legalBloodvials = findMatchingBloodvials(itemClass, ilvl);
    const preferredTier = params.forgemark_tier ?? (ilvl <= 64 ? "standard" : "perfect");
    const chosenForgemark =
      legalForgemarks.find((fm) => fm.tier === preferredTier) ??
      legalForgemarks[0] ??
      null;
    const chosenBloodvial = legalBloodvials[0] ?? null;

    let chosenMethod: CraftFixPlan["method"] = "annul_or_chaos";
    let recommendedCurrency = "Orb of Annulment / Chaos Orb";
    let classLegalNames: string[] = [];
    let leverKey: string | null = null;
    if (eligible && (fixMethod === "bloodvial" || (fixMethod === "any" && chosenBloodvial && junkMods.length <= 1 && replacementTargets.some((t) => /res|crit|speed|attribute|spirit/i.test(t))))) {
      if (chosenBloodvial) {
        chosenMethod = "bloodvial";
        recommendedCurrency = chosenBloodvial.name;
        classLegalNames = legalBloodvials.map((b) => b.name);
        leverKey = chosenBloodvial.name;
      }
    }
    if (eligible && chosenMethod === "annul_or_chaos" && fixMethod !== "bloodvial" && chosenForgemark) {
      chosenMethod = "forgemark";
      recommendedCurrency = chosenForgemark.name;
      classLegalNames = legalForgemarks.map((f) => f.name);
      leverKey = chosenForgemark.name;
    } else if (eligible && fixMethod === "bloodvial" && chosenBloodvial) {
      chosenMethod = "bloodvial";
      recommendedCurrency = chosenBloodvial.name;
      classLegalNames = legalBloodvials.map((b) => b.name);
      leverKey = chosenBloodvial.name;
    }

    let adviceSummary: CraftFixSnipeItemAnalysis["advice"] = null;
    const steps: string[] = [];
    if (pool) {
      try {
        const synthesized = synthesizeItemTextForMidCraft(item, pool.itemClass);
        const advice = adviseMidCraft({
          item_text: synthesized,
          pool,
          targets: replacementTargets.length ? replacementTargets : keeperTargets,
        });
        adviceSummary = {
          open_prefixes: advice.open_prefixes,
          open_suffixes: advice.open_suffixes,
          recommended_action: advice.recommended_action,
          collateral_risk: advice.collateral_risk,
        };
        if (advice.recommended_action) {
          steps.push(`Rules engine: ${advice.recommended_action}`);
        }
      } catch {
        // Ignore parser edge cases on unusual item snapshots
      }
    }

    const evalTarget = replacementTargets[0] ?? keeperTargets[0] ?? null;
    let estHitProb: number | null = null;
    let expAttempts: number | null = null;
    let minModLevel: number | null = null;
    if (eligible && pool && evalTarget && leverKey) {
      try {
        const odds = computeCraftOdds({
          pool,
          ilvl,
          target: evalTarget,
          lever: leverKey,
        });
        estHitProb = Number(odds.hitProbability.toFixed(4));
        expAttempts = odds.expectedAttempts;
        minModLevel = odds.minModLevel;
      } catch {
        // Ignore if replacement target does not resolve cleanly in pool
      }
    }

    if (eligible) {
      if (chosenMethod === "forgemark" && chosenForgemark) {
        steps.unshift(
          `Use ${chosenForgemark.name} at Varric's Reforging Bench (mod floor ${chosenForgemark.minModLevel}, 1 reforge max; replacement mod becomes Fractured).`,
        );
      } else if (chosenMethod === "bloodvial" && chosenBloodvial) {
        steps.unshift(
          `Use ${chosenBloodvial.name} at Varric's Reforging Bench to replace a bad suffix (suffix-only, mod floor 65, Fractured result).`,
        );
      }
      if (junkMods.length > 0) {
        steps.push(`Target junk mod(s) for removal: ${junkMods.slice(0, 2).join("; ")}.`);
      }
    } else if (ineligibleReason) {
      steps.push(ineligibleReason);
    }

    // Score higher when item is eligible, has 1-2 clean junk mods to fix, high hit odds, and no desecrated blockers
    let score = eligible ? 100 : -100;
    if (junkMods.length >= 1 && junkMods.length <= 2) score += 35;
    else if (junkMods.length > 2) score += 10;
    if (chosenMethod === "forgemark" || chosenMethod === "bloodvial") score += 25;
    if (item.desecratedMods.length > 0) score -= 20;
    if (estHitProb != null) score += Math.round(estHitProb * 50);

    return {
      item,
      eligible_for_reforge: eligible,
      ...(ineligibleReason ? { ineligible_reason: ineligibleReason } : {}),
      mod_counts: {
        fractured: item.fracturedMods.length,
        explicit: item.explicitMods.length,
        desecrated: item.desecratedMods.length,
        crafted: item.craftedMods?.length ?? 0,
        implicit: item.implicits.length,
      },
      advice: adviceSummary,
      fix_plan: {
        method: chosenMethod,
        recommended_currency: recommendedCurrency,
        class_legal_currencies: classLegalNames,
        estimated_hit_probability: estHitProb,
        expected_attempts: expAttempts,
        min_mod_level: minModLevel,
        target_mod_evaluated: evalTarget,
        fixable_junk_mods: junkMods,
        ...(desecratedWarning ? { desecrated_blocker_warning: desecratedWarning } : {}),
        steps,
        score,
      },
    };
  });

  analyzed.sort((a, b) => b.fix_plan.score - a.fix_plan.score);

  return {
    executed: true,
    total: res.total,
    trade_url: res.trade_url,
    live_url: res.live_url,
    league: res.league,
    fix_method: fixMethod,
    filters: builtMeta.filters,
    query: builtMeta.query,
    items: analyzed,
    rules_engine_guidance: rulesGuidance,
    resolved_stats: res.resolved_stats,
    unresolved_stats: res.unresolved_stats,
    warnings: [...new Set([...res.warnings, ...unresolvedStatsWarning(res.unresolved_stats)])],
    provenance: res.provenance,
  };
}

export type UpgradePreset =
  | "bow"
  | "quiver"
  | "subterfuge_helm"
  | "spirit_hybrid_chest"
  | "attack_ring"
  | "amulet"
  | "charm_belt"
  | "jewel";

export interface FindPobUpgradesParams {
  code_or_xml: string;
  slot: string;
  budget_div?: number;
  max_price?: string | { amount: number; currency: string };
  preset?: UpgradePreset | string;
  league?: string;
  include_resists?: boolean;
  include_attributes?: boolean;
  preserve_baseline?: boolean;
  status?: "securable" | "available" | "onlineleague" | "online" | "any";
  rarity?: "normal" | "magic" | "rare" | "unique" | "nonunique";
  sort?: Trade2SortOption | string;
  limit?: number;
  /** Max ms to block on rate-limit cooldowns before giving up (default 7000). */
  max_wait_ms?: number;
  execute?: boolean;
  live?: boolean;
  /** Restricts listings to one defence profile; "any" disables it. Defaults to the equipped item's base. */
  defence_profile?: DefenceOverride;
  /** Fetch listings spread evenly across the sorted results instead of the first ones. */
  spread_sample?: boolean;
  assume_quest_rewards?: boolean;
}

export interface SlotItemMetrics {
  es: number;
  evasion: number;
  armour: number;
  spirit: number;
  dps: number;
  pdps: number;
  quality: number;
  block: number;
  charmSlots: number;
  moveSpeed: number;
  fireRes: number;
  coldRes: number;
  lightningRes: number;
  chaosRes: number;
  str: number;
  dex: number;
  int: number;
}

export interface PobUpgradeDeficits {
  fireRes: number;
  coldRes: number;
  lightningRes: number;
  chaosRes: number;
  str: number;
  dex: number;
  int: number;
  spirit: number;
}

export interface ExposureOvercapDeficits {
  fireRes: number;
  coldRes: number;
  lightningRes: number;
}

export interface TradeUpgradeResult {
  executed: boolean;
  slot: string;
  category: string;
  build_flags: {
    ascendancy: string;
    level: number;
    main_skill: string | null;
    is_ci: boolean;
    subterfuge_mask: boolean;
    giants_blood: boolean;
    kalandra_touch_mirrored: boolean;
    dominant_profile: string;
    archetype: "attack" | "caster" | "minion" | "trap" | "bleed" | "ignite" | "poison" | "dot" | "chaos";
  };
  current_slot_metrics: SlotItemMetrics | null;
  post_removal_deficits: PobUpgradeDeficits;
  exposure_overcap_deficits: ExposureOvercapDeficits;
  exposure_warning: string | null;
  next_action?: string;
  total: number | null;
  trade_url: string;
  full_weighted_trade_url: string;
  live_url: string | null;
  league: string;
  filters: string[];
  query: Record<string, unknown>;
  items: Trade2SearchItem[];
  resolved_stats: ResolvedTrade2Stat[];
  unresolved_stats: string[];
  warnings: string[];
  defence: {
    applied_profile: ItemDefenceProfile | null;
    applied_from: "override" | "current_item" | "none";
    current_base: string | null;
  };
  provenance: Trade2SearchProvenance | { engine: "exile-mcp"; source: "offline-url-builder"; league: string };
}

const SUBTERFUGE_MASK_NODE_ID = 55193;
const GIANTS_BLOOD_NODE_ID = 32349;

const BASE_TYPE_TO_CATEGORY: Readonly<Record<string, string>> = {
  quiver: "armour.quiver",
  focus: "armour.focus",
  shield: "armour.shield",
  bow: "weapon.bow",
  crossbow: "weapon.crossbow",
  wand: "weapon.wand",
  sceptre: "weapon.sceptre",
  spear: "weapon.spear",
  dagger: "weapon.dagger",
  claw: "weapon.claw",
  flail: "weapon.flail",
  trap: "weapon.trap",
  talisman: "weapon.talisman",
  "one hand sword": "weapon.onesword",
  "two hand sword": "weapon.twosword",
  "one hand axe": "weapon.oneaxe",
  "two hand axe": "weapon.twoaxe",
  "one hand mace": "weapon.onemace",
  "two hand mace": "weapon.twomace",
};

const CANONICAL_SLOT_NAMES: Record<string, string> = {
  helmet: "Helmet",
  helm: "Helmet",
  "body armour": "Body Armour",
  "body armor": "Body Armour",
  chest: "Body Armour",
  gloves: "Gloves",
  boots: "Boots",
  amulet: "Amulet",
  "ring 1": "Ring 1",
  ring1: "Ring 1",
  "ring 2": "Ring 2",
  ring2: "Ring 2",
  belt: "Belt",
  "weapon 1": "Weapon 1",
  weapon1: "Weapon 1",
  "weapon 2": "Weapon 2",
  weapon2: "Weapon 2",
  quiver: "Quiver",
  focus: "Focus",
  shield: "Shield",
  buckler: "Buckler",
  bow: "Bow",
  crossbow: "Crossbow",
  wand: "Wand",
  staff: "Staff",
  quarterstaff: "Quarterstaff",
  sceptre: "Sceptre",
  spear: "Spear",
  trap: "Trap",
  jewel: "Jewel",
};

const POB_SLOT_LOOKUP_ALIASES: Readonly<Record<string, string>> = {
  quiver: "Weapon 2",
  focus: "Weapon 2",
  shield: "Weapon 2",
  buckler: "Weapon 2",
  bow: "Weapon 1",
  crossbow: "Weapon 1",
  wand: "Weapon 1",
  staff: "Weapon 1",
  quarterstaff: "Weapon 1",
  sceptre: "Weapon 1",
  spear: "Weapon 1",
  trap: "Weapon 1",
};

function normalizeSlotName(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
  return CANONICAL_SLOT_NAMES[key] ?? raw.trim();
}

function resolvePobSlotForLookup(slot: string): string {
  return POB_SLOT_LOOKUP_ALIASES[slot.trim().toLowerCase()] ?? slot;
}

export function extractSlotItemMetrics(item: PobItemSlot | undefined): SlotItemMetrics | null {
  if (!item) return null;
  const header = extractItemHeaderMetrics(item.raw);
  const metrics: SlotItemMetrics = {
    es: 0,
    evasion: 0,
    armour: 0,
    spirit: header.spirit ?? 0,
    dps: header.dps ?? 0,
    pdps: header.pdps ?? 0,
    quality: item.quality ?? 0,
    block: 0,
    charmSlots: header.charmSlots ?? 0,
    moveSpeed: 0,
    fireRes: 0,
    coldRes: 0,
    lightningRes: 0,
    chaosRes: 0,
    str: 0,
    dex: 0,
    int: 0,
  };

  for (const rawLine of item.raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    const qM = line.match(/^Quality:\s*\+?(\d+)%/i);
    if (qM) metrics.quality = Number(qM[1]);
    const esM = line.match(/^Energy Shield:\s*(\d+)/i);
    if (esM) metrics.es = Number(esM[1]);
    const evM = line.match(/^Evasion(?:\s+Rating)?:\s*(\d+)/i);
    if (evM) metrics.evasion = Number(evM[1]);
    const arM = line.match(/^Armour:\s*(\d+)/i);
    if (arM) metrics.armour = Number(arM[1]);
    const blkM = line.match(/^Block Chance:\s*(\d+(?:\.\d+)?)%?/i);
    if (blkM) metrics.block = Number(blkM[1]);
  }

  const BARE_RUNE_STATS: Readonly<Record<string, string>> = {
    "desert rune": "+14% to Fire Resistance",
    "glacial rune": "+14% to Cold Resistance",
    "storm rune": "+14% to Lightning Resistance",
    "soul core of tacati": "+13% to Chaos Resistance",
    "soul core of citaqualotl": "+6% to all Elemental Resistances",
    "robust rune": "+15 to Strength",
    "adept rune": "+15 to Dexterity",
    "resolve rune": "+15 to Intelligence",
  };
  const runeLines = (item.runes ?? []).map((r) => BARE_RUNE_STATS[r.trim().toLowerCase()] ?? r);
  const allMods = [...(item.implicits ?? []), ...(item.explicits ?? []), ...runeLines];
  let modSpirit = 0;
  for (const mod of allMods) {
    const numM = mod.match(/-?\d+(?:\.\d+)?/);
    const val = numM ? Number(numM[0]) : 0;
    if (!Number.isFinite(val)) continue;
    const resMatch = mod.match(/to\s+(.+?)\s+Resistances?\b/i);
    if (resMatch) {
      const what = resMatch[1]!.toLowerCase();
      if (/\ball elemental\b/.test(what)) {
        metrics.fireRes += val;
        metrics.coldRes += val;
        metrics.lightningRes += val;
      } else {
        if (/\bfire\b/.test(what)) metrics.fireRes += val;
        if (/\bcold\b/.test(what)) metrics.coldRes += val;
        if (/\blightning\b/.test(what)) metrics.lightningRes += val;
        if (/\bchaos\b/.test(what)) metrics.chaosRes += val;
      }
    }

    if (/to all Attributes/i.test(mod)) {
      metrics.str += val;
      metrics.dex += val;
      metrics.int += val;
    } else if (/\bto\b/i.test(mod) && /\b(?:Strength|Dexterity|Intelligence)\b/i.test(mod)) {
      if (/\bstrength\b/i.test(mod)) metrics.str += val;
      if (/\bdexterity\b/i.test(mod)) metrics.dex += val;
      if (/\bintelligence\b/i.test(mod)) metrics.int += val;
    }

    if (/to Spirit/i.test(mod)) modSpirit += val;
    if (/Has\s+(\d+)\s+Charm\s+Slot|\+(\d+)\s+(?:to\s+)?Charm\s+Slot/i.test(mod)) {
      metrics.charmSlots = Math.max(metrics.charmSlots, val);
    }
    if (/increased Movement Speed/i.test(mod)) metrics.moveSpeed += val;
  }
  metrics.spirit = Math.max(metrics.spirit, modSpirit);

  return metrics;
}

function inferWeaponCategory(baseName: string | undefined, mainSkill: string | null): string | null {
  const base = baseName ? lookupBase(baseName) : undefined;
  if (base) {
    const t = base.type.toLowerCase();
    if (t === "staff") {
      return base.subType?.toLowerCase() === "warstaff" || base.tags.includes("warstaff")
        ? "weapon.warstaff"
        : "weapon.staff";
    }
    if (t === "shield") {
      return base.tags.includes("buckler") ? "armour.buckler" : "armour.shield";
    }
    const mapped = BASE_TYPE_TO_CATEGORY[t];
    if (mapped) return mapped;
  }
  const b = (baseName ?? "").toLowerCase();
  if (/quiver/i.test(b)) return "armour.quiver";
  if (/crossbow|cannon/i.test(b)) return "weapon.crossbow";
  if (/bow/i.test(b)) return "weapon.bow";
  if (/quarterstaff|warstaff/i.test(b)) return "weapon.warstaff";
  if (/staff/i.test(b)) return "weapon.staff";
  if (/wand/i.test(b)) return "weapon.wand";
  if (/sceptre|scepter/i.test(b)) return "weapon.sceptre";
  if (/focus/i.test(b)) return "armour.focus";
  if (/buckler/i.test(b)) return "armour.buckler";
  if (/shield|targe/i.test(b)) return "armour.shield";
  if (/spear/i.test(b)) return "weapon.spear";
  if (/dagger/i.test(b)) return "weapon.dagger";
  if (/trap/i.test(b)) return "weapon.trap";
  if (/talisman/i.test(b)) return "weapon.talisman";
  if (/(?:two[\s-]?hand|2h|great)\s*mace|greathammer|greatclub|\bmaul\b/i.test(b)) return "weapon.twomace";
  if (/mace/i.test(b)) return "weapon.onemace";
  if (/(?:two[\s-]?hand|2h|great)\s*sword|longsword|claymore|flamberge|montante|khanda/i.test(b)) return "weapon.twosword";
  if (/sword|blade/i.test(b)) return "weapon.onesword";
  if (/(?:two[\s-]?hand|2h|great)\s*axe|halberd|glaive/i.test(b)) return "weapon.twoaxe";
  if (/axe/i.test(b)) return "weapon.oneaxe";
  if (/flail/i.test(b)) return "weapon.flail";
  if (/claw/i.test(b)) return "weapon.claw";
  if (mainSkill && /arrow|shot|rain|salvo|barrage/i.test(mainSkill)) return "weapon.bow";
  if (mainSkill && /trap/i.test(mainSkill)) return "weapon.trap";
  if (mainSkill && /spark|orb|arc|fireball|comet|frost|ess|hex|curse|minion|skeleton/i.test(mainSkill)) return "weapon.wand";
  return null;
}

type BuildArchetype = "attack" | "caster" | "minion" | "trap" | "bleed" | "ignite" | "poison" | "dot" | "chaos";

function isDotArchetype(archetype: BuildArchetype): boolean {
  return archetype === "bleed" || archetype === "ignite" || archetype === "poison" || archetype === "dot" || archetype === "chaos";
}

function inferBuildArchetype(
  build: ParsedPobBuild,
  weapon1?: PobItemSlot,
  dominantProfile?: string,
): BuildArchetype {
  const skill = (build.mainSkill ?? "").toLowerCase();
  const base = (weapon1?.base ?? "").toLowerCase();
  if (dominantProfile === "bleed_dot") return "bleed";
  if (dominantProfile === "ignite_dot") return "ignite";
  if (dominantProfile === "poison_dot") return "poison";
  if (dominantProfile === "dot") return "dot";
  if (/trap/i.test(skill) || /trap/i.test(base)) return "trap";
  if (/minion|skeleton|raging spirit|zombie|spectre|arsonist/i.test(skill) || /sceptre/i.test(base)) return "minion";
  if (/essence drain|contagion|soulrend|blight|dark effigy|despair|decay/i.test(skill)) return "chaos";
  if (/bleed|haemorrhage|eviscerate|blood hunt/i.test(skill)) return "bleed";
  if (/ignite|incinerate|flame wall/i.test(skill)) return "ignite";
  if (/poison|plague|viper|gas arrow|toxic/i.test(skill)) return "poison";
  if (/wand|staff|focus/i.test(base) || /spark|orb|arc|comet|fireball|frostbolt|ice nova/i.test(skill)) {
    return "caster";
  }
  return "attack";
}

export function detectSubterfugeMask(build: ParsedPobBuild): boolean {
  if (build.passiveNodeIds.includes(SUBTERFUGE_MASK_NODE_ID)) return true;
  for (const item of build.items) {
    if (item.isSwap) continue;
    for (const m of [...(item.implicits ?? []), ...(item.explicits ?? [])]) {
      if (/Allocates\s+Subterfuge\s+Mask/i.test(m)) return true;
    }
  }
  return false;
}

export function detectGiantsBlood(build: ParsedPobBuild): boolean {
  return build.passiveNodeIds.includes(GIANTS_BLOOD_NODE_ID);
}

const KALANDRA_TOUCH_RE = /kalandra(?:'|&apos;|&#0*39;|&#x0*27;|\u2019)?s\s+touch/i;

function isKalandrasTouch(item: PobItemSlot | undefined): boolean {
  return Boolean(item && KALANDRA_TOUCH_RE.test(`${item.name} ${item.base}`));
}

const roundRes = (n: number): number => Math.round(n * 10) / 10;

/**
 * PoB2-aware slot upgrade finder: detects Subterfuge Mask, CI, Kalandra's Touch,
 * computes post-removal resist/attribute/spirit deficits (plus PoE2 1.0 -30% Exposure overcap gaps)
 * and slot baseline floors, synthesizes T1-normalized weighted Trade2 queries, and scores live listings.
 */
export async function findPobUpgrades(
  params: FindPobUpgradesParams,
  opts: Trade2SearchOptions = {},
): Promise<TradeUpgradeResult> {
  if (!params.code_or_xml?.trim()) {
    throw new Error("poe2_trade_upgrade requires `code_or_xml` (PoB2 code, XML, URL, or file path).");
  }
  const slot = normalizeSlotName(params.slot);
  const build = parsePobBuild(params.code_or_xml, { assumeQuestRewards: params.assume_quest_rewards !== false });
  const audit = auditPobBuild(build);
  const spirit = solveBuildSpirit(build);

  const activeItems = build.items.filter((i) => !i.isSwap);
  const ring1 = activeItems.find((i) => /^ring\s*1$/i.test(i.slot));
  const ring2 = activeItems.find((i) => /^ring\s*2$/i.test(i.slot));
  const isRing1Kalandra = isKalandrasTouch(ring1);
  const isRing2Kalandra = isKalandrasTouch(ring2);
  const kalandraSlot =
    isRing1Kalandra && !isRing2Kalandra
      ? "Ring 1"
      : isRing2Kalandra && !isRing1Kalandra
        ? "Ring 2"
        : null;
  const mirroredRingSlot =
    kalandraSlot === "Ring 1" ? "Ring 2" : kalandraSlot === "Ring 2" ? "Ring 1" : null;
  const hasOppositeRingToMirror =
    mirroredRingSlot === "Ring 1" ? Boolean(ring1) : mirroredRingSlot === "Ring 2" ? Boolean(ring2) : false;
  const kalandraTouchEquipped = Boolean(kalandraSlot && hasOppositeRingToMirror);
  const slotIsMirrored =
    kalandraTouchEquipped &&
    (slot === mirroredRingSlot || slot.toLowerCase() === "ring");

  const weapon1 = activeItems.find((i) => i.slot === "Weapon 1");
  const lookupSlot =
    slot.toLowerCase() === "ring" && mirroredRingSlot
      ? mirroredRingSlot
      : resolvePobSlotForLookup(slot);
  const curItem = activeItems.find((i) => i.slot.toLowerCase() === lookupSlot.toLowerCase());
  const cur = extractSlotItemMetrics(curItem);
  const defence = resolveDefenceProfile(params.defence_profile, curItem?.base);
  const defenceInfo = {
    applied_profile: defence.profile,
    applied_from: defence.source,
    current_base: curItem?.base || null,
  };
  // Attributes are only enforced when the PoB export carries them.
  const attributeLimits = {
    ...(typeof build.stats.Str === "number" ? { str: build.stats.Str } : {}),
    ...(typeof build.stats.Dex === "number" ? { dex: build.stats.Dex } : {}),
    ...(typeof build.stats.Int === "number" ? { int: build.stats.Int } : {}),
  };

  const isCI = audit.stats.is_ci;
  const subterfugeMask = detectSubterfugeMask(build);
  const giantsBlood = detectGiantsBlood(build);
  const dominantProfile = audit.stats.damage_breakdown.dominant_profile;
  const archetype = inferBuildArchetype(build, weapon1, dominantProfile);
  const dotBuild = isDotArchetype(archetype);

  const str = pickStat(build.stats, "Str");
  const dex = pickStat(build.stats, "Dex");
  const intStat = pickStat(build.stats, "Int");
  const reqStr = pickStat(build.stats, "ReqStr");
  const reqDex = pickStat(build.stats, "ReqDex");
  const reqInt = pickStat(build.stats, "ReqInt");

  const uncappedFireRes = audit.stats.fire_res_uncapped ?? audit.stats.fire_res;
  const uncappedColdRes = audit.stats.cold_res_uncapped ?? audit.stats.cold_res;
  const uncappedLightRes = audit.stats.lightning_res_uncapped ?? audit.stats.lightning_res;
  const uncappedChaosRes = audit.stats.chaos_res_uncapped ?? audit.stats.chaos_res;

  const maxFireRes = Math.max(75, pickStat(build.stats, "FireResistMax") || audit.stats.fire_res || 75);
  const maxColdRes = Math.max(75, pickStat(build.stats, "ColdResistMax") || audit.stats.cold_res || 75);
  const maxLightRes = Math.max(75, pickStat(build.stats, "LightningResistMax") || audit.stats.lightning_res || 75);

  const unreservedSpirit =
    typeof build.stats.SpiritUnreserved === "number" && Number.isFinite(build.stats.SpiritUnreserved)
      ? build.stats.SpiritUnreserved
      : spirit.currently_free_spirit;

  const removalMult = slotIsMirrored ? 2 : 1;
  const afterFireUncapped = uncappedFireRes - (cur?.fireRes ?? 0) * removalMult;
  const afterColdUncapped = uncappedColdRes - (cur?.coldRes ?? 0) * removalMult;
  const afterLightUncapped = uncappedLightRes - (cur?.lightningRes ?? 0) * removalMult;
  const afterChaosUncapped = uncappedChaosRes - (cur?.chaosRes ?? 0) * removalMult;

  const deficits: PobUpgradeDeficits = {
    fireRes: Math.max(0, roundRes(75 - afterFireUncapped)),
    coldRes: Math.max(0, roundRes(75 - afterColdUncapped)),
    lightningRes: Math.max(0, roundRes(75 - afterLightUncapped)),
    chaosRes: isCI ? 0 : Math.max(0, roundRes(75 - afterChaosUncapped)),
    str: Math.max(0, reqStr - (str - (cur?.str ?? 0) * removalMult)),
    dex: Math.max(0, reqDex - (dex - (cur?.dex ?? 0) * removalMult)),
    int: Math.max(0, reqInt - (intStat - (cur?.int ?? 0) * removalMult)),
    spirit: Math.max(0, (cur?.spirit ?? 0) * removalMult - unreservedSpirit),
  };

  const fireExposureTarget = maxFireRes + POE2_EXPOSURE_PENALTY_PCT;
  const coldExposureTarget = maxColdRes + POE2_EXPOSURE_PENALTY_PCT;
  const lightExposureTarget = maxLightRes + POE2_EXPOSURE_PENALTY_PCT;
  const exposureOvercapDeficits: ExposureOvercapDeficits = {
    fireRes: Math.max(0, roundRes(fireExposureTarget - afterFireUncapped)),
    coldRes: Math.max(0, roundRes(coldExposureTarget - afterColdUncapped)),
    lightningRes: Math.max(0, roundRes(lightExposureTarget - afterLightUncapped)),
  };
  const exposedParts: string[] = [];
  if (exposureOvercapDeficits.fireRes > 0) {
    exposedParts.push(
      `Fire ${roundRes(afterFireUncapped)}% uncapped (${roundRes(afterFireUncapped - POE2_EXPOSURE_PENALTY_PCT)}% post-Exposure, need +${exposureOvercapDeficits.fireRes}% for ${fireExposureTarget}%)`,
    );
  }
  if (exposureOvercapDeficits.coldRes > 0) {
    exposedParts.push(
      `Cold ${roundRes(afterColdUncapped)}% uncapped (${roundRes(afterColdUncapped - POE2_EXPOSURE_PENALTY_PCT)}% post-Exposure, need +${exposureOvercapDeficits.coldRes}% for ${coldExposureTarget}%)`,
    );
  }
  if (exposureOvercapDeficits.lightningRes > 0) {
    exposedParts.push(
      `Lightning ${roundRes(afterLightUncapped)}% uncapped (${roundRes(afterLightUncapped - POE2_EXPOSURE_PENALTY_PCT)}% post-Exposure, need +${exposureOvercapDeficits.lightningRes}% for ${lightExposureTarget}%)`,
    );
  }
  const exposureWarning =
    exposedParts.length > 0
      ? `PoE2 1.0 -${POE2_EXPOSURE_PENALTY_PCT}% Exposure overcap gap after removing ${lookupSlot}: ${exposedParts.join("; ")}.`
      : null;

  let category = resolveSlotOrCategory(slot) ?? "armour.helmet";
  if (params.preset === "bow") category = "weapon.bow";
  else if (params.preset === "quiver") category = "armour.quiver";
  else if (params.preset === "subterfuge_helm") category = "armour.helmet";
  else if (params.preset === "spirit_hybrid_chest") category = "armour.chest";
  else if (params.preset === "attack_ring") category = "accessory.ring";
  else if (params.preset === "amulet") category = "accessory.amulet";
  else if (params.preset === "charm_belt") category = "accessory.belt";
  else if (params.preset === "jewel") category = "jewel";
  else if (slot === "Weapon 1" || slot === "Weapon 2") {
    const inferred = inferWeaponCategory(
      slot === "Weapon 1" ? (curItem?.base ?? weapon1?.base) : curItem?.base,
      build.mainSkill,
    );
    if (!inferred) {
      throw new Error(
        `Cannot infer Trade2 weapon category for ${slot} (equipped base: "${curItem?.base ?? "none"}", main skill: "${build.mainSkill ?? "none"}"). Specify a concrete slot/preset such as "Bow", "Wand", "Staff", "Crossbow", "Spear", "Sceptre", "Focus", "Shield", or "Quiver".`,
      );
    }
    category = inferred;
  }

  const preserveBaseline = params.preserve_baseline !== false;
  const includeResists = params.include_resists !== false;
  const includeAttrs = params.include_attributes !== false;

  const warnings: string[] = build.questRewardNote ? [build.questRewardNote] : [];
  if (exposureWarning) {
    warnings.push(exposureWarning);
  }
  if (slotIsMirrored && kalandraSlot) {
    warnings.push(
      `Kalandra's Touch detected in ${kalandraSlot}: every modifier on this ${lookupSlot} is effectively doubled by Kalandra's Touch (2x stat leverage).`,
    );
  } else if (kalandraTouchEquipped && kalandraSlot && mirroredRingSlot && slot === kalandraSlot) {
    warnings.push(
      `Kalandra's Touch is equipped in ${kalandraSlot} mirroring ${mirroredRingSlot}: replacing ${kalandraSlot} removes 2x mirror leverage from ${mirroredRingSlot}.`,
    );
  }
  if (subterfugeMask && category === "armour.helmet") {
    warnings.push(
      "Subterfuge Mask allocated (node 55193): prioritizing high local Energy Shield on Helmet (grants 1 flat Evasion per 1 local Helmet ES).",
    );
  }
  if (giantsBlood && (category === "weapon.twosword" || category === "weapon.twoaxe" || category === "weapon.twomace")) {
    warnings.push(
      `Giant's Blood allocated (node ${GIANTS_BLOOD_NODE_ID}): searching ${category} for ${slot} (attribute requirements of Martial Weapons are tripled).`,
    );
  }
  if (isCI) {
    warnings.push("Chaos Inoculation (CI) detected: excluded Life and Chaos Resistance weights.");
  }

  const andStats: Trade2StatFilterInput[] = [];
  const weighted: Array<{ id: string; weight: number }> = [];
  const addWeight = (id: string, weight: number) => {
    if (weight <= 0) return;
    const existing = weighted.find((w) => w.id === id);
    if (existing) {
      existing.weight = Math.max(existing.weight, weight);
    } else {
      weighted.push({ id, weight });
    }
  };

  let minEs: number | undefined;
  let minEvasion: number | undefined;
  let minArmour: number | undefined;
  let minSpirit: number | undefined;
  let minDps: number | undefined;
  let minPdps: number | undefined;
  let minBlock: number | undefined;
  let minCharmSlots: number | undefined;

  if (category === "armour.helmet") {
    if (subterfugeMask || params.preset === "subterfuge_helm") {
      if (preserveBaseline) {
        minEs = cur && cur.es > 0 ? Math.max(150, Math.round(cur.es * 0.95)) : 200;
      }
      addWeight("explicit.stat_4052037485", 2.0); // local flat ES
      addWeight("explicit.stat_4015621042", 1.5); // local % ES
      addWeight("explicit.stat_53045048", 0.5); // local flat EV
      addWeight("explicit.stat_3917489142", 1.2); // rarity
    } else {
      if (preserveBaseline && cur && cur.es >= 100) minEs = Math.round(cur.es * 0.9);
      if (preserveBaseline && cur && cur.evasion >= 150) minEvasion = Math.round(cur.evasion * 0.9);
      if (preserveBaseline && cur && cur.armour >= 150) minArmour = Math.round(cur.armour * 0.9);
      if (archetype === "minion") {
        addWeight("explicit.stat_2162097452", 45); // +2 Minion Skills cap in 1.0.0
      }
      if (!isCI) addWeight("explicit.stat_3299347043", 0.7);
      addWeight("explicit.stat_4052037485", isCI ? 1.8 : 0.6);
      addWeight("explicit.stat_3917489142", 1.0);
    }
  } else if (category === "armour.chest") {
    if (params.preset === "spirit_hybrid_chest" || (cur && cur.spirit > 0) || deficits.spirit > 0) {
      minSpirit = preserveBaseline && cur && cur.spirit > 0 ? cur.spirit : Math.max(30, deficits.spirit);
      addWeight("explicit.stat_3981240776", 2.0);
    }
    if (preserveBaseline && cur && cur.es >= 150) minEs = Math.round(cur.es * 0.9);
    if (preserveBaseline && cur && cur.evasion >= 200) minEvasion = Math.round(cur.evasion * 0.9);
    if (preserveBaseline && cur && cur.armour >= 200) minArmour = Math.round(cur.armour * 0.9);
    if (!isCI) addWeight("explicit.stat_3299347043", 0.4);
    addWeight("explicit.stat_3033371881", 2.0); // Deflection % of Evasion
    addWeight("explicit.stat_4052037485", isCI ? 1.2 : 0.4);
  } else if (category === "armour.boots") {
    const minMs = build.level >= 70 ? Math.max(25, cur?.moveSpeed ?? 25) : Math.max(15, cur?.moveSpeed ?? 15);
    andStats.push({ id: "explicit.stat_2250533757", min: minMs });
    addWeight("explicit.stat_2250533757", 3.0);
    if (!isCI) addWeight("explicit.stat_3299347043", 0.6);
    if (isCI || (cur && cur.es >= 100)) addWeight("explicit.stat_4052037485", 1.2);
  } else if (category === "armour.gloves") {
    if (archetype === "bleed") {
      addWeight("explicit.stat_681332047", 3.5);
      addWeight("explicit.stat_3032590688", 2.0);
    } else if (dotBuild) {
      if (isCI) addWeight("explicit.stat_4052037485", 1.5);
      else addWeight("explicit.stat_3299347043", 0.7);
      if (archetype === "poison") addWeight("explicit.stat_681332047", 2.5);
    } else if (archetype === "attack") {
      addWeight("explicit.stat_681332047", 3.5);
      addWeight("explicit.stat_3032590688", 1.5);
      addWeight("explicit.stat_1754445556", 1.2);
      addWeight("explicit.stat_587431675", 1.0); // Gloves gained Crit Chance in 1.0.0 (no Crit Damage Bonus!)
    } else {
      if (isCI) addWeight("explicit.stat_4052037485", 1.5);
      else addWeight("explicit.stat_3299347043", 0.7);
      addWeight("explicit.stat_587431675", 1.0);
    }
  } else if (category === "accessory.amulet") {
    const skillStatId =
      archetype === "minion"
        ? "explicit.stat_2162097452"
        : archetype === "caster" || archetype === "chaos" || archetype === "dot" || archetype === "ignite"
          ? "explicit.stat_124131830"
          : archetype === "trap"
            ? "explicit.stat_239953100"
            : /bow|arrow|proj/i.test(`${weapon1?.base ?? ""} ${build.mainSkill ?? ""}`)
              ? "explicit.stat_1202301673"
              : "explicit.stat_9187492";
    addWeight(skillStatId, 50);
    if (deficits.spirit > 0 || (cur && cur.spirit > 0) || archetype === "minion" || archetype === "caster" || archetype === "chaos") {
      addWeight("explicit.stat_3981240776", 2.0);
    }
    if (!dotBuild) {
      addWeight("explicit.stat_3556824919", 1.5);
    }
    addWeight("explicit.stat_2482852589", isCI ? 1.5 : 0.8);
    if (!isCI) addWeight("explicit.stat_3299347043", 0.7);
  } else if (category === "accessory.ring") {
    if (archetype === "bleed") {
      addWeight("explicit.stat_3032590688", 2.5); // Flat Phys for bleed base hit
      addWeight("explicit.stat_681332047", 2.5);
    } else if (dotBuild) {
      addWeight("explicit.stat_2891184298", 2.5); // Cast Speed (DoT spell uptime)
      addWeight("explicit.stat_1050105434", 0.4);
      if (archetype === "chaos" || archetype === "poison") {
        addWeight("explicit.stat_2231156303", 1.2);
      }
    } else if (archetype === "attack" || params.preset === "attack_ring") {
      addWeight("explicit.stat_3032590688", 1.5);
      addWeight("explicit.stat_1754445556", 1.2);
      addWeight("explicit.stat_1573130764", 1.0);
      addWeight("explicit.stat_4067062424", 1.0);
      addWeight("explicit.stat_681332047", 3.0);
    } else {
      addWeight("explicit.stat_2891184298", 3.0);
      addWeight("explicit.stat_1050105434", 0.4);
      addWeight("explicit.stat_2231156303", 1.2);
    }
    if (!isCI) addWeight("explicit.stat_3299347043", 0.7);
    addWeight("explicit.stat_3917489142", 1.5);
  } else if (category === "accessory.belt") {
    minCharmSlots = Math.max(2, cur?.charmSlots ?? 2);
    addWeight("explicit.stat_731781020", 80); // Flasks gain # charges per Second
    if (!isCI) addWeight("explicit.stat_3299347043", 0.6);
    addWeight("explicit.stat_1836676211", 1.5);
  } else if (category === "armour.quiver") {
    addWeight("explicit.stat_1202301673", 75); // +Projectile Skills (caps at +1 in PoE2 1.0.0)
    addWeight("explicit.stat_681332047", 4.0); // Attack Speed
    addWeight("explicit.stat_3032590688", 2.0); // Flat Phys to Attacks
    addWeight("explicit.stat_1241625305", 1.2); // Bow Skill Damage
    if (!dotBuild) {
      addWeight("explicit.stat_2194114101", 1.5); // Attack Crit Chance
      addWeight("explicit.stat_3714003708", 1.5); // Attack Crit Multi
    }
    addWeight("explicit.stat_3759663284", 1.0); // Proj Speed
  } else if (category.startsWith("weapon.")) {
    if (category === "weapon.bow" || category === "weapon.crossbow" || category === "weapon.spear" || category === "weapon.warstaff" || category === "weapon.onemace" || category === "weapon.twomace" || category === "weapon.onesword" || category === "weapon.twosword" || category === "weapon.oneaxe" || category === "weapon.twoaxe") {
      if (preserveBaseline && cur && cur.dps >= 80) {
        const curQFactor = 1 + Math.max(0, Math.min(50, cur.quality)) / 100;
        const curZeroQPdps = cur.pdps / curQFactor;
        const curZeroQDps = (cur.dps - cur.pdps) + curZeroQPdps;
        minDps = Math.round(curZeroQDps * 0.9);
        if (cur.pdps >= 80 && dominantProfile === "bleed_dot") {
          minPdps = Math.round(curZeroQPdps * 0.9);
        }
      }
      const isProjSpear =
        category === "weapon.spear" &&
        /lightning spear|spearfield|glacial lance|fangs|proj|throw/i.test(build.mainSkill ?? "");
      if (category === "weapon.bow" || category === "weapon.crossbow") {
        // Bows/Crossbows scale with both natural +Projectile Skills and Essence-crafted +Attack Skills (Perfect Essence of Battle).
        addWeight("explicit.stat_1202301673", 35); // +Projectile Skills
        addWeight("explicit.stat_3035140377", 35); // +Attack Skills
      } else if (isProjSpear) {
        addWeight("explicit.stat_1202301673", 35); // +Projectile Skills
        addWeight("explicit.stat_9187492", 25); // +Melee Skills
        addWeight("explicit.stat_3035140377", 35); // +Attack Skills
      } else {
        addWeight("explicit.stat_9187492", 35); // +Melee Skills
        addWeight("explicit.stat_3035140377", 35); // +Attack Skills
      }
      addWeight("explicit.stat_210067635", 4.0); // local Attack Speed
      if (!dotBuild) {
        addWeight("explicit.stat_2375316951", 1.2); // local Crit Chance
        addWeight("explicit.stat_3556824919", 2.0); // Crit Damage Bonus
        addWeight("explicit.stat_387439868", 0.7); // WED
      }
    } else if (category === "weapon.trap") {
      addWeight("explicit.stat_239953100", 40);
      addWeight("explicit.stat_2941585404", 1.5);
      addWeight("explicit.stat_4001105802", 25);
      if (!dotBuild) addWeight("explicit.stat_2375316951", 1.2);
    } else {
      // Wand / Staff / Sceptre
      addWeight(archetype === "minion" ? "explicit.stat_2162097452" : "explicit.stat_124131830", 45);
      addWeight("explicit.stat_2886964002", 1.8); // #% more Spell Damage
      addWeight("explicit.stat_2891184298", 3.0);
      if (!dotBuild) addWeight("explicit.stat_737908626", 1.2);
      if (category === "weapon.sceptre") {
        addWeight("explicit.stat_3984865854", 1.5);
        if (deficits.spirit > 0) {
          minSpirit = Math.max(minSpirit ?? 0, deficits.spirit);
        }
      }
    }
  } else if (category === "armour.focus") {
    if (preserveBaseline && cur && cur.es >= 80) minEs = Math.round(cur.es * 0.9);
    if (archetype === "minion") {
      addWeight("explicit.stat_2162097452", 45); // +2 Minion Skills cap
    } else {
      addWeight("explicit.stat_124131830", 50); // +1 Spell Skills cap
      addWeight("explicit.stat_2886964002", 1.5);
      addWeight("explicit.stat_2891184298", 3.0);
    }
    addWeight("explicit.stat_4052037485", 1.0);
  } else if (category === "armour.shield" || category === "armour.buckler") {
    if (preserveBaseline && cur && cur.block >= 20) minBlock = Math.round(cur.block);
    if (!isCI) addWeight("explicit.stat_3299347043", 0.7);
    addWeight("explicit.stat_2481353198", 2.5);
  } else if (category === "jewel") {
    if (dotBuild) {
      addWeight("explicit.stat_3166958180", 2.5); // Ailment / DoT scaling
      addWeight("explicit.stat_1002362373", 2.0);
      addWeight("explicit.stat_538241406", 5.0);
    } else if (archetype === "caster" || isCI) {
      addWeight("explicit.stat_2482852589", 3.0);
      addWeight("explicit.stat_2891184298", 10);
      addWeight("explicit.stat_274716455", 2.5);
      addWeight("explicit.stat_2974417149", 2.0);
    } else {
      addWeight("explicit.stat_681332047", 10);
      addWeight("explicit.stat_3714003708", 2.5);
      addWeight("explicit.stat_4188894176", 2.0);
      addWeight("explicit.stat_538241406", 5.0);
    }
  }

  const isWeaponSlot = category.startsWith("weapon.") || category === "armour.quiver" || category === "jewel";
  const hardRes = { fire: 0, cold: 0, lightning: 0, chaos: 0 };
  const hardAttrs = { str: 0, dex: 0, int: 0 };
  const perItemNeed = (d: number) => (slotIsMirrored ? Math.ceil(d / 2) : d);
  const hardSpirit = deficits.spirit > 0 ? perItemNeed(deficits.spirit) : 0;

  if (includeResists && !isWeaponSlot) {
    const resMult = slotIsMirrored ? 2.0 : 1.0;
    const itemFireNeed = perItemNeed(deficits.fireRes);
    const itemColdNeed = perItemNeed(deficits.coldRes);
    const itemLightNeed = perItemNeed(deficits.lightningRes);
    const itemChaosNeed = perItemNeed(deficits.chaosRes);
    if (deficits.fireRes > 0) {
      addWeight("explicit.stat_3372524247", 1.3 * resMult);
      if ((cur?.fireRes ?? 0) > 0 || itemFireNeed <= 45) {
        hardRes.fire = cur && cur.fireRes > 0 ? Math.min(itemFireNeed, cur.fireRes) : itemFireNeed;
        andStats.push({ id: "pseudo.pseudo_total_fire_resistance", min: hardRes.fire });
      }
    } else {
      addWeight("explicit.stat_3372524247", 0.8 * resMult);
    }
    if (deficits.coldRes > 0) {
      addWeight("explicit.stat_4220027924", 1.3 * resMult);
      if ((cur?.coldRes ?? 0) > 0 || itemColdNeed <= 45) {
        hardRes.cold = cur && cur.coldRes > 0 ? Math.min(itemColdNeed, cur.coldRes) : itemColdNeed;
        andStats.push({ id: "pseudo.pseudo_total_cold_resistance", min: hardRes.cold });
      }
    } else {
      addWeight("explicit.stat_4220027924", 0.8 * resMult);
    }
    if (deficits.lightningRes > 0) {
      addWeight("explicit.stat_1671376347", 1.3 * resMult);
      if ((cur?.lightningRes ?? 0) > 0 || itemLightNeed <= 45) {
        hardRes.lightning =
          cur && cur.lightningRes > 0 ? Math.min(itemLightNeed, cur.lightningRes) : itemLightNeed;
        andStats.push({ id: "pseudo.pseudo_total_lightning_resistance", min: hardRes.lightning });
      }
    } else {
      addWeight("explicit.stat_1671376347", 0.8 * resMult);
    }
    if (!isCI) {
      addWeight("explicit.stat_2923486259", (deficits.chaosRes > 0 ? 2.2 : 1.5) * resMult);
      if (deficits.chaosRes > 0 && cur && cur.chaosRes > 0) {
        hardRes.chaos = Math.min(itemChaosNeed, cur.chaosRes);
        andStats.push({ id: "pseudo.pseudo_total_chaos_resistance", min: hardRes.chaos });
      }
    }
    addWeight("explicit.stat_2901986750", 3.0 * resMult);
  }

  if (includeAttrs && !category.startsWith("weapon.") && category !== "jewel") {
    const itemStrNeed = perItemNeed(deficits.str);
    const itemDexNeed = perItemNeed(deficits.dex);
    const itemIntNeed = perItemNeed(deficits.int);
    if (deficits.str > 0) {
      addWeight("explicit.stat_4080418644", 1.5);
      hardAttrs.str = itemStrNeed;
      andStats.push({ id: "pseudo.pseudo_total_strength", min: hardAttrs.str });
    }
    if (deficits.dex > 0) {
      addWeight("explicit.stat_3261801346", 1.5);
      hardAttrs.dex = itemDexNeed;
      andStats.push({ id: "pseudo.pseudo_total_dexterity", min: hardAttrs.dex });
    }
    if (deficits.int > 0) {
      addWeight("explicit.stat_328541901", 1.5);
      hardAttrs.int = itemIntNeed;
      andStats.push({ id: "pseudo.pseudo_total_intelligence", min: hardAttrs.int });
    }
    if (deficits.str > 0 || deficits.dex > 0 || deficits.int > 0) {
      addWeight("explicit.stat_1379411836", 2.5);
    }
  }

  // Enforce spirit deficit across all slots (equipment min_spirit for chest/sceptre, hard explicit stat for amulets/others)
  if (hardSpirit > 0) {
    if (category === "armour.chest" || category === "weapon.sceptre") {
      minSpirit = Math.max(minSpirit ?? 0, hardSpirit);
    } else {
      andStats.push({ id: "explicit.stat_3981240776", min: hardSpirit });
    }
  }

  for (const s of andStats) {
    if (s.id && typeof s.min === "number") {
      const cap = getTrade2SkillLevelCap(category, s.id);
      if (cap !== undefined && s.min > cap) s.min = cap;
    }
  }

  const maxPrice =
    params.max_price ?? (params.budget_div != null && Number.isFinite(params.budget_div) ? `${params.budget_div} div` : undefined);

  const searchParams: Trade2SearchParams = {
    league: params.league,
    category,
    rarity: params.rarity ?? "rare",
    max_level_req: build.level,
    min_es: minEs,
    min_evasion: minEvasion,
    min_armour: minArmour,
    ...defenceExclusionFilters(defence.profile),
    min_spirit: minSpirit,
    min_dps: minDps,
    min_pdps: minPdps,
    min_block: minBlock,
    min_charm_slots: minCharmSlots,
    ...(andStats.length ? { stats: andStats } : {}),
    weighted_stats: weighted,
    uncorrupted: true,
    non_mirrored: true,
    max_price: maxPrice,
    status: params.status,
    sort: params.sort ?? "weight_desc",
    live: params.live,
  };

  const fullBuilt = buildTrade2SearchUrl(searchParams, opts.defaultLeague);

  if (params.execute === false) {
    return {
      executed: false,
      slot,
      category,
      build_flags: {
        ascendancy: build.ascendancy,
        level: build.level,
        main_skill: build.mainSkill,
        is_ci: isCI,
        subterfuge_mask: subterfugeMask,
        giants_blood: giantsBlood,
        kalandra_touch_mirrored: kalandraTouchEquipped,
        dominant_profile: dominantProfile,
        archetype,
      },
      current_slot_metrics: cur,
      post_removal_deficits: deficits,
      exposure_overcap_deficits: exposureOvercapDeficits,
      exposure_warning: exposureWarning,
      next_action: `Offline URL-only mode (executed: false, items: []). Re-call poe2_trade_upgrade with execute: true and budget_div (or max_price) for slot "${slot}" to fetch and PoB-verify live Trade2 listings.`,
      total: null,
      defence: defenceInfo,
      trade_url: fullBuilt.url,
      full_weighted_trade_url: fullBuilt.url,
      live_url: fullBuilt.live_url ?? null,
      league: fullBuilt.league,
      filters: fullBuilt.filters,
      query: fullBuilt.query,
      items: [],
      resolved_stats: fullBuilt.resolved_stats ?? [],
      unresolved_stats: fullBuilt.unresolved_stats ?? [],
      warnings: [...new Set([...warnings, ...(fullBuilt.warnings ?? []), ...unresolvedStatsWarning(fullBuilt.unresolved_stats ?? [])])],
      provenance: {
        engine: "exile-mcp",
        source: "offline-url-builder",
        league: fullBuilt.league,
      },
    };
  }

  const res = await searchTrade2(
    { ...searchParams, limit: params.limit, spread_sample: params.spread_sample, max_wait_ms: params.max_wait_ms },
    opts,
  );
  // Server-side filters are a prefilter; re-check each listing's base, resists, attributes, and spirit against deficits.
  const kept: Trade2SearchItem[] = [];
  const dropped: string[] = [];
  for (const item of res.items) {
    const reasons = baseSuitabilityReasons(item.baseType, defence.profile, attributeLimits);
    const stats = candidateStats(item);
    if (hardRes.fire > 0 && (stats.fire_res ?? 0) < hardRes.fire) {
      reasons.push(`fire resist ${stats.fire_res ?? 0}% < required ${hardRes.fire}%`);
    }
    if (hardRes.cold > 0 && (stats.cold_res ?? 0) < hardRes.cold) {
      reasons.push(`cold resist ${stats.cold_res ?? 0}% < required ${hardRes.cold}%`);
    }
    if (hardRes.lightning > 0 && (stats.light_res ?? 0) < hardRes.lightning) {
      reasons.push(`lightning resist ${stats.light_res ?? 0}% < required ${hardRes.lightning}%`);
    }
    if (hardRes.chaos > 0 && (stats.chaos_res ?? 0) < hardRes.chaos) {
      reasons.push(`chaos resist ${stats.chaos_res ?? 0}% < required ${hardRes.chaos}%`);
    }
    if (hardAttrs.str > 0 && (stats.str ?? 0) < hardAttrs.str) {
      reasons.push(`STR ${stats.str ?? 0} < required ${hardAttrs.str}`);
    }
    if (hardAttrs.dex > 0 && (stats.dex ?? 0) < hardAttrs.dex) {
      reasons.push(`DEX ${stats.dex ?? 0} < required ${hardAttrs.dex}`);
    }
    if (hardAttrs.int > 0 && (stats.int ?? 0) < hardAttrs.int) {
      reasons.push(`INT ${stats.int ?? 0} < required ${hardAttrs.int}`);
    }
    if (hardSpirit > 0 && (stats.spirit ?? 0) < hardSpirit) {
      reasons.push(`spirit ${stats.spirit ?? 0} < required ${hardSpirit}`);
    }
    if (reasons.length) dropped.push(`${item.name || item.baseType}: ${reasons.join("; ")}`);
    else kept.push(item);
  }
  return {
    executed: true,
    slot,
    category,
    defence: defenceInfo,
    build_flags: {
      ascendancy: build.ascendancy,
      level: build.level,
      main_skill: build.mainSkill,
      is_ci: isCI,
      subterfuge_mask: subterfugeMask,
      giants_blood: giantsBlood,
      kalandra_touch_mirrored: kalandraTouchEquipped,
      dominant_profile: dominantProfile,
      archetype,
    },
    current_slot_metrics: cur,
    post_removal_deficits: deficits,
    exposure_overcap_deficits: exposureOvercapDeficits,
    exposure_warning: exposureWarning,
    total: res.total,
    trade_url: res.trade_url,
    full_weighted_trade_url: res.full_weighted_trade_url ?? fullBuilt.url,
    live_url: res.live_url,
    league: res.league,
    filters: fullBuilt.filters,
    query: fullBuilt.query,
    items: kept,
    resolved_stats: res.resolved_stats,
    unresolved_stats: res.unresolved_stats,
    warnings: [
      ...new Set([
        ...warnings,
        ...res.warnings,
        ...unresolvedStatsWarning(res.unresolved_stats),
        ...(dropped.length ? [`Dropped ${dropped.length} listing(s) that fail the defence/attribute check: ${dropped.join(" | ")}`] : []),
      ]),
    ],
    provenance: res.provenance,
  };
}
