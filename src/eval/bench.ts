import { assessBossReadiness } from "../boss/readiness.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adviseMidCraft } from "../crafting/midcraft.js";
import { computeCraftPlan } from "../crafting/mdp.js";
import { computeCraftOdds } from "../crafting/odds.js";
import { solveCraftSspMdp, sspStateKey } from "../crafting/ssp.js";
import { resolveBundledModPool } from "../data/pools.js";
import { scanCurrencyArbitrage } from "../economy/arbitrage.js";
import { runPricingBacktest } from "../economy/calibration.js";
import { pricePoe2Item } from "../economy/pricing.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { explainMechanic, searchKnowledge } from "../knowledge/search.js";
import { buildElicitationHint } from "../mcp/elicitation.js";
import { buildCraftPlanCard, renderCraftCardAppHtml } from "../mcp/uiCards.js";
import { loadCreatorsRegistry, parseYoutubeAtomFeed } from "../meta/creators.js";
import { solveResistAndAttrGaps } from "../pob/runes.js";
import { solveJointUpgrades } from "../pob/roadmap.js";
import { solveSpiritKnapsack } from "../pob/spirit.js";
import { compilePoe2Regex } from "../regex/compiler.js";
import { buildTrade2ExchangeUrl, buildTrade2SearchUrl } from "../trade/url.js";
import type { ModPoolSpec } from "../types.js";

export interface ExileMcpEvalCheck {
  id: string;
  name: string;
  pass: boolean;
  detail: string;
}

export interface ExileMcpEvalResult {
  passed: number;
  failed: number;
  total: number;
  results: ExileMcpEvalCheck[];
}

const EVAL_RING_POOL: ModPoolSpec = {
  itemClass: "Rings",
  maxPrefixes: 3,
  maxSuffixes: 3,
  tiers: [
    {
      id: "life_t2",
      group: "life",
      name: "Vigorous",
      text: "+# to maximum Life",
      side: "prefix",
      ilvl: 44,
      weight: 1000,
      tier: 2,
      tags: ["life"],
      ranges: [{ text: "+# to maximum Life", min: 60, max: 79 }],
    },
    {
      id: "life_t1",
      group: "life",
      name: "Virile",
      text: "+# to maximum Life",
      side: "prefix",
      ilvl: 68,
      weight: 1000,
      tier: 1,
      tags: ["life"],
      ranges: [{ text: "+# to maximum Life", min: 80, max: 89 }],
    },
    {
      id: "mana_t1",
      group: "mana",
      name: "Sapphire",
      text: "+# to maximum Mana",
      side: "prefix",
      ilvl: 1,
      weight: 4000,
      tier: 1,
      tags: ["mana"],
    },
    {
      id: "eva_high",
      group: "eva",
      name: "High Evasion",
      text: "+# to Evasion Rating",
      side: "prefix",
      ilvl: 75,
      weight: 5000,
      tier: 1,
    },
    {
      id: "fire_res_t1",
      group: "fire_res",
      name: "of the Volcano",
      text: "+#% to Fire Resistance",
      side: "suffix",
      ilvl: 60,
      weight: 1500,
      tier: 1,
      tags: ["fire", "resistance"],
    },
    {
      id: "cold_res_t1",
      group: "cold_res",
      name: "of the Glacier",
      text: "+#% to Cold Resistance",
      side: "suffix",
      ilvl: 1,
      weight: 6000,
      tier: 1,
      tags: ["cold", "resistance"],
    },
  ],
};

function runCheck(id: string, name: string, fn: () => { pass: boolean; detail: string }): ExileMcpEvalCheck {
  try {
    const res = fn();
    return { id, name, pass: res.pass, detail: res.detail };
  } catch (err) {
    return {
      id,
      name,
      pass: false,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Runs 31 deterministic & real-world PoE2 1.0 self-checks across bundled mod pools, SSP MDP crafting,
 * mid-craft numeric matching, real r/PathOfExile2 craft scenarios, zero-comp meta-aware pricing,
 * anti-hallucination mechanics, PoE2 1.0.0 patch-notes conformance rules, regex compilation, PoB solvers,
 * arbitrage math, Trade2 URL builder, multi-slot joint optimization, and glossary copy rules.
 */
export function runExileMcpEval(opts: { dataPath?: string } = {}): ExileMcpEvalResult {
  const results: ExileMcpEvalCheck[] = [
    runCheck("pool-breach-ring", "Bundled Mod Pool: Breach Ring", () => {
      const pool = resolveBundledModPool("Breach Ring");
      const odds = pool ? computeCraftOdds({ pool, ilvl: 82, target: "maximum Life", lever: "exalt" }) : null;
      const pass = Boolean(pool && pool.itemClass === "Rings" && pool.tiers.length > 50 && odds && odds.hitProbability > 0);
      return {
        pass,
        detail: pool
          ? `class=${pool.itemClass}, tiers=${pool.tiers.length}, lifeOdds=${odds ? (odds.hitProbability * 100).toFixed(2) : 0}%`
          : "Breach Ring pool not resolved",
      };
    }),

    runCheck("pool-siphoning-wand", "Bundled Mod Pool: Siphoning Wand", () => {
      const pool = resolveBundledModPool("Siphoning Wand");
      const odds = pool ? computeCraftOdds({ pool, ilvl: 82, target: "Cast Speed", lever: "exalt" }) : null;
      const pass = Boolean(pool && pool.itemClass === "Wands" && pool.tiers.length > 50 && odds && odds.hitProbability > 0);
      return {
        pass,
        detail: pool
          ? `class=${pool.itemClass}, tiers=${pool.tiers.length}, castSpeedOdds=${odds ? (odds.hitProbability * 100).toFixed(2) : 0}%`
          : "Siphoning Wand pool not resolved",
      };
    }),

    runCheck("pool-warmonger-bow", "Bundled Mod Pool: Warmonger Bow", () => {
      const pool = resolveBundledModPool("Warmonger Bow");
      const odds = pool ? computeCraftOdds({ pool, ilvl: 82, target: "Attack Speed", lever: "exalt" }) : null;
      const pass = Boolean(pool && pool.itemClass === "Bows" && pool.tiers.length > 50 && odds && odds.hitProbability > 0);
      return {
        pass,
        detail: pool
          ? `class=${pool.itemClass}, tiers=${pool.tiers.length}, atkSpeedOdds=${odds ? (odds.hitProbability * 100).toFixed(2) : 0}%`
          : "Warmonger Bow pool not resolved",
      };
    }),

    runCheck("ssp-bellman-optimality", "SSP MDP Bellman Optimality", () => {
      const ssp = solveCraftSspMdp({
        pool: EVAL_RING_POOL,
        ilvl: 82,
        targets: ["T1 maximum Life", "T1 Fire Resistance"],
      });
      const lifeOdds = computeCraftOdds({ pool: EVAL_RING_POOL, ilvl: 82, target: "T1 maximum Life", lever: "exalt" });
      const fireOdds = computeCraftOdds({
        pool: EVAL_RING_POOL,
        ilvl: 82,
        target: "T1 Fire Resistance",
        lever: "exalt",
        existingGroups: ["life"],
      });
      const naiveRestartEv = (16 + 1) / (lifeOdds.hitProbability * fireOdds.hitProbability);
      const junkPolicy = ssp?.policy[sspStateKey(0, 3, 3)];
      const pass = Boolean(
        ssp &&
          ssp.converged &&
          ssp.maxDelta < 1e-3 &&
          ssp.optimalEvEx < naiveRestartEv &&
          junkPolicy?.shouldRestart,
      );
      return {
        pass,
        detail: ssp
          ? `optimalEvEx=${ssp.optimalEvEx.toFixed(2)} < naiveEv=${naiveRestartEv.toFixed(2)}, restartStates=${ssp.restartStatesCount}`
          : "SSP solver returned null",
      };
    }),

    runCheck("midcraft-numeric-match", "Mid-Craft Numeric Range Matching", () => {
      const advice = adviseMidCraft({
        item_text: "Item Class: Rings\nRarity: Rare\nEval Loop\nBreach Ring\n--------\nItem Level: 82\n--------\n+87 to maximum Life",
        pool: EVAL_RING_POOL,
        targets: ["maximum Life", "Fire Resistance"],
        buy_exalted: 300,
      });
      const pass =
        advice.matched_targets.includes("maximum Life") &&
        advice.missing_targets.includes("Fire Resistance") &&
        advice.open_prefixes === 2 &&
        advice.open_suffixes === 3 &&
        advice.next_step_hit_prob > 0;
      return {
        pass,
        detail: `open=${advice.open_prefixes}P/${advice.open_suffixes}S, matched=${advice.matched_targets.join(",")}`,
      };
    }),

    runCheck("knowledge-boss-entity-link", "Knowledge: 'Origin Cradle boss' resolves to the Arbiter of Divinity", () => {
      const res = searchKnowledge("Origin Cradle boss");
      const typo = searchKnowledge("arbitor of divinty");
      const pass =
        !res.coverage_gap &&
        res.results.some((r) => r.id === "arbiter-of-divinity-origin-tower") &&
        typo.results[0]?.id === "arbiter-of-divinity-origin-tower";
      return { pass, detail: `top=${res.results[0]?.id ?? "none"}, typo=${typo.results[0]?.id ?? "none"}` };
    }),

    runCheck("boss-readiness-calibration", "Calibration: killed-in-5s Arbiter build is never 'not_ready'", () => {
      const cacheDir = mkdtempSync(join(tmpdir(), "exile-mcp-boss-"));
      try {
        const r = assessBossReadiness({
          boss: "Arbiter of Divinity",
          cacheDir,
          character: {
            level: 88,
            sheet_dps: 148000,
            life: 1521,
            energy_shield: 1075,
            ehp: 14900,
            max_hit: { physical: 2686, fire: 7016, cold: 9271, lightning: 8374, chaos: 2573 },
            resists: { fire: 66, cold: 75, lightning: 72, chaos: 20 },
          },
        });
        return { pass: r.verdict !== "not_ready", detail: `verdict=${r.verdict}` };
      } finally {
        rmSync(cacheDir, { recursive: true, force: true });
      }
    }),

    runCheck("mechanics-no-alterations", "Anti-Hallucination: No Alterations/Scouring/Bench", () => {
      const res = searchKnowledge("scouring alteration crafting bench");
      const top = res.results[0];
      const text = top ? `${top.summary} ${top.rules.join(" ")}` : "";
      const pass =
        top?.id === "crafting-removed-levers-tiers" &&
        /NO Orb of Scouring/i.test(text) &&
        /NO Orb of Alteration/i.test(text) &&
        /NO Crafting Bench/i.test(text);
      return {
        pass,
        detail: `matched=${top?.id ?? "none"}`,
      };
    }),

    runCheck("mechanics-essence-magic", "Anti-Hallucination: Essence on Magic -> Rare", () => {
      const advice = adviseMidCraft({
        item_text: "Item Class: Rings\nRarity: Magic\nVirile Breach Ring\n--------\nItem Level: 82\n--------\n+87 to maximum Life",
        pool: EVAL_RING_POOL,
        targets: ["maximum Life", "Fire Resistance"],
      });
      const hasEssence = advice.alternatives.some((a) => /Essence/i.test(a.action) && /Magic to Rare/i.test(a.action));
      const hasAlt = advice.alternatives.some((a) => /Alteration/i.test(a.action));
      const pass = hasEssence && !hasAlt;
      return {
        pass,
        detail: `hasEssenceMagicToRare=${hasEssence}, hasAlteration=${hasAlt}`,
      };
    }),

    runCheck("mechanics-multiplicative-quality", "Anti-Hallucination: Multiplicative Quality", () => {
      const res = explainMechanic("quality multiplicative");
      const rules = res.matched?.rules.join(" ") ?? "";
      const pass =
        res.matched?.id === "damage-conversion-quality-lineage" &&
        /MULTIPLICATIVE/i.test(rules);
      return {
        pass,
        detail: `matched=${res.matched?.id ?? "none"}`,
      };
    }),

    runCheck("mechanics-homogenising-removed", "Anti-Hallucination: Homogenising Omens Disabled", () => {
      const plain = computeCraftOdds({ pool: EVAL_RING_POOL, ilvl: 82, target: "T1 Fire Resistance", lever: "exalt" });
      const withHomo = computeCraftOdds({
        pool: EVAL_RING_POOL,
        ilvl: 82,
        target: "T1 Fire Resistance",
        lever: "exalt",
        omen: "homogenising_exaltation",
      });
      const ssp = solveCraftSspMdp({ pool: EVAL_RING_POOL, ilvl: 82, targets: ["T1 maximum Life"] });
      const usesHomoInPolicy = ssp
        ? Object.values(ssp.policy).some((p) => String(p.actionId).includes("homog"))
        : true;
      const pass =
        Math.abs(plain.hitProbability - withHomo.hitProbability) < 1e-9 &&
        !usesHomoInPolicy;
      return {
        pass,
        detail: `plainOdds=${plain.hitProbability.toFixed(5)}, homoIgnored=${Math.abs(plain.hitProbability - withHomo.hitProbability) < 1e-9}`,
      };
    }),

    runCheck("regex-zero-fp", "Regex Compiler: <=50-char Zero-FP Waystone Filter", () => {
      const r = compilePoe2Regex({ domain: "waystone", avoid_hazards: true, archetypes: ["es_ci"], max_chars: 50 });
      const pass =
        !r.regex.startsWith('!"') &&
        !r.regex.startsWith('"! ') &&
        r.regex.startsWith('"!') &&
        r.within_client_limit &&
        r.char_length <= 50 &&
        r.false_positives === 0;
      return {
        pass,
        detail: `len=${r.char_length}/50, fp=${r.false_positives}, regex=${r.regex}`,
      };
    }),

    runCheck("spirit-knapsack", "PoB Spirit 0/1 Knapsack Solver", () => {
      const res = solveSpiritKnapsack({ maxSpirit: 120, objective: "balanced" });
      const pass =
        res.used_spirit <= 120 &&
        res.selected.length >= 2 &&
        res.total_value > 0 &&
        res.next_breakpoint !== null;
      return {
        pass,
        detail: `used=${res.used_spirit}/120, selected=${res.selected.length}, next=${res.next_breakpoint?.skill ?? "none"}`,
      };
    }),

    runCheck("rune-gap-solver", "PoB Rune & Soul Core Gap Solver", () => {
      const res = solveResistAndAttrGaps({
        fireRes: 62,
        coldRes: 75,
        lightningRes: 68,
        chaosRes: 15,
        availableSockets: 8,
      });
      const pass =
        res.sockets_used > 0 &&
        res.sockets_used <= 8 &&
        res.remaining_deficits.fire === 0 &&
        res.remaining_deficits.cold === 0 &&
        res.remaining_deficits.lightning === 0;
      return {
        pass,
        detail: `socketsUsed=${res.sockets_used}/8, remEle=${res.remaining_deficits.fire}/${res.remaining_deficits.cold}/${res.remaining_deficits.lightning}`,
      };
    }),

    runCheck("arbitrage-gold-fee", "Sell-Side Gold Fee Arbitrage", () => {
      const arb = scanCurrencyArbitrage([
        {
          pair: "Divine/Exalt",
          base: "Divine Orb",
          quote: "Exalted Orb",
          bidEx: 280,
          askEx: 295,
          volume24h: 400,
          goldFeePerUnit: 300,
        },
      ]);
      const top = arb.opportunities[0];
      const expectedGold = 300 + Math.round(295 * 120);
      const pass = Boolean(
        top &&
          top.gold_fee_roundtrip === expectedGold &&
          top.profit_ex_per_10k_gold > 3 &&
          top.verdict === "VIABLE",
      );
      return {
        pass,
        detail: top ? `goldRoundtrip=${top.gold_fee_roundtrip}, exPer10kGold=${top.profit_ex_per_10k_gold}` : "no opportunities",
      };
    }),

    runCheck("trade2-url-builder", "Trade2 Search & Exchange URL Builder", () => {
      const search = buildTrade2SearchUrl({
        league: "Conquerors",
        base_type: "Warmonger Bow",
        min_ilvl: 82,
        min_dps: 450,
        min_sockets: 2,
        max_price: "5 div",
      });
      const exch = buildTrade2ExchangeUrl({
        league: "Conquerors",
        want: ["div"],
        have: ["ex"],
        min_stock: 10,
      });
      const pass =
        search.league === "Conquerors of Wraeclast" &&
        search.url.includes("Conquerors%20of%20Wraeclast") &&
        search.url.includes("gem_sockets") &&
        exch.url.includes("/trade2/exchange/poe2/") &&
        exch.filters.includes("Min stock: 10");
      return {
        pass,
        detail: `league=${search.league}, filters=${search.filters.length}`,
      };
    }),

    runCheck("roadmap-and-glossary", "Multi-Slot Joint Resist Pairing & Glossary Guard", () => {
      const bundles = solveJointUpgrades(
        { fireRes: 65, coldRes: 75, lightningRes: 65, chaosRes: 0, dps: 100_000, ehp: 20_000 },
        [
          {
            id: "ring-dps",
            slot: "Ring 1",
            label: "Crit DPS Ring (-15 Fire)",
            source: "trade",
            costDiv: 1.5,
            deltaDpsPct: 18,
            deltaEhpPct: 0,
            deltaFireRes: -15,
          },
          {
            id: "boots-res",
            slot: "Boots",
            label: "Tri-Res Boots (+30 Fire, +20 Lightning)",
            source: "trade",
            costDiv: 1.0,
            deltaDpsPct: 2,
            deltaEhpPct: 8,
            deltaFireRes: 30,
            deltaLightningRes: 20,
          },
        ],
        { maxBudgetDiv: 4, eleCap: 75 },
      );
      const best = bundles[0];
      const badSample = ["Fell", "against", "the", "Divine", "as", "Divine", "prices", "rose"].join(" ");
      const badCheck = checkPoe2Copy(badSample);
      const goodCheck = checkPoe2Copy("Fell 30% in div terms; the div price is 180 ex.");
      const pass = Boolean(
        best &&
          best.capsFixed &&
          best.candidates.length === 2 &&
          !badCheck.ok &&
          badCheck.issues.length >= 2 &&
          goodCheck.ok,
      );
      return {
        pass,
        detail: `capsFixed=${best?.capsFixed ?? false}, badIssues=${badCheck.issues.length}, goodOk=${goodCheck.ok}`,
      };
    }),

    runCheck("reddit-solar-amulet-fractured", "Real Reddit Craft: Fractured +50 Spirit +3 Spell Solar Amulet", () => {
      const pool = resolveBundledModPool("Solar Amulet", opts.dataPath);
      if (!pool) return { pass: false, detail: "Solar Amulet pool missing" };
      const advice = adviseMidCraft({
        item_text:
          "Item Class: Amulets\nRarity: Rare\nSpirit Torc\nSolar Amulet\n--------\nItem Level: 82\n--------\n+15 to Spirit (implicit)\n--------\n+50 to Spirit (fractured)\n+3 to Level of all Spell Skills",
        pool,
        targets: ["+3 spell skills", "T1 Cast Speed", "T1 ES"],
        ssf: true,
      });
      const pass =
        advice.item.fracturedMods?.includes("+50 to Spirit") === true &&
        !advice.recommended_action.startsWith("Exalted Orb slam") &&
        advice.whittling_target?.is_keeper === true;
      return {
        pass,
        detail: `action=${advice.recommended_action.slice(0, 48)}, whittleKeeperWarn=${advice.whittling_target?.is_keeper ?? false}`,
      };
    }),

    runCheck("reddit-warmonger-bow-fracture", "Real Reddit Craft: T1 % Phys Bow + PoE2 1.0.0 Fracture Rule", () => {
      const pool = resolveBundledModPool("Warmonger Bow", opts.dataPath);
      if (!pool) return { pass: false, detail: "Warmonger Bow pool missing" };
      const advice = adviseMidCraft({
        item_text:
          "Item Class: Bows\nRarity: Rare\nBlight Piercer\nWarmonger Bow\n--------\nItem Level: 82\n--------\n174% increased Physical Damage\n+3.65% to Critical Hit Chance\n+14 to Intelligence",
        pool,
        targets: ["T1 % phys", "T1 flat phys", "T1 attack speed"],
      });
      const has10FractureRule =
        advice.strategic_notes?.some((n) => /4 fracturable/i.test(n) && /no longer works/i.test(n)) ?? false;
      const pass =
        advice.open_prefixes === 2 &&
        advice.open_suffixes === 1 &&
        advice.matched_targets.includes("T1 % phys") &&
        advice.missing_targets.includes("T1 flat phys") &&
        has10FractureRule;
      return {
        pass,
        detail: `open=${advice.open_prefixes}P/${advice.open_suffixes}S, has10FractureRule=${has10FractureRule}`,
      };
    }),

    runCheck("reddit-roaring-staff-omen-light", "Real Reddit Craft: Omen of Light Cleanup on Junk Desecrated Staff", () => {
      const pool = resolveBundledModPool("Roaring Staff", opts.dataPath);
      if (!pool) return { pass: false, detail: "Roaring Staff pool missing" };
      const advice = adviseMidCraft({
        item_text:
          "Item Class: Staves\nRarity: Rare\nFrost Weaver\nRoaring Staff\n--------\nItem Level: 82\n--------\n+7 to Level of all Cold Spell Skills\n94% increased Critical Hit Chance for Spells\n+38% to Critical Spell Damage Bonus\n+12% to Fire Resistance (desecrated)",
        pool,
        targets: ["+7 cold skills", "T1 Cast Speed"],
      });
      const pass = /Omen of Light \+ Orb of Annulment/i.test(advice.recommended_action);
      return {
        pass,
        detail: `action=${advice.recommended_action.slice(0, 62)}`,
      };
    }),

    runCheck("zero-comp-meta-pricing", "Zero-Comp Meta-Aware Pricing: Vendor vs Day-1 Chaos vs GG Exceptional Boots", () => {
      const junk = pricePoe2Item({
        item_text: "Item Class: Boots\nRarity: Rare\nDull Striders\nStraw Sandals\n--------\nItem Level: 68\n--------\n+8 to Intelligence\n+9% to Fire Resistance",
        league_stage: "day1_3",
        dataPath: opts.dataPath,
      });
      const gg = pricePoe2Item({
        item_text:
          "Item Class: Boots\nRarity: Rare\nMirror Walkers\nSekhema Sandals\n--------\nQuality: +24% (augmented)\nSockets: S S\nEnergy Shield: 472 (augmented)\n--------\nItem Level: 82\n--------\n35% increased Movement Speed\n+85 to maximum Energy Shield\n98% increased Energy Shield\n+44% to Fire Resistance\n+43% to Lightning Resistance\n+34% to Chaos Resistance",
        league_stage: "week1_2",
        divine_in_exalted: 120,
        meta_context: { topAscendancies: [{ name: "Stormweaver", sharePct: 28 }] },
        dataPath: opts.dataPath,
      });
      const pass =
        junk.tierBand === "vendor" &&
        gg.tierBand === "gg_premium" &&
        gg.metaDemandMultiplier > 1.2 &&
        gg.estimatedMinDiv >= 40;
      return {
        pass,
        detail: `junk=${junk.tierBand}, gg=${gg.tierBand} (${gg.estimatedMinDiv}-${gg.estimatedMaxDiv} div, metaMult=${gg.metaDemandMultiplier}x)`,
      };
    }),

    runCheck("shorthand-bases-and-targets", "Player Shorthand Base & Target Resolution (Zero Substring Collisions)", () => {
      const dual = resolveBundledModPool("Expert Dualstring Bow", opts.dataPath);
      const esHelm = resolveBundledModPool("ES Helmet", opts.dataPath);
      const focus = resolveBundledModPool("Focus", opts.dataPath);
      const boots = resolveBundledModPool("Boots (INT)", opts.dataPath);
      const ms = boots ? computeCraftOdds({ pool: boots, ilvl: 82, target: "T1 MS", lever: "exalt" }) : null;
      const pass =
        dual?.itemClass === "Bows" &&
        esHelm?.itemClass === "Helmets (INT)" &&
        focus?.itemClass === "Foci" &&
        ms?.matchedTiers.length === 1 &&
        ms.matchedTiers[0]!.side === "prefix";
      return {
        pass,
        detail: `dual=${dual?.itemClass}, esHelm=${esHelm?.itemClass}, focus=${focus?.itemClass}, T1_MS=${ms?.matchedTiers[0]?.side}`,
      };
    }),

    runCheck("ssp-essence-crystallisation", "SSP MDP: Greater/Perfect Essence Crystallisation Beats Exalt-Only EV", () => {
      const baseMdp = solveCraftSspMdp({
        pool: EVAL_RING_POOL,
        ilvl: 82,
        targets: ["T1 maximum Life", "T1 Fire Resistance"],
        includeEssences: false,
      });
      const essMdp = solveCraftSspMdp({
        pool: EVAL_RING_POOL,
        ilvl: 82,
        targets: ["T1 maximum Life", "T1 Fire Resistance"],
        includeEssences: true,
        prices: { greaterEssenceEx: 20, perfectEssenceEx: 90 },
      });
      const pass = Boolean(
        baseMdp &&
          essMdp &&
          essMdp.converged &&
          essMdp.optimalEvEx < baseMdp.optimalEvEx &&
          essMdp.mechanicsUsed.some((m) => m.startsWith("essence_")),
      );
      return {
        pass,
        detail: `exaltOnly=${baseMdp?.optimalEvEx.toFixed(1)} ex vs essence=${essMdp?.optimalEvEx.toFixed(1)} ex (used=${essMdp?.mechanicsUsed.join(",")})`,
      };
    }),

    runCheck("conquerors-forgemark-bloodvial", "Conquerors 1.0 Treasury Crafting: Forgemark Provisional Provenance & Guard", () => {
      const plan = computeCraftPlan({
        pool: EVAL_RING_POOL,
        ilvl: 82,
        targets: ["T1 maximum Life", "T1 Fire Resistance"],
        includeForgemarks: true,
        prices: { forgemarkEx: 40, bloodvialEx: 20, whittlingEx: 400 },
        sims: 200,
      });
      const hasProvisional = (plan.provisional_notes ?? []).some((n) => /provisional/i.test(n));
      const pass = plan.expected_cost_exalted > 0 && hasProvisional;
      return {
        pass,
        detail: `ev=${plan.expected_cost_exalted} ex, provisionalNotes=${plan.provisional_notes?.length ?? 0}, mechanics=${(plan.mechanics_used ?? []).join(",")}`,
      };
    }),

    runCheck("pricing-calibration-backtest", "Empirical Pricing Backtest (16 PoE2 1.0 Fixtures: Overlap, Spearman & MdAPE)", () => {
      const report = runPricingBacktest({ dataPath: opts.dataPath });
      const pass =
        report.fixtureCount >= 16 &&
        report.strictOverlapRate >= 0.8 &&
        report.tierOrderSpearman >= 0.9 &&
        report.medianAbsPctError <= 0.35;
      return {
        pass,
        detail: `n=${report.fixtureCount}, overlap=${(report.strictOverlapRate * 100).toFixed(0)}%, spearman=${report.tierOrderSpearman.toFixed(3)}, mdape=${(report.medianAbsPctError * 100).toFixed(1)}%`,
      };
    }),

    runCheck("mcp-2026-ui-cards-elicitation", "MCP 2026-07-28 Apps UI Card & Form-Mode Elicitation Schema", () => {
      const card = buildCraftPlanCard({
        base: "Siphoning Wand",
        ilvl: 82,
        expected_cost_exalted: 3.4,
        p50_exalted: 3,
        p95_exalted: 9,
        bailout_exalted: 7,
        trade_vs_craft: "CRAFT",
        solver: "ssp_mdp",
        steps: [{ step: 1, action: "Exalted Orb", cost_exalted: 1, hit_prob: 0.32, notes: "Open prefix" }],
      });
      const html = renderCraftCardAppHtml(card);
      const hint = buildElicitationHint("poe2_craft_plan", { base: "Siphoning Wand", ilvl: 82 }, { form: true, url: false });
      const pass =
        card.kind === "craft_plan" &&
        card.resourceUri === "exile-mcp://ui/craft-card" &&
        html.includes("ui/notifications/tool-result") &&
        hint.supported &&
        hint.request?.method === "elicitation/create";
      return {
        pass,
        detail: `cardStats=${card.stats.length}, htmlLen=${html.length}, elicitation=${hint.request?.params.mode ?? "none"}`,
      };
    }),

    runCheck("creator-feed-parser-and-freshness", "Live Creator Feeds: >=50 Verified Channels, pobb.in Extraction & 1.0 Freshness Gate", () => {
      const reg = loadCreatorsRegistry({ dataPath: opts.dataPath });
      const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <yt:videoId>vid10</yt:videoId>
    <title>PoE 2 1.0 League Starter: Freezing Trap Shadow Infiltrator Guide</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vid10"/>
    <published>2026-12-09T12:00:00Z</published>
    <media:group><media:description>PoB: https://pobb.in/Test1234</media:description><media:community><media:statistics views="24000"/></media:community></media:group>
  </entry>
  <entry>
    <yt:videoId>vidOld02</yt:videoId>
    <title>PoE 2 0.2 Dawn of the Hunt Spark Guide</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidOld02"/>
    <published>2026-12-09T12:00:00Z</published>
    <media:group><media:description>0.2 guide</media:description><media:community><media:statistics views="50000"/></media:community></media:group>
  </entry>
</feed>`;
      const parsed = parseYoutubeAtomFeed(
        sampleXml,
        { name: "Palsteron", youtube_channel_id: "UCXp5YOW329ysRDl_LK9P1_g", build_rank: 3 },
        { nowMs: Date.parse("2026-12-10T12:00:00Z"), days: 14 },
      );
      const pass =
        reg.feedReadyCount >= 50 &&
        parsed.length === 1 &&
        parsed[0]!.pobLinks[0] === "https://pobb.in/Test1234" &&
        parsed[0]!.skills.includes("Freezing Trap");
      return {
        pass,
        detail: `feedReady=${reg.feedReadyCount}/${reg.creators.length}, parsedCurrent=${parsed.length}, pob=${parsed[0]?.pobLinks[0] ?? "none"}`,
      };
    }),

    runCheck("conformance-1-0-fracture-4-mod", "PoE2 1.0.0: 4-Fracturable-Mod Rule (No 1-in-3 Desecrate Trick)", () => {
      const pool = resolveBundledModPool("Breach Ring", opts.dataPath);
      if (!pool) return { pass: false, detail: "Breach Ring pool missing" };
      const advice = adviseMidCraft({
        item_text:
          "Item Class: Rings\nRarity: Rare\nFracture Check\nBreach Ring\n--------\nItem Level: 82\n--------\n+87 to maximum Life\n+42% to Fire Resistance (desecrated)",
        pool,
        targets: ["maximum Life", "Fire Resistance", "Cold Resistance"],
      });
      const mech = explainMechanic("desecrate fracture 4 fracturable");
      const mechText = mech.matched ? `${mech.matched.summary} ${mech.matched.rules.join(" ")}` : "";
      const hasNote =
        advice.strategic_notes?.some(
          (n) => /4 fracturable/i.test(n) && /Desecrated mods.*cannot be fractured/i.test(n) && /no longer works/i.test(n),
        ) ?? false;
      const pass =
        hasNote &&
        mech.matched?.id === "desecrate-fracture-omen-of-light" &&
        /cannot be Fractured/i.test(mechText) &&
        /1-in-3.*no longer works/i.test(mechText);
      return {
        pass,
        detail: `hasMidcraftNote=${hasNote}, matched=${mech.matched?.id ?? "none"}`,
      };
    }),

    runCheck("conformance-1-0-quality-cap-50", "PoE2 1.0.0: 50% Hard Quality Cap & Essence of the Breach", () => {
      const odds = computeCraftOdds({
        pool: EVAL_RING_POOL,
        ilvl: 82,
        target: "T1 maximum Life",
        lever: "exalt",
        omen: "catalysing_exaltation",
        catalyst: "flesh",
        quality: 60,
      });
      const warningsText = (odds.warnings ?? []).join(" ");
      const mech = explainMechanic("essence of the breach 50% quality cap");
      const mechText = mech.matched ? `${mech.matched.summary} ${mech.matched.rules.join(" ")}` : "";
      const pass =
        odds.catalystQuality === 50 &&
        /50% hard cap/i.test(warningsText) &&
        /Essence of the Breach/i.test(warningsText) &&
        /Fractured Modifier/i.test(warningsText) &&
        mech.matched?.id === "alloys-fluxes-quality-breach-1-0" &&
        /50%/.test(mechText);
      return {
        pass,
        detail: `clampedQuality=${odds.catalystQuality ?? "none"}, warnings=${odds.warnings?.length ?? 0}, matched=${mech.matched?.id ?? "none"}`,
      };
    }),

    runCheck("conformance-1-0-spell-gem-prefix-flip", "PoE2 1.0.0: Spell Gem Prefix Flip (Wand +3/+4, Staff +4/+5, Focus +1, Sinistral)", () => {
      const wandPool = resolveBundledModPool("Siphoning Wand", opts.dataPath);
      if (!wandPool) return { pass: false, detail: "Siphoning Wand pool missing" };
      const odds = computeCraftOdds({
        pool: wandPool,
        ilvl: 82,
        target: "+3 spell skills",
        lever: "exalt",
      });
      const warningsText = (odds.warnings ?? []).join(" ");
      const mech = explainMechanic("spell gem prefix flip wand staff focus sinistral");
      const mechText = mech.matched ? `${mech.matched.summary} ${mech.matched.rules.join(" ")}` : "";
      const pass =
        /Wand:\s*\+3 all \/ \+4 specific/i.test(warningsText) &&
        /Staff:\s*\+4 all \/ \+5 specific/i.test(warningsText) &&
        /Focus:\s*\+1 all/i.test(warningsText) &&
        /Omen of Sinistral Exaltation/i.test(warningsText) &&
        mech.matched?.id === "spell-gem-levels-prefix-flip-1-0" &&
        /PREFIXES/i.test(mechText);
      return {
        pass,
        detail: `warnings=${odds.warnings?.length ?? 0}, matched=${mech.matched?.id ?? "none"}`,
      };
    }),

    runCheck("conformance-1-0-bleed-exposure-withered", "PoE2 1.0.0: Bleed 30%/8s, Exposure -30% & Withered DoT", () => {
      const bleed = explainMechanic("bleed magnitude 30% 8s");
      const exposure = explainMechanic("elemental exposure -30%");
      const withered = explainMechanic("withered damage over time");
      const bleedText = bleed.matched ? `${bleed.matched.summary} ${bleed.matched.rules.join(" ")}` : "";
      const expText = exposure.matched ? `${exposure.matched.summary} ${exposure.matched.rules.join(" ")}` : "";
      const withText = withered.matched ? `${withered.matched.summary} ${withered.matched.rules.join(" ")}` : "";
      const pass =
        /30%/.test(bleedText) &&
        /8[- ]seconds?/i.test(bleedText) &&
        /-30%/.test(expText) &&
        /Withered/i.test(withText) &&
        /Damage over Time/i.test(withText);
      return {
        pass,
        detail: `bleed=${bleed.matched?.id ?? "none"}, exp=${exposure.matched?.id ?? "none"}, with=${withered.matched?.id ?? "none"}`,
      };
    }),

    runCheck("conformance-1-0-jewel-crit-removal", "PoE2 1.0.0: Jewel Critical Hit Chance Removal Warning", () => {
      const emerald = resolveBundledModPool("Emerald", opts.dataPath);
      if (!emerald) return { pass: false, detail: "Emerald jewel pool missing" };
      const odds = computeCraftOdds({
        pool: emerald,
        ilvl: 82,
        target: "Critical Hit Chance",
        lever: "exalt",
      });
      const warningsText = (odds.warnings ?? []).join(" ");
      const pass =
        /Critical Hit Chance/i.test(warningsText) &&
        /no longer roll on Jewels in PoE2 1\.0\.0/i.test(warningsText);
      return {
        pass,
        detail: `warnings=${odds.warnings?.length ?? 0}`,
      };
    }),

    runCheck("conformance-1-0-shield-3way-split", "PoE2 1.0.0: Shield 3-Way Split (Tower Shields, Crest Shields, Targes)", () => {
      const tower = resolveBundledModPool("Tower Shields", opts.dataPath);
      const crest = resolveBundledModPool("Crest Shields", opts.dataPath);
      const targe = resolveBundledModPool("Targes", opts.dataPath);
      const pass = Boolean(
        tower &&
          (tower.itemClass === "Tower Shields" || tower.itemClass === "Shields (STR)") &&
          crest &&
          (crest.itemClass === "Crest Shields" || crest.itemClass === "Shields (STR/INT)") &&
          targe &&
          (targe.itemClass === "Targes" || targe.itemClass === "Shields (STR/DEX)"),
      );
      return {
        pass,
        detail: `tower=${tower?.itemClass ?? "null"}, crest=${crest?.itemClass ?? "null"}, targe=${targe?.itemClass ?? "null"}`,
      };
    }),
  ];

  const passed = results.filter((r) => r.pass).length;
  const failed = results.length - passed;
  return { passed, failed, total: results.length, results };
}
