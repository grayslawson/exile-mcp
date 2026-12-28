const QUICK_CHECKS = [
  "Orb of Alteration",
  "Crafting Bench",
  "Omen of Corruption",
  "Orb of Scouring",
  "Chromatic Orb",
  "Omen of Whittling",
  "Fracturing Orb",
  "Sanguar Resin",
  "Bloodvial of Komaki",
  "Well of Souls",
];

const $ = (id) => document.getElementById(id);

const state = {
  items: [],
  counts: null,
  league: "",
  snapshotDate: "",
  query: "",
  status: "ALL",
  showAll: false,
};

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function safeHttps(url) {
  try {
    const u = new URL(String(url || ""));
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function statusBadge(status) {
  if (status === "LIVE") return el("span", "tag tag-keeper", "LIVE");
  if (status === "VERIFIED_NON_EXCHANGE_1_0") return el("span", "tag tag-gold", "VERIFIED NON-EXCHANGE 1.0");
  return el("span", "tag tag-danger", "REMOVED / LEGACY");
}

function statusAnswer(item) {
  if (item.status === "LIVE") {
    return `Yes — ${item.name} is live in PoE 2 (${state.league}, snapshot ${state.snapshotDate}).`;
  }
  if (item.status === "VERIFIED_NON_EXCHANGE_1_0") {
    return `Yes — ${item.name} is valid in PoE 2 ${item.patch} (not indexed on poe2scout exchange categories).`;
  }
  return `No — ${item.name} is NOT in active PoE 2 1.0 crafting or Currency Exchange pools.`;
}

function matchesQuery(item, q) {
  if (!q) return true;
  const hay = `${item.name} ${item.category || ""} ${(item.categories || []).join(" ")} ${item.reason || ""} ${item.replacement || ""}`.toLowerCase();
  return q.split(/\s+/).every((tok) => hay.includes(tok));
}

function copyWithFeedback(text, btn, defaultLabel) {
  if (!text || !navigator.clipboard || !navigator.clipboard.writeText) return;
  navigator.clipboard.writeText(text).then(() => {
    btn.textContent = "Copied!";
    setTimeout(() => { btn.textContent = defaultLabel; }, 1400);
  }).catch(() => {});
}

function renderVerdict(matches, q) {
  const slot = $("verdict-slot");
  slot.replaceChildren();
  if (!q) return;

  const shareUrl = `${window.location.origin}${window.location.pathname}${window.location.search}`;
  const exact = matches.find((i) => i.name.toLowerCase() === q) || matches[0];
  if (!exact) {
    const bezel = el("div", "bezel verdict-card");
    const core = el("div", "bezel-core verdict-core");
    const top = el("div", "verdict-top");
    top.appendChild(el("div", "verdict-title", `No match for "${state.query.trim()}"`));
    top.appendChild(el("span", "tag tag-blue", "NOT IN ALLOWLIST"));
    core.appendChild(top);
    core.appendChild(el("p", "verdict-answer", "Not found in the live poe2scout snapshot, VERIFIED_NON_EXCHANGE_1_0, or the explicit removed-item blocklist. Double-check spelling or ask exile-mcp to verify against the bundled game data."));
    const actions = el("div", "");
    actions.style.display = "flex";
    actions.style.flexWrap = "wrap";
    actions.style.gap = "0.5rem";
    const copyLinkBtn = el("button", "small-btn", "Copy Share Link");
    copyLinkBtn.type = "button";
    copyLinkBtn.addEventListener("click", () => copyWithFeedback(shareUrl, copyLinkBtn, "Copy Share Link"));
    const copyVerdictBtn = el("button", "small-btn", "Copy Verdict");
    copyVerdictBtn.type = "button";
    copyVerdictBtn.addEventListener("click", () => {
      const md = `**${state.query.trim()}** — \`NOT IN ALLOWLIST\` (PoE 2 1.0.1)\nNot found in live catalog or explicit removed blocklist.\nCheck live: ${shareUrl}`;
      copyWithFeedback(md, copyVerdictBtn, "Copy Verdict");
    });
    actions.appendChild(copyLinkBtn);
    actions.appendChild(copyVerdictBtn);
    core.appendChild(actions);
    bezel.appendChild(core);
    slot.appendChild(bezel);
    return;
  }

  const bezel = el("div", `bezel verdict-card${exact.status === "VERIFIED_NON_EXCHANGE_1_0" ? " bezel-featured" : ""}`);
  const core = el("div", "bezel-core verdict-core");
  const top = el("div", "verdict-top");
  top.appendChild(el("div", "verdict-title", exact.name));
  top.appendChild(statusBadge(exact.status));
  core.appendChild(top);
  core.appendChild(el("p", "verdict-answer", statusAnswer(exact)));
  if (exact.reason) {
    core.appendChild(el("p", "item-reason", exact.reason));
  }
  if (exact.replacement) {
    const alt = el("div", "verdict-alt");
    alt.appendChild(el("strong", "", "Use instead: "));
    alt.appendChild(document.createTextNode(exact.replacement));
    core.appendChild(alt);
  }
  const safeUrl = safeHttps(exact.sourceUrl);
  const actions = el("div", "");
  actions.style.display = "flex";
  actions.style.flexWrap = "wrap";
  actions.style.gap = "0.5rem";
  actions.style.alignItems = "center";
  if (safeUrl) {
    const a = el("a", "small-btn", "Official GGG Patch Source ↗");
    a.href = safeUrl;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    actions.appendChild(a);
  }
  const copyLinkBtn = el("button", "small-btn", "Copy Share Link");
  copyLinkBtn.type = "button";
  copyLinkBtn.addEventListener("click", () => copyWithFeedback(shareUrl, copyLinkBtn, "Copy Share Link"));
  const copyVerdictBtn = el("button", "small-btn", "Copy Verdict");
  copyVerdictBtn.type = "button";
  copyVerdictBtn.addEventListener("click", () => {
    const badgeLabel = exact.status === "LIVE"
      ? "LIVE"
      : exact.status === "VERIFIED_NON_EXCHANGE_1_0"
        ? "VERIFIED NON-EXCHANGE 1.0"
        : "REMOVED / LEGACY";
    const lines = [
      `**${exact.name}** — \`${badgeLabel}\``,
      statusAnswer(exact),
    ];
    if (exact.reason) lines.push(`> ${exact.reason}`);
    if (exact.replacement) lines.push(`Use instead: **${exact.replacement}**`);
    if (safeUrl) lines.push(`Source: ${safeUrl}`);
    lines.push(`Verify live: ${shareUrl}`);
    copyWithFeedback(lines.join("\n"), copyVerdictBtn, "Copy Verdict");
  });
  actions.appendChild(copyLinkBtn);
  actions.appendChild(copyVerdictBtn);
  core.appendChild(actions);
  bezel.appendChild(core);
  slot.appendChild(bezel);
}

function render() {
  const q = state.query.trim().toLowerCase();
  const url = new URL(window.location.href);
  if (state.query.trim()) url.searchParams.set("q", state.query.trim());
  else url.searchParams.delete("q");
  if (state.status !== "ALL") url.searchParams.set("status", state.status);
  else url.searchParams.delete("status");
  window.history.replaceState(null, "", url.pathname + (url.search || ""));

  const filtered = state.items.filter((item) => {
    if (state.status !== "ALL" && item.status !== state.status) return false;
    return matchesQuery(item, q);
  });

  // Sort removed & verified non-exchange above generic live rows when searching broadly
  const rank = (s) => (s === "REMOVED_OR_LEGACY" ? 0 : s === "VERIFIED_NON_EXCHANGE_1_0" ? 1 : 2);
  filtered.sort((a, b) => {
    if (q) {
      const aExact = a.name.toLowerCase() === q ? 0 : a.name.toLowerCase().startsWith(q) ? 1 : 2;
      const bExact = b.name.toLowerCase() === q ? 0 : b.name.toLowerCase().startsWith(q) ? 1 : 2;
      if (aExact !== bExact) return aExact - bExact;
    }
    return rank(a.status) - rank(b.status) || a.name.localeCompare(b.name);
  });

  renderVerdict(filtered, q);

  const limit = state.showAll || q ? 300 : 90;
  const visible = filtered.slice(0, limit);

  $("catalog-meta").textContent = `${filtered.length} shown · ${state.counts?.live ?? 0} LIVE · ${state.counts?.verifiedNonExchange ?? 0} verified non-exchange · ${state.counts?.removed ?? 0} removed (${state.snapshotDate})`;

  const grid = $("results-grid");
  grid.replaceChildren();
  for (const item of visible) {
    const cls = item.status === "LIVE" ? "is-live" : item.status === "VERIFIED_NON_EXCHANGE_1_0" ? "is-verified" : "is-removed";
    const card = el("article", `item-card ${cls}`);
    const head = el("div", "item-head");
    head.appendChild(el("div", "item-name", item.name));
    head.appendChild(statusBadge(item.status));
    card.appendChild(head);
    if (item.reason) card.appendChild(el("p", "item-reason", item.reason));
    if (item.replacement) {
      const alt = el("p", "item-alt");
      alt.appendChild(el("strong", "", "Instead: "));
      alt.appendChild(document.createTextNode(item.replacement));
      card.appendChild(alt);
    }
    const meta = el("div", "item-meta");
    if (item.categories && item.categories.length) {
      meta.appendChild(el("span", "", `cat: ${item.categories.join(", ")}`));
    } else if (item.patch) {
      meta.appendChild(el("span", "", `patch: ${item.patch}`));
    }
    const safeUrl = safeHttps(item.sourceUrl);
    if (safeUrl) {
      const a = el("a", "", "GGG source ↗");
      a.href = safeUrl;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      meta.appendChild(a);
    }
    card.appendChild(meta);
    grid.appendChild(card);
  }

  const moreWrap = $("more-wrap");
  moreWrap.replaceChildren();
  if (filtered.length > visible.length) {
    const btn = el("button", "small-btn", `Show all ${filtered.length} matching items`);
    btn.type = "button";
    btn.addEventListener("click", () => {
      state.showAll = true;
      render();
    });
    moreWrap.appendChild(btn);
  }
}

async function init() {
  const params = new URLSearchParams(window.location.search);
  state.query = params.get("q") || "";
  const st = params.get("status") || "ALL";
  if (["ALL", "LIVE", "VERIFIED_NON_EXCHANGE_1_0", "REMOVED_OR_LEGACY"].includes(st)) {
    state.status = st;
  }

  $("item-search").value = state.query;

  const quickRow = $("quick-row");
  for (const label of QUICK_CHECKS) {
    const btn = el("button", "chip", label);
    btn.type = "button";
    btn.addEventListener("click", () => {
      state.query = label;
      state.status = "ALL";
      $("item-search").value = label;
      for (const f of document.querySelectorAll("#status-filters .chip")) {
        f.classList.toggle("is-active", f.getAttribute("data-status") === "ALL");
      }
      render();
    });
    quickRow.appendChild(btn);
  }

  for (const btn of document.querySelectorAll("#status-filters .chip")) {
    btn.classList.toggle("is-active", btn.getAttribute("data-status") === state.status);
    btn.addEventListener("click", () => {
      state.status = btn.getAttribute("data-status") || "ALL";
      for (const other of document.querySelectorAll("#status-filters .chip")) {
        other.classList.toggle("is-active", other === btn);
      }
      render();
    });
  }

  $("item-search").addEventListener("input", (ev) => {
    state.query = ev.target.value;
    state.showAll = false;
    render();
  });

  $("btn-copy-install").addEventListener("click", () => {
    if (!navigator.clipboard || !navigator.clipboard.writeText) return;
    navigator.clipboard.writeText("npx -y exile-mcp@latest init").then(() => {
      $("btn-copy-install").textContent = "Copied";
      setTimeout(() => { $("btn-copy-install").textContent = "Copy"; }, 1200);
    }).catch(() => {});
  });

  try {
    const res = await fetch("./catalog.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.items = Array.isArray(data.items) ? data.items : [];
    state.counts = data.counts || null;
    state.league = data.league || "Conquerors of Wraeclast";
    state.snapshotDate = data.snapshotDate || "";
    render();
  } catch (err) {
    $("catalog-meta").textContent = `Failed to load catalog.json (${err.message})`;
  }
}

init();
