import { BLOODVIAL_CATALOG_1_0, FORGEMARK_CATALOG_1_0, type BloodvialSpec, type ForgemarkSpec } from "../data/conquerors-1.0.js";
import { ESSENCE_CATALOG_1_0, normalizeEssenceItemClass, type EssenceSpec } from "../data/essences-1.0.js";
import { resolveBundledModPool } from "../data/pools.js";
import type { AffixSide, ItemRarity, ModPoolSpec } from "../types.js";
import { matchModLineToTier, parsePoe2Item } from "./parser.js";

/** Declarative crafting rule. `appliesTo` holds action keys (e.g. "forgemark:upgrading", "orb:exalt:greater") or "*". */
export interface CraftingRule {
  id: string;
  appliesTo: string[];
  rarity: ItemRarity[];
  maxItemLevel?: number;
  /** Lowest mod level the action can roll; an item below it cannot receive any mod. */
  minModLevel?: number;
  /** Affix side the action is restricted to. */
  side?: AffixSide;
  effect: string;
  source: string;
  verified: boolean;
}

export interface ItemMod {
  text: string;
  side: AffixSide | "unknown";
  tier?: number;
  modLevel?: number;
  fractured?: boolean;
  desecrated?: boolean;
  crafted?: boolean;
  essence?: boolean;
  keep?: boolean;
}

export interface CraftItemState {
  itemClass: string;
  baseType?: string;
  ilvl: number;
  rarity: ItemRarity;
  mods: ItemMod[];
  corrupted?: boolean;
  mirrored?: boolean;
  maxPrefixes?: number;
  maxSuffixes?: number;
  /** Set after a random removal whose outcome is unknown; slot checks then warn instead of block. */
  uncertain?: boolean;
}

export interface CraftStep {
  action: string;
  omens?: string[];
  /** Mod text the step is meant to add (informational). */
  target?: string;
}

export interface StepRisk {
  severity: "info" | "warn" | "high";
  text: string;
}

export interface StepValidation {
  status: "ok" | "blocked" | "unrecognized";
  action: string;
  omens: string[];
  reasons: string[];
  risks: StepRisk[];
  rules_applied: Array<{ id: string; effect: string; verified: boolean; source: string }>;
  deterministic: boolean;
}

const rule = (
  id: string,
  appliesTo: string[],
  rarity: ItemRarity[],
  effect: string,
  extra: Partial<CraftingRule> = {},
): CraftingRule => ({ id, appliesTo, rarity, effect, source: "exile-mcp built-in (PoE2 1.0.0 mechanics notes)", verified: true, ...extra });

const FLOORS: Array<[string, number, number]> = [
  ["transmute", 44, 70],
  ["augment", 44, 70],
  ["regal", 35, 50],
  ["chaos", 35, 50],
  ["exalt", 35, 50],
];

/** Minimal built-in rule set; the integrator can pass the generated game-data rules instead. */
export const DEFAULT_CRAFTING_RULES: readonly CraftingRule[] = [
  rule("orb.transmute", ["orb:transmute"], ["normal"], "Orb of Transmutation upgrades a Normal item to Magic with 1 random modifier."),
  rule("orb.augment", ["orb:augment"], ["magic"], "Orb of Augmentation adds a modifier to a Magic item with an open affix slot."),
  rule("orb.regal", ["orb:regal"], ["magic"], "Regal Orb upgrades a Magic item to Rare and adds 1 modifier."),
  rule("orb.alchemy", ["orb:alchemy"], ["normal"], "Orb of Alchemy upgrades a Normal item to Rare."),
  rule("orb.exalt", ["orb:exalt"], ["rare"], "Exalted Orb adds a random modifier to a Rare item with an open affix slot."),
  rule("orb.chaos", ["orb:chaos"], ["rare"], "Chaos Orb removes a random non-fractured modifier and adds a new one on a Rare item."),
  rule("orb.annul", ["orb:annul"], ["magic", "rare"], "Orb of Annulment removes a random non-fractured modifier."),
  rule("orb.divine", ["orb:divine"], ["magic", "rare"], "Divine Orb rerolls modifier values on a non-corrupted item."),
  rule("orb.fracture", ["orb:fracture"], ["rare"], "Fracturing Orb locks 1 random non-Desecrated modifier on a Rare item with at least 4 fracturable modifiers (Desecrated mods cannot be fractured)."),
  rule("essence.magic_to_rare", ["essence:magic_to_rare"], ["magic"], "Lesser/Essence/Greater Essences upgrade a Magic item to Rare with a guaranteed modifier (Magic only)."),
  rule("essence.rare_replace", ["essence:rare_replace"], ["rare"], "Perfect Essences remove a random non-fractured modifier from a Rare item and add a guaranteed modifier."),
  rule("essence.rare_replace_fractured", ["essence:rare_replace_fractured"], ["rare"], "Corrupted/Fracturing Essences remove a random non-fractured modifier from a Rare item and add a guaranteed Fractured modifier."),
  rule("desecrate.base", ["desecrate"], ["rare"], "Desecrating (Preserved/Ancient Bone + Well of Souls) adds an unrevealed Desecrated modifier to an open affix slot on a Rare item."),
  rule("desecrate.ancient", ["desecrate:ancient"], ["rare"], "Ancient Bone Desecration only rolls modifiers of level 40+.", { minModLevel: 40 }),
  rule("bloodvial.suffix", ["bloodvial"], ["rare"], "Bloodvials replace a suffix on a Rare item with a suffix of modifier level 65+ (max 1 per item).", {
    minModLevel: 65,
    side: "suffix",
    source: "exile-mcp conquerors catalog (bloodvial minModLevel 65)",
  }),
  rule("forgemark.upgrading", ["forgemark:upgrading"], ["normal", "magic", "rare"], "Upgrading Forgemarks (Crimson Copper/Leather/Silver) can only be used on items of item level 35 or lower.", {
    maxItemLevel: 35,
    source: "exile-mcp conquerors catalog (upgrading <=35)",
  }),
  rule("forgemark.reforge", ["forgemark:standard", "forgemark:greater", "forgemark:perfect"], ["rare"], "Forgemarks replace unwanted modifiers on a Rare item with locked fractured modifiers."),
  rule("omen.whittling", ["omen:whittling"], ["rare"], "Omen of Whittling makes Chaos Orb remove the lowest-level non-fractured modifier.", { verified: false }),
  ...FLOORS.flatMap(([orb, g, p]) => [
    rule(`orb.${orb}.greater`, [`orb:${orb}:greater`], ["normal", "magic", "rare"], `Greater ${orb} only rolls modifiers of level ${g}+.`, { minModLevel: g }),
    rule(`orb.${orb}.perfect`, [`orb:${orb}:perfect`], ["normal", "magic", "rare"], `Perfect ${orb} only rolls modifiers of level ${p}+.`, { minModLevel: p }),
  ]),
];

const ORB_PATTERNS: Array<[RegExp, string]> = [
  [/fractur(?:ing|e)\s+orb/i, "fracture"],
  [/transmut/i, "transmute"],
  [/augment/i, "augment"],
  [/regal/i, "regal"],
  [/alchemy/i, "alchemy"],
  [/exalt/i, "exalt"],
  [/chaos/i, "chaos"],
  [/annul/i, "annul"],
  [/divine/i, "divine"],
];

const OMEN_RE = /omen of ([a-z' ]+?)(?=\s*(?:\+|,|;|&|\band\b|\bfor\b|\bon\b|\(|$))/gi;

export function extractOmens(text: string): string[] {
  return [...text.matchAll(OMEN_RE)].map((m) => `Omen of ${m[1]!.trim().replace(/\b\w/g, (c) => c.toUpperCase())}`);
}

type OmenKind =
  | "exalt"
  | "catalysing_exaltation"
  | "greater_exaltation"
  | "annul"
  | "erasure"
  | "crystallisation"
  | "whittling"
  | "light"
  | "abyssal_echoes"
  | "necromancy"
  | "homogenising"
  | "homogenising_regal"
  | "other";

interface Omen {
  name: string;
  side?: AffixSide;
  kind: OmenKind;
}

function classifyOmen(name: string): Omen | null {
  const n = name.toLowerCase();
  const side: AffixSide | undefined = n.includes("sinistral") ? "prefix" : n.includes("dextral") ? "suffix" : undefined;
  if (/catalys|catalyz/.test(n)) return { name, side, kind: "catalysing_exaltation" };
  if (/greater\s+exaltation/.test(n)) return { name, side, kind: "greater_exaltation" };
  if (/homogeni[sz]ing/.test(n)) {
    return { name, side, kind: /coronation/.test(n) ? "homogenising_regal" : "homogenising" };
  }
  if (/exaltation/.test(n)) return { name, side, kind: "exalt" };
  if (/annulment/.test(n)) return { name, side, kind: "annul" };
  if (/erasure/.test(n)) return { name, side, kind: "erasure" };
  if (/crystalli[sz]ation/.test(n)) return { name, side, kind: "crystallisation" };
  if (/whittling/.test(n)) return { name, kind: "whittling" };
  if (/light/.test(n)) return { name, kind: "light" };
  if (/abyssal\s+echo/.test(n)) return { name, kind: "abyssal_echoes" };
  if (/necromancy/.test(n)) return { name, side, kind: "necromancy" };
  return null;
}

const OMEN_APPLIES: Record<OmenKind, string[]> = {
  exalt: ["orb:exalt"],
  catalysing_exaltation: ["orb:exalt"],
  greater_exaltation: ["orb:exalt"],
  annul: ["orb:annul"],
  erasure: ["orb:chaos"],
  crystallisation: ["essence:rare_replace", "essence:rare_replace_fractured"],
  whittling: ["orb:chaos"],
  light: ["orb:annul"],
  abyssal_echoes: ["desecrate"],
  necromancy: ["desecrate"],
  homogenising: ["orb:exalt", "orb:regal"],
  homogenising_regal: ["orb:regal"],
  other: [],
};

function findEssence(text: string): EssenceSpec | null {
  const t = text.toLowerCase();
  return [...ESSENCE_CATALOG_1_0].filter((e) => t.includes(e.name.toLowerCase())).sort((a, b) => b.name.length - a.name.length)[0] ?? null;
}

function findForgemark(text: string): ForgemarkSpec | null {
  const t = text.toLowerCase();
  return (
    FORGEMARK_CATALOG_1_0.find((f) => t.includes(f.name.toLowerCase()) || f.aliases.some((a) => t.includes(a.toLowerCase()))) ?? null
  );
}

function findBloodvial(text: string): BloodvialSpec | null {
  const t = text.toLowerCase();
  return (
    BLOODVIAL_CATALOG_1_0.find((b) => t.includes(b.name.toLowerCase()) || b.aliases.some((a) => t.includes(a.toLowerCase()))) ?? null
  );
}

function caps(item: CraftItemState): { p: number; s: number } {
  const rar = String(item.rarity ?? "").toLowerCase();
  if (rar === "magic") return { p: 1, s: 1 };
  if (rar === "normal") return { p: 0, s: 0 };
  return { p: item.maxPrefixes ?? 3, s: item.maxSuffixes ?? 3 };
}

/** Free slots as [pessimistic, optimistic] (unknown-side mods may occupy either side). */
function freeSlots(item: CraftItemState, side: AffixSide): [number, number] {
  const c = caps(item);
  const used = item.mods.filter((m) => m.side === side).length;
  const unk = item.mods.filter((m) => m.side === "unknown").length;
  const cap = side === "prefix" ? c.p : c.s;
  return [cap - used - unk, cap - used];
}

const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;

/** Builds a state from a Ctrl+C / Ctrl+Alt+C paste, using the bundled pool to infer affix sides when the paste has none. */
export function itemStateFromText(text: string, opts: { pool?: ModPoolSpec | null; keep?: string[] } = {}): CraftItemState {
  const p = parsePoe2Item(text);
  const pool = opts.pool ?? resolveBundledModPool(p.baseType || p.itemClass || "");
  const fractured = new Set((p.fracturedMods ?? []).map((m) => m.toLowerCase()));
  const des = new Set(p.desecrated.map((m) => m.toLowerCase()));
  const crafted = new Set((p.craftedMods ?? []).map((m) => m.toLowerCase()));
  const keepers = (opts.keep ?? []).map((k) => k.toLowerCase());
  const mods: ItemMod[] = [...p.explicits, ...p.desecrated].map((line) => {
    const hint = p.affixHints?.[line];
    const tier = pool ? matchModLineToTier(line, pool.tiers) : undefined;
    const l = line.toLowerCase();
    return {
      text: line,
      side: hint?.side ?? tier?.side ?? "unknown",
      tier: hint?.tier ?? tier?.tier,
      modLevel: tier?.ilvl,
      fractured: fractured.has(l) || undefined,
      desecrated: des.has(l) || undefined,
      crafted: crafted.has(l) || undefined,
      keep: keepers.some((k) => l.includes(k)) || undefined,
    };
  });
  return {
    itemClass: p.itemClass ?? pool?.itemClass ?? "",
    baseType: p.baseType,
    ilvl: p.ilvl,
    rarity: p.rarity,
    mods,
    corrupted: p.corrupted || p.sanctified || undefined,
    mirrored: p.mirrored || undefined,
    maxPrefixes: pool?.maxPrefixes,
    maxSuffixes: pool?.maxSuffixes,
  };
}

/** Parses a free-text action ("Perfect Essence of Haste + Omen of Dextral Crystallisation") into a step with its action key. */
export function actionKeys(step: CraftStep): { keys: string[]; essence?: EssenceSpec; forgemark?: ForgemarkSpec; bloodvial?: BloodvialSpec } {
  const text = step.action;
  const essence = findEssence(text);
  if (essence) return { keys: [`essence:${essence.mechanism}`], essence };
  const forgemark = findForgemark(text);
  if (forgemark) return { keys: [`forgemark:${forgemark.tier}`], forgemark };
  const bloodvial = findBloodvial(text);
  if (bloodvial || /\bbloodvial\b/i.test(text)) return { keys: ["bloodvial"], ...(bloodvial ? { bloodvial } : {}) };
  const base = text.replace(OMEN_RE, "");
  const genericFm = base.match(/\b(upgrading|standard|greater|perfect)?\s*forgemark\b/i);
  if (genericFm) {
    const tier = (genericFm[1] ?? "standard").toLowerCase();
    return { keys: [`forgemark:${tier}`] };
  }
  for (const [re, orb] of ORB_PATTERNS) {
    if (!re.test(base)) continue;
    const tier = /perfect/i.test(base) ? "perfect" : /greater/i.test(base) ? "greater" : "";
    return { keys: tier ? [`orb:${orb}`, `orb:${orb}:${tier}`] : [`orb:${orb}`] };
  }
  if (/\b(?:desecrat\w*|(?:preserved|ancient)\s+(?:jawbone|rib|collarbone|cranium|bone))\b/i.test(base)) {
    return { keys: /\bancient\b/i.test(base) ? ["desecrate", "desecrate:ancient"] : ["desecrate"] };
  }
  return { keys: [] };
}

function candidates(item: CraftItemState, side?: AffixSide): ItemMod[] {
  return item.mods.filter((m) => !m.fractured && (!side || m.side === side || m.side === "unknown"));
}

/**
 * Validates one step against the item state. Returns the verdict plus the simulated item after the step
 * (unchanged when blocked). Random removals leave the state marked `uncertain`.
 */
export function validateCraftStep(
  item: CraftItemState,
  step: CraftStep,
  rules: readonly CraftingRule[] = DEFAULT_CRAFTING_RULES,
  opts: { stateless?: boolean } = {},
): { result: StepValidation; next: CraftItemState } {
  // Handle compound sequential steps such as "Orb of Transmutation -> Greater Essence of Haste"
  const compoundParts = step.action
    .split(/\s*->\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (compoundParts.length > 1) {
    let cur = item;
    const allOmens: string[] = [];
    const allReasons: string[] = [];
    const allRisks: StepRisk[] = [];
    const allRules: StepValidation["rules_applied"] = [];
    let deterministic = true;
    let status: StepValidation["status"] = "ok";
    for (let idx = 0; idx < compoundParts.length; idx++) {
      const sub = validateCraftStep(
        cur,
        { action: compoundParts[idx]!, ...(idx === 0 && step.omens ? { omens: step.omens } : {}), target: step.target },
        rules,
        opts,
      );
      allOmens.push(...sub.result.omens);
      allReasons.push(...sub.result.reasons);
      allRisks.push(...sub.result.risks);
      allRules.push(...sub.result.rules_applied);
      if (!sub.result.deterministic) deterministic = false;
      if (sub.result.status === "blocked") {
        status = "blocked";
        break;
      }
      if (sub.result.status === "unrecognized" && status === "ok") {
        status = "unrecognized";
      }
      cur = sub.next;
    }
    return {
      result: {
        status,
        action: step.action,
        omens: [...new Set(allOmens)],
        reasons: allReasons,
        risks: allRisks,
        rules_applied: allRules,
        deterministic,
      },
      next: status === "blocked" ? item : cur,
    };
  }

  const omenNames = [...new Set([...(step.omens ?? []), ...extractOmens(step.action)])];
  const out: StepValidation = { status: "ok", action: step.action, omens: omenNames, reasons: [], risks: [], rules_applied: [], deterministic: true };
  const { keys, essence, forgemark, bloodvial } = actionKeys(step);
  const isBlocked = () => (out.status as string) === "blocked";
  const block = (reason: string) => {
    out.status = "blocked";
    out.reasons.push(reason);
  };
  const warn = (text: string, severity: StepRisk["severity"] = "warn") => out.risks.push({ severity, text });
  const next: CraftItemState = { ...item, mods: item.mods.map((m) => ({ ...m })) };

  if (!keys.length) {
    out.status = "unrecognized";
    out.reasons.push(`Could not identify the currency/essence/forgemark in "${step.action}"; step is not validated.`);
    return { result: out, next };
  }

  // Rules from the catalog for specific essences/forgemarks, applied on top of the supplied rule set.
  const dynamic: CraftingRule[] = [];
  const covered = (cap: number) => rules.some((r) => r.maxItemLevel === cap && r.appliesTo.some((a) => keys.includes(a)));
  if (forgemark?.maxIlvl != null && !covered(forgemark.maxIlvl)) {
    dynamic.push({ id: `forgemark.${forgemark.slug}.ilvl`, appliesTo: ["*"], rarity: ["normal", "magic", "rare"], maxItemLevel: forgemark.maxIlvl, effect: `${forgemark.name} can only be used on items of item level ${forgemark.maxIlvl} or lower.`, source: "exile-mcp conquerors catalog", verified: true });
  }
  const omens = omenNames.map((n) => classifyOmen(n));
  for (const o of omens) if (o?.kind === "whittling") keys.push("omen:whittling");
  const applicable = [...rules, ...dynamic].filter((r) => r.appliesTo.includes("*") || r.appliesTo.some((k) => keys.includes(k)));
  if (!applicable.length) {
    out.status = "unrecognized";
    out.reasons.push(`No crafting rule covers ${keys.join(", ")}; step is not validated.`);
    return { result: out, next };
  }

  const normRarity = String(item.rarity ?? "").toLowerCase() as ItemRarity;
  for (const r of applicable) {
    out.rules_applied.push({ id: r.id, effect: r.effect, verified: r.verified, source: r.source });
    const tag = `${r.effect} [${r.id}]`;
    if (!opts.stateless && r.rarity.length && !r.rarity.includes(normRarity)) block(`${tag} Item is ${item.rarity}, needs ${r.rarity.join("/")}.`);
    if (r.maxItemLevel != null && item.ilvl > r.maxItemLevel) block(`${tag} Item level ${item.ilvl} exceeds the cap of ${r.maxItemLevel}.`);
    if (r.minModLevel != null && item.ilvl < r.minModLevel) block(`${tag} Item level ${item.ilvl} is below the minimum mod level ${r.minModLevel}.`);
  }

  if (item.corrupted) block("Item is Corrupted/Sanctified; no further modification is possible.");
  if (item.mirrored) block("Item is Mirrored; it cannot be modified.");

  const canon = normalizeEssenceItemClass(item.itemClass);
  const eRule = essence?.rules.find((r) => r.allowedClasses.includes(canon));
  if (essence && !eRule && canon) block(`${essence.name} cannot be used on ${item.itemClass}.`);
  if (forgemark && canon && !forgemark.allowedClasses.includes(canon)) block(`${forgemark.name} cannot be used on ${item.itemClass}.`);
  if (bloodvial && canon && !bloodvial.allowedClasses.includes(canon)) block(`${bloodvial.name} cannot be used on ${item.itemClass}.`);

  // Omen validation
  let omenSide: AffixSide | undefined;
  omens.forEach((o, i) => {
    if (!o) {
      out.risks.push({ severity: "warn", text: `${omenNames[i]} is not a recognised omen; its effect is unverified.` });
      out.rules_applied.push({ id: "omen.unknown", effect: `${omenNames[i]} unrecognised`, verified: false, source: "validator" });
      return;
    }
    const allowedTargets = OMEN_APPLIES[o.kind];
    if (o.kind === "crystallisation") {
      if (!essence || essence.mechanism === "magic_to_rare") {
        block(`${o.name} only applies to Rare-replace Essences (not Magic-to-Rare Essences or non-Essence actions).`);
      }
    } else if (!allowedTargets.some((t) => keys.includes(t))) {
      block(`${o.name} does not apply to this action (${allowedTargets.join("/")} only).`);
    }
    if (o.side) omenSide = o.side;
  });

  if (isBlocked() || opts.stateless) return { result: out, next };

  const slotCheck = (side: AffixSide | undefined, what: string, targetItem: CraftItemState = item) => {
    const sides: AffixSide[] = side ? [side] : ["prefix", "suffix"];
    const free = sides.map((s) => freeSlots(targetItem, s));
    const maxFree = Math.max(...free.map((f) => f[1]));
    const minFree = Math.max(...free.map((f) => f[0]));
    if (maxFree <= 0) {
      const msg = `${what} needs an open ${side ?? "affix"} slot; none is open.`;
      if (targetItem.uncertain) warn(`${msg} (earlier random removal may have freed one)`);
      else block(msg);
    } else if (minFree <= 0) warn(`Open ${side ?? "affix"} slot depends on mods whose side is unknown; paste Ctrl+Alt+C to confirm.`, "info");
  };

  const addMod = (text: string, s: ItemMod["side"], extra: Partial<ItemMod> = {}) => next.mods.push({ text, side: s, ...extra });
  const removeRandom = (side?: AffixSide, label = step.action) => {
    const cands = candidates(item, side);
    if (!cands.length) {
      block(`${label} needs a non-fractured ${side ?? ""} modifier to remove; there is none.`.replace("  ", " "));
      return;
    }
    const keepers = cands.filter((m) => m.keep);
    const where = side ?? "modifier";
    if (cands.length === 1) {
      const m = cands[0]!;
      next.mods = next.mods.filter((x) => x.text !== m.text);
      if (m.keep) warn(`${label} removes the only candidate '${m.text}', which is marked as a keeper (100%).`, "high");
      return;
    }
    out.deterministic = false;
    next.uncertain = true;
    for (const k of keepers) warn(`${label} removes a random ${where}: ${pct(1 / cands.length)} chance to remove '${k.text}'`, "high");
    if (!keepers.length) warn(`${label} removes a random ${where} (${cands.length} candidates); the resulting state is uncertain.`, "info");
  };

  const k = keys[0]!;
  if (k === "orb:transmute" || k === "orb:alchemy") {
    next.rarity = k === "orb:transmute" ? "magic" : "rare";
    for (let i = 0; i < (k === "orb:transmute" ? 1 : 4); i++) addMod(step.target ?? "(random mod)", "unknown");
    out.deterministic = false;
  } else if (k === "orb:augment" || k === "orb:regal" || k === "orb:exalt") {
    const exaltOmen = omens.find((o) => o?.kind === "exalt");
    const side = exaltOmen?.side;
    if (k !== "orb:regal") slotCheck(side, step.action);
    if (k === "orb:regal") next.rarity = "rare";
    addMod(step.target ?? "(random mod)", side ?? "unknown");
    out.deterministic = false;
  } else if (k === "orb:annul") {
    const lightOmen = omens.find((x) => x?.kind === "light");
    if (lightOmen) {
      const desCands = item.mods.filter((m) => m.desecrated && !m.fractured);
      if (!desCands.length) {
        block("Omen of Light + Orb of Annulment requires a Desecrated modifier to remove; none is present.");
      } else if (desCands.length === 1) {
        const m = desCands[0]!;
        next.mods = next.mods.filter((x) => x.text !== m.text);
        out.deterministic = true;
      } else {
        out.deterministic = false;
        next.uncertain = true;
        warn(`Omen of Light + Orb of Annulment removes a random Desecrated modifier (${desCands.length} candidates).`, "info");
      }
    } else {
      const o = omens.find((x) => x?.kind === "annul");
      removeRandom(o?.side, o ? `${step.action}` : "Orb of Annulment");
    }
  } else if (k === "orb:chaos") {
    const w = omens.find((x) => x?.kind === "whittling");
    const e = omens.find((x) => x?.kind === "erasure");
    const side = e?.side;
    const allSideCands = candidates(item, side);
    const cands = allSideCands.filter((m) => m.modLevel != null).sort((a, b) => a.modLevel! - b.modLevel!);
    if (w && cands.length && cands.length === allSideCands.length && cands[0]!.modLevel !== cands[1]?.modLevel) {
      const m = cands[0]!;
      next.mods = next.mods.filter((x) => x.text !== m.text);
      if (m.keep) warn(`Omen of Whittling removes the lowest-level modifier '${m.text}', which is a keeper (100%).`, "high");
      addMod(step.target ?? "(random mod)", "unknown");
    } else {
      removeRandom(side, e ? step.action : "Chaos Orb");
      addMod(step.target ?? "(random mod)", "unknown");
    }
    out.deterministic = false;
  } else if (k === "orb:fracture") {
    if (item.mods.some((m) => m.fractured)) {
      block("Item already has a Fractured modifier; Fracturing Orb cannot be used again.");
    } else {
      const fracturable = item.mods.filter((m) => !m.desecrated && !m.fractured);
      if (fracturable.length < 4) {
        block(`Fracturing Orb requires at least 4 non-Desecrated modifiers (item has ${fracturable.length}).`);
      } else {
        out.deterministic = false;
        next.uncertain = true;
        warn(`Fracturing Orb locks 1 random modifier out of ${fracturable.length} fracturable modifiers (${pct(1 / fracturable.length)} per mod).`, "info");
      }
    }
  } else if (k === "desecrate") {
    if (item.mods.some((m) => m.desecrated)) {
      block("Item already has a Desecrated modifier; remove it with Omen of Light + Orb of Annulment first.");
    } else {
      const nec = omens.find((x) => x?.kind === "necromancy");
      slotCheck(nec?.side, step.action);
      addMod(step.target ?? "(desecrated mod)", nec?.side ?? "unknown", { desecrated: true });
      out.deterministic = false;
    }
  } else if (k === "bloodvial") {
    removeRandom("suffix", bloodvial?.name ?? step.action);
    if (!isBlocked()) {
      addMod(step.target ?? "(bloodvial suffix)", "suffix");
      out.deterministic = false;
    }
  } else if (k === "essence:magic_to_rare") {
    if (essence?.tier === "perfect") warn("Perfect Essences replace a mod and need a Rare item.");
    next.rarity = "rare";
    slotCheck(eRule && eRule.side !== "both" ? eRule.side : undefined, essence!.name, next);
    addMod(eRule?.modText ?? "(essence mod)", eRule && eRule.side !== "both" ? eRule.side : "unknown", { essence: true });
  } else if (k === "essence:rare_replace" || k === "essence:rare_replace_fractured") {
    const o = omens.find((x) => x?.kind === "crystallisation");
    removeRandom(o?.side, `${essence!.name}${o ? ` + ${o.name}` : ""}`);
    if (!isBlocked()) {
      const es = eRule && eRule.side !== "both" ? eRule.side : "unknown";
      if (o?.side && es !== "unknown" && es !== o.side) warn(`${o.name} removes a ${o.side} but the essence adds a ${es}; the ${es} side needs a free slot (unverified).`);
      addMod(eRule?.modText ?? "(essence mod)", es, {
        essence: true,
        ...(k === "essence:rare_replace_fractured" ? { fractured: true } : {}),
      });
    }
  } else if (k.startsWith("forgemark:")) {
    out.deterministic = false;
    next.uncertain = true;
    const keepers = item.mods.filter((m) => m.keep && !m.fractured);
    if (keepers.length) warn(`${step.action} replaces unwanted modifiers; keepers (${keepers.map((m) => `'${m.text}'`).join(", ")}) must be locked/fractured first (unverified).`, "high");
    out.rules_applied.push({ id: "forgemark.lock-odds", effect: "Which modifiers are replaced/locked is not confirmed.", verified: false, source: "validator" });
  }
  if (isBlocked()) return { result: out, next: item };
  return { result: out, next };
}

export type Verdict = "valid" | "invalid" | "unverified-rules-used";

export interface SequenceValidation {
  verdict: Verdict;
  steps: Array<StepValidation & { index: number; item_after: CraftItemState }>;
  blocked: Array<{ index: number; action: string; reasons: string[] }>;
  unverified_rules: string[];
  risks: Array<StepRisk & { step: number }>;
  final_state: CraftItemState;
}

/** Simulates an ordered list of steps; a blocked step leaves the state unchanged so later steps are judged on what really holds. */
export function validateCraftSequence(
  item: CraftItemState,
  steps: Array<CraftStep | string>,
  rules: readonly CraftingRule[] = DEFAULT_CRAFTING_RULES,
): SequenceValidation {
  let state = item;
  const out: SequenceValidation["steps"] = [];
  steps.forEach((s, i) => {
    const step = typeof s === "string" ? { action: s } : s;
    const { result, next } = validateCraftStep(state, step, rules);
    state = next;
    out.push({ ...result, index: i + 1, item_after: next });
  });
  const blocked = out.filter((s) => s.status === "blocked").map((s) => ({ index: s.index, action: s.action, reasons: s.reasons }));
  const unverified = [...new Set(out.flatMap((s) => s.rules_applied.filter((r) => !r.verified).map((r) => r.id)))];
  const unrecognized = out.some((s) => s.status === "unrecognized");
  return {
    verdict: blocked.length ? "invalid" : unverified.length || unrecognized ? "unverified-rules-used" : "valid",
    steps: out,
    blocked,
    unverified_rules: unverified,
    risks: out.flatMap((s) => s.risks.map((r) => ({ ...r, step: s.index }))),
    final_state: state,
  };
}
