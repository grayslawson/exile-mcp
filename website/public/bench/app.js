const CATEGORY_LABELS = {
  all: "All",
  price_check: "Price Check",
  craft_cost: "Craft Cost",
  craft_path: "Craft Path",
  mechanic: "Mechanic",
  meta_farming: "Meta & Farming",
  trap: "Trap",
};

const state = {
  data: null,
  category: "all",
  flag: "all",
  query: "",
};

const $ = (id) => document.getElementById(id);

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function formatAge(min) {
  if (min === null || min === undefined) return "n/a (static/offline)";
  if (min < 1) return `${min.toFixed(1)} min`;
  if (min < 120) return `${Math.round(min)} min`;
  const days = min / 1440;
  return days >= 1 ? `${days.toFixed(1)} days (${Math.round(min)} min)` : `${(min / 60).toFixed(1)}h`;
}

function renderKpis(data) {
  const totals = data.meta?.totals || {};
  const lat = data.summary?.latency || {};
  const cards = [
    { val: `${totals.passed ?? 0} / ${totals.questions ?? 0}`, lbl: `Passed (${totals.score_pct ?? 0}%)`, safe: totals.failed === 0 },
    { val: String(totals.caveated ?? 0), lbl: "Caveated honesty flags" },
    { val: String(totals.provisional ?? 0), lbl: "Provisional estimates flagged" },
    { val: String(totals.refused ?? 0), lbl: "Traps / removed items refused" },
    { val: `${lat.median_ms ?? "—"} ms`, lbl: `Median latency (p95: ${lat.p95_ms ?? "—"} ms)` },
  ];
  const grid = $("kpi-grid");
  grid.replaceChildren();
  for (const c of cards) {
    const bezel = el("div", "bezel");
    const core = el("div", "bezel-core kpi-core");
    core.appendChild(el("div", `kpi-val${c.safe ? " is-safe" : ""}`, c.val));
    core.appendChild(el("div", "kpi-lbl", c.lbl));
    bezel.appendChild(core);
    grid.appendChild(bezel);
  }
}

function renderFilters(data) {
  const byCat = data.summary?.by_category || {};
  const catRow = $("category-filters");
  catRow.replaceChildren();

  const keys = ["all", ...Object.keys(byCat)];
  for (const key of keys) {
    const count = key === "all" ? (data.answers || []).length : (byCat[key]?.total ?? 0);
    const btn = el("button", `chip${state.category === key ? " is-active" : ""}`, `${CATEGORY_LABELS[key] || key} (${count})`);
    btn.type = "button";
    btn.addEventListener("click", () => {
      state.category = key;
      renderFilters(data);
      renderList();
    });
    catRow.appendChild(btn);
  }
}

function renderList() {
  const data = state.data;
  if (!data) return;
  const q = state.query.trim().toLowerCase();

  const filtered = (data.answers || []).filter((a) => {
    if (state.category !== "all" && a.category !== state.category) return false;
    if (state.flag !== "all" && !a.flags?.[state.flag]) return false;
    if (q) {
      const hay = `${a.question} ${a.question_id} ${a.tool} ${a.category} ${a.notes || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const list = $("bench-list");
  list.replaceChildren();
  if (!filtered.length) {
    list.appendChild(el("div", "notice-bar", "No benchmark questions match the current filters."));
    return;
  }

  for (const a of filtered) {
    const card = el("article", "q-card");
    const btn = el("button", "q-summary");
    btn.type = "button";
    btn.setAttribute("aria-expanded", "false");

    const left = el("div", "");
    left.appendChild(el("div", "q-text", `“${a.question}”`));
    const meta = el("div", "q-meta");
    meta.appendChild(el("span", "", a.tool));
    meta.appendChild(el("span", "", `· ${CATEGORY_LABELS[a.category] || a.category}`));
    meta.appendChild(el("span", "", `· ${a.checks_passed}/${a.checks_total} checks`));
    meta.appendChild(el("span", "", `· ${a.wall_ms} ms`));
    left.appendChild(meta);

    const right = el("div", "q-right");
    right.appendChild(el("span", `tag ${a.correct ? "tag-keeper" : "tag-danger"}`, a.correct ? "PASS" : "FAIL"));
    if (a.flags?.caveated) right.appendChild(el("span", "tag tag-blue", "caveated"));
    if (a.flags?.provisional) right.appendChild(el("span", "tag tag-gold", "provisional"));
    if (a.flags?.refused) right.appendChild(el("span", "tag tag-danger", "refused"));

    btn.appendChild(left);
    btn.appendChild(right);

    const detail = el("div", "q-detail hidden");
    const dRow = el("div", "q-detail-row");
    const pushMeta = (label, val) => {
      const sp = el("span", "");
      sp.appendChild(el("strong", "", `${label}: `));
      sp.appendChild(document.createTextNode(val));
      dRow.appendChild(sp);
    };
    pushMeta("id", a.question_id);
    pushMeta("expectation", a.expectation);
    pushMeta("fixture", a.fixture || "none (pure deterministic)");
    pushMeta("snapshot", a.price_snapshot_source ? `${a.price_snapshot_source} · age ${formatAge(a.price_snapshot_age_min)}` : "none");
    if (a.est_tokens !== null) pushMeta("est tokens", String(a.est_tokens));
    detail.appendChild(dRow);
    if (a.notes) {
      detail.appendChild(el("p", "", a.notes));
    }

    btn.addEventListener("click", () => {
      const open = detail.classList.toggle("hidden") === false;
      btn.setAttribute("aria-expanded", open ? "true" : "false");
    });

    card.appendChild(btn);
    card.appendChild(detail);
    list.appendChild(card);
  }
}

function renderCharts(data) {
  const grid = $("charts-grid");
  grid.replaceChildren();
  for (const ch of data.charts || []) {
    const bezel = el("figure", "bezel");
    bezel.style.margin = "0";
    const core = el("div", "bezel-core chart-card");
    core.appendChild(el("div", "chart-title", ch.title));
    const link = el("a", "");
    link.href = `./${ch.file}`;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    const img = el("img", "");
    img.src = `./${ch.file}`;
    img.alt = ch.title;
    img.loading = "lazy";
    link.appendChild(img);
    core.appendChild(link);
    core.appendChild(el("figcaption", "chart-cap", ch.caption));
    bezel.appendChild(core);
    grid.appendChild(bezel);
  }
}

async function init() {
  for (const btn of document.querySelectorAll("#flag-filters .chip")) {
    btn.addEventListener("click", () => {
      state.flag = btn.getAttribute("data-flag") || "all";
      for (const other of document.querySelectorAll("#flag-filters .chip")) {
        other.classList.toggle("is-active", other === btn);
      }
      renderList();
    });
  }

  $("bench-search").addEventListener("input", (ev) => {
    state.query = ev.target.value;
    renderList();
  });

  $("btn-copy-install").addEventListener("click", () => {
    if (!navigator.clipboard || !navigator.clipboard.writeText) return;
    navigator.clipboard.writeText("npx -y exile-mcp@latest init").then(() => {
      $("btn-copy-install").textContent = "Copied";
      setTimeout(() => { $("btn-copy-install").textContent = "Copy"; }, 1200);
    }).catch(() => {});
  });

  try {
    const res = await fetch("./bench.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.data = data;

    const note = $("offline-note");
    note.replaceChildren();
    note.appendChild(el("strong", "", "Offline-fixture honesty note: "));
    note.appendChild(document.createTextNode(data.offline_fixture_note || ""));
    if (data.meta?.dataset?.vintage) {
      note.appendChild(document.createTextNode(` Dataset: ${data.meta.dataset.vintage}.`));
    }

    renderKpis(data);
    renderFilters(data);
    renderList();
    renderCharts(data);
  } catch (err) {
    $("offline-note").textContent = `Failed to load bench.json (${err.message})`;
  }
}

init();
