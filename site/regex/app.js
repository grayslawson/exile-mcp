import { compilePoe2Regex } from "./lib/regex/compiler.js";
import { WAYSTONE_BUILD_PRESETS, WAYSTONE_MODS } from "./lib/data/waystone-mods.js";
import { POE2_TABLET_MODS } from "./lib/data/regex-mod-tables.js";

const PRESET_LABELS = {
  es_ci: "ES / CI",
  cold_freeze: "Cold / Freeze",
  es_evasion: "ES + Evasion",
  mana_stacker: "Mana Stacker",
  crit: "Crit Build",
  chaos_low: "Low Chaos Res",
  evasion: "Evasion",
  minion: "Minions",
  bleed: "Bleed",
  melee: "Melee / Slam",
  leech: "Leech",
};

const TABLET_TYPES = [
  "irradiated",
  "ritual",
  "delirium",
  "breach",
  "abyss",
  "temple",
  "overseer",
  "expedition",
];

const state = {
  domain: "waystone",
  max: 50,
  preset: "es_ci",
  excludedWsIds: new Set(),
  excludedTbTexts: new Set(),
  tabletTypes: new Set(),
  minTier: "",
  maxTier: "",
  minRev: "",
  ir: "",
  pack: "",
  wd: "",
  mr: "",
  me: "",
  uses: "",
  rare: false,
  magic: false,
  delir: false,
  uncorr: false,
  corr: false,
  r10: false,
  opt: true,
  must: "",
  extraExclude: "",
};

const $ = (id) => document.getElementById(id);

function parseIntOrUndef(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? Math.floor(n) : undefined;
}

function splitCsv(raw) {
  return String(raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function loadStateFromUrl() {
  const rawSearch = window.location.search.slice(1);
  const rawHash = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : "";
  const params = new URLSearchParams(rawSearch || rawHash);
  if (![...params.keys()].length) return;

  const domain = (params.get("domain") || "").toLowerCase();
  if (["waystone", "tablet", "vendor", "relic"].includes(domain)) state.domain = domain;

  const max = parseIntOrUndef(params.get("max"));
  if (max === 250 || max === 50) state.max = max;

  if (params.has("preset")) {
    const p = params.get("preset") || "";
    state.preset = WAYSTONE_BUILD_PRESETS[p] ? p : "";
  }
  if (params.has("exclude")) {
    state.excludedWsIds = new Set(splitCsv(params.get("exclude")));
  }
  if (params.has("tmod")) {
    state.excludedTbTexts = new Set(splitCsv(params.get("tmod")));
  }
  if (params.has("types")) {
    state.tabletTypes = new Set(splitCsv(params.get("types")).filter((t) => TABLET_TYPES.includes(t)));
  }

  state.minTier = params.get("minTier") || params.get("tier") || "";
  state.maxTier = params.get("maxTier") || "";
  state.minRev = params.get("minRev") || "";
  state.ir = params.get("ir") || "";
  state.pack = params.get("pack") || "";
  state.wd = params.get("wd") || "";
  state.mr = params.get("mr") || "";
  state.me = params.get("me") || "";
  state.uses = params.get("uses") || "";
  state.rare = params.get("rare") === "1";
  state.magic = params.get("magic") === "1";
  state.delir = params.get("delir") === "1";
  state.uncorr = params.get("uncorr") === "1";
  state.corr = params.get("corr") === "1";
  state.r10 = params.get("r10") === "1";
  state.opt = params.get("opt") !== "0";
  state.must = params.get("want") || "";
  state.extraExclude = params.get("x") || "";
}

function buildShareQuery() {
  const p = new URLSearchParams();
  p.set("domain", state.domain);
  if (state.domain === "waystone" && state.preset) p.set("preset", state.preset);
  p.set("max", String(state.max));
  if (state.excludedWsIds.size) p.set("exclude", [...state.excludedWsIds].join(","));
  if (state.tabletTypes.size) p.set("types", [...state.tabletTypes].join(","));
  if (state.excludedTbTexts.size) p.set("tmod", [...state.excludedTbTexts].join(","));
  if (state.minTier) p.set("minTier", state.minTier);
  if (state.maxTier) p.set("maxTier", state.maxTier);
  if (state.minRev) p.set("minRev", state.minRev);
  if (state.ir) p.set("ir", state.ir);
  if (state.pack) p.set("pack", state.pack);
  if (state.wd) p.set("wd", state.wd);
  if (state.mr) p.set("mr", state.mr);
  if (state.me) p.set("me", state.me);
  if (state.uses) p.set("uses", state.uses);
  if (state.rare) p.set("rare", "1");
  if (state.magic) p.set("magic", "1");
  if (state.delir) p.set("delir", "1");
  if (state.uncorr) p.set("uncorr", "1");
  if (state.corr) p.set("corr", "1");
  if (state.r10) p.set("r10", "1");
  if (!state.opt) p.set("opt", "0");
  if (state.must.trim()) p.set("want", state.must.trim());
  if (state.extraExclude.trim()) p.set("x", state.extraExclude.trim());
  return p.toString();
}

function syncControlsFromState() {
  for (const btn of document.querySelectorAll("#domain-row .chip")) {
    btn.classList.toggle("is-active", btn.getAttribute("data-domain") === state.domain);
  }
  for (const btn of document.querySelectorAll("#max-row .chip")) {
    btn.classList.toggle("is-active", Number(btn.getAttribute("data-max")) === state.max);
  }
  $("waystone-controls").classList.toggle("hidden", state.domain !== "waystone");
  $("tablet-controls").classList.toggle("hidden", state.domain !== "tablet");

  for (const btn of document.querySelectorAll("#preset-row .chip")) {
    btn.classList.toggle("is-active", btn.getAttribute("data-preset") === state.preset);
  }
  for (const btn of document.querySelectorAll("#ws-mod-list .mod-item")) {
    const id = btn.getAttribute("data-mod-id");
    const inPreset = state.preset && (WAYSTONE_BUILD_PRESETS[state.preset] || []).includes(id);
    btn.classList.toggle("is-selected", state.excludedWsIds.has(id) || Boolean(inPreset));
  }
  for (const btn of document.querySelectorAll("#tablet-types-row .chip")) {
    btn.classList.toggle("is-active", state.tabletTypes.has(btn.getAttribute("data-type")));
  }
  for (const btn of document.querySelectorAll("#tb-mod-list .mod-item")) {
    btn.classList.toggle("is-selected", state.excludedTbTexts.has(btn.getAttribute("data-tb-text")));
  }

  $("ws-min-tier").value = state.minTier;
  $("ws-max-tier").value = state.maxTier;
  $("ws-min-rev").value = state.minRev;
  $("ws-ir").value = state.ir;
  $("ws-pack").value = state.pack;
  $("ws-wd").value = state.wd;
  $("ws-mr").value = state.mr;
  $("ws-me").value = state.me;
  $("tb-uses").value = state.uses;
  $("ws-rare").checked = state.rare;
  $("ws-magic").checked = state.magic;
  $("ws-delir").checked = state.delir;
  $("ws-uncorr").checked = state.uncorr;
  $("ws-corr").checked = state.corr;
  $("ws-r10").checked = state.r10;
  $("ws-opt").checked = state.opt;
  $("custom-must").value = state.must;
  $("custom-exclude").value = state.extraExclude;

  const presetSet = new Set(state.preset ? WAYSTONE_BUILD_PRESETS[state.preset] || [] : []);
  for (const id of state.excludedWsIds) presetSet.add(id);
  $("ws-mod-count").textContent = `${presetSet.size} selected`;
  $("tb-mod-count").textContent = `${state.excludedTbTexts.size} selected`;
}

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function compileAndRender() {
  const query = buildShareQuery();
  if (window.history && window.history.replaceState) {
    window.history.replaceState(null, "", `?${query}`);
  }

  const rarities = [];
  if (state.rare) rarities.push("rare");
  if (state.magic) rarities.push("magic");

  const input = {
    domain: state.domain,
    max_chars: state.max,
    round10: state.r10,
    optimize_tokens: state.opt,
    must_match: splitCsv(state.must),
  };

  if (state.domain === "waystone") {
    if (state.preset) input.build_preset = state.preset;
    input.exclude = [...state.excludedWsIds, ...splitCsv(state.extraExclude)];
    if (rarities.length) input.rarity = rarities;
    input.min_tier = parseIntOrUndef(state.minTier);
    input.max_tier = parseIntOrUndef(state.maxTier);
    input.min_revives = parseIntOrUndef(state.minRev);
    input.min_item_rarity = parseIntOrUndef(state.ir);
    input.min_pack_size = parseIntOrUndef(state.pack);
    input.min_waystone_drop = parseIntOrUndef(state.wd);
    input.min_monster_rarity = parseIntOrUndef(state.mr);
    input.min_monster_effectiveness = parseIntOrUndef(state.me);
    if (state.delir) input.delirious = true;
    if (state.corr && !state.uncorr) input.corrupted = true;
    if (state.uncorr && !state.corr) input.uncorrupted = true;
  } else if (state.domain === "tablet") {
    if (state.tabletTypes.size) input.tablet_types = [...state.tabletTypes];
    input.min_uses = parseIntOrUndef(state.uses);
    input.exclude = [...state.excludedTbTexts, ...splitCsv(state.extraExclude)];
  } else {
    input.exclude = splitCsv(state.extraExclude);
  }

  const result = compilePoe2Regex(input);

  const outEl = $("regex-output");
  if (result.regex) {
    outEl.textContent = result.regex;
    outEl.classList.remove("is-empty");
  } else {
    outEl.textContent = "Select a preset, modifier, or filter to compile…";
    outEl.classList.add("is-empty");
  }

  $("char-badge").textContent = `${result.char_length} / ${result.max_chars} chars`;
  const pct = Math.min(100, Math.round((result.char_length / Math.max(1, result.max_chars)) * 100));
  const meter = $("meter-fill");
  meter.style.width = `${pct}%`;
  meter.className = "meter-fill" + (result.char_length > result.max_chars ? " is-over" : pct >= 85 ? " is-warn" : "");

  const statusRow = $("status-row");
  statusRow.replaceChildren(
    el("span", `tag ${result.false_positives === 0 ? "tag-keeper" : "tag-danger"}`, `${result.false_positives} FP · ${result.false_negatives} FN`),
    el("span", `tag ${result.within_client_limit ? "tag-blue" : "tag-danger"}`, result.within_client_limit ? "Client Safe" : "Over Limit"),
    el("span", "tag tag-gold", result.domain.toUpperCase()),
  );

  $("clause-count").textContent = String(result.clauses.length);
  const clauseList = $("clause-list");
  clauseList.replaceChildren();
  for (const c of result.clauses) {
    const li = el("li", "clause-item");
    li.appendChild(el("span", "", c.label));
    li.appendChild(el("code", "", c.formatted));
    clauseList.appendChild(li);
  }
  if (!result.clauses.length) {
    const li = el("li", "clause-item");
    li.appendChild(el("span", "", "No active clauses yet."));
    clauseList.appendChild(li);
  }

  const warnContainer = $("warn-container");
  warnContainer.replaceChildren();
  if (result.warnings && result.warnings.length) {
    const box = el("div", "warn-box");
    for (const w of result.warnings) {
      box.appendChild(el("div", "", w));
    }
    warnContainer.appendChild(box);
  }

  syncControlsFromState();
  return result;
}

function copyText(text, btn, defaultLabel) {
  if (!text || !navigator.clipboard || !navigator.clipboard.writeText) return;
  navigator.clipboard.writeText(text).then(() => {
    btn.textContent = "Copied";
    setTimeout(() => {
      btn.textContent = defaultLabel;
    }, 1200);
  }).catch(() => {});
}

function buildStaticUi() {
  const presetRow = $("preset-row");
  for (const key of Object.keys(WAYSTONE_BUILD_PRESETS)) {
    const btn = el("button", "chip is-danger", PRESET_LABELS[key] || key);
    btn.type = "button";
    btn.setAttribute("data-preset", key);
    btn.addEventListener("click", () => {
      state.preset = state.preset === key ? "" : key;
      compileAndRender();
    });
    presetRow.appendChild(btn);
  }

  const wsList = $("ws-mod-list");
  for (const mod of WAYSTONE_MODS) {
    const btn = el("button", "mod-item");
    btn.type = "button";
    btn.setAttribute("data-mod-id", mod.id);
    const wrap = el("span", "");
    wrap.appendChild(document.createTextNode(mod.text));
    if (mod.token) wrap.appendChild(el("code", "", `token: ${mod.token} · ${mod.side}`));
    btn.appendChild(wrap);
    btn.addEventListener("click", () => {
      if (state.excludedWsIds.has(mod.id)) {
        state.excludedWsIds.delete(mod.id);
      } else {
        state.excludedWsIds.add(mod.id);
      }
      compileAndRender();
    });
    wsList.appendChild(btn);
  }

  const ttRow = $("tablet-types-row");
  for (const type of TABLET_TYPES) {
    const btn = el("button", "chip", type.charAt(0).toUpperCase() + type.slice(1));
    btn.type = "button";
    btn.setAttribute("data-type", type);
    btn.addEventListener("click", () => {
      if (state.tabletTypes.has(type)) state.tabletTypes.delete(type);
      else state.tabletTypes.add(type);
      compileAndRender();
    });
    ttRow.appendChild(btn);
  }

  const tbList = $("tb-mod-list");
  for (const mod of POE2_TABLET_MODS) {
    const btn = el("button", "mod-item");
    btn.type = "button";
    btn.setAttribute("data-tb-text", mod.text);
    const wrap = el("span", "");
    wrap.appendChild(document.createTextNode(mod.text));
    wrap.appendChild(el("code", "", `token: ${mod.token}`));
    btn.appendChild(wrap);
    btn.addEventListener("click", () => {
      if (state.excludedTbTexts.has(mod.text)) state.excludedTbTexts.delete(mod.text);
      else state.excludedTbTexts.add(mod.text);
      compileAndRender();
    });
    tbList.appendChild(btn);
  }

  for (const btn of document.querySelectorAll("#domain-row .chip")) {
    btn.addEventListener("click", () => {
      state.domain = btn.getAttribute("data-domain") || "waystone";
      compileAndRender();
    });
  }
  for (const btn of document.querySelectorAll("#max-row .chip")) {
    btn.addEventListener("click", () => {
      state.max = Number(btn.getAttribute("data-max")) || 50;
      compileAndRender();
    });
  }

  $("btn-clear-preset").addEventListener("click", () => {
    state.preset = "";
    state.excludedWsIds.clear();
    compileAndRender();
  });

  const numBindings = [
    ["ws-min-tier", "minTier"],
    ["ws-max-tier", "maxTier"],
    ["ws-min-rev", "minRev"],
    ["ws-ir", "ir"],
    ["ws-pack", "pack"],
    ["ws-wd", "wd"],
    ["ws-mr", "mr"],
    ["ws-me", "me"],
    ["tb-uses", "uses"],
    ["custom-must", "must"],
    ["custom-exclude", "extraExclude"],
  ];
  for (const [id, key] of numBindings) {
    $(id).addEventListener("input", (ev) => {
      state[key] = ev.target.value;
      compileAndRender();
    });
  }

  const boolBindings = [
    ["ws-rare", "rare"],
    ["ws-magic", "magic"],
    ["ws-delir", "delir"],
    ["ws-uncorr", "uncorr"],
    ["ws-corr", "corr"],
    ["ws-r10", "r10"],
    ["ws-opt", "opt"],
  ];
  for (const [id, key] of boolBindings) {
    $(id).addEventListener("change", (ev) => {
      state[key] = Boolean(ev.target.checked);
      compileAndRender();
    });
  }

  $("btn-copy-regex").addEventListener("click", () => {
    const txt = $("regex-output").textContent || "";
    if (!txt.startsWith("Select ")) copyText(txt, $("btn-copy-regex"), "Copy Regex");
  });
  $("btn-copy-link").addEventListener("click", () => {
    copyText(window.location.href, $("btn-copy-link"), "Copy Share Link");
  });
  $("btn-reset").addEventListener("click", () => {
    state.domain = "waystone";
    state.max = 50;
    state.preset = "es_ci";
    state.excludedWsIds.clear();
    state.excludedTbTexts.clear();
    state.tabletTypes.clear();
    state.minTier = state.maxTier = state.minRev = state.ir = state.pack = state.wd = state.mr = state.me = state.uses = "";
    state.rare = state.magic = state.delir = state.uncorr = state.corr = state.r10 = false;
    state.opt = true;
    state.must = state.extraExclude = "";
    compileAndRender();
  });
  $("btn-copy-install").addEventListener("click", () => {
    copyText("npx -y exile-mcp@latest init", $("btn-copy-install"), "Copy");
  });
}

loadStateFromUrl();
buildStaticUi();
compileAndRender();
