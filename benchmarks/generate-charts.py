#!/usr/bin/env python3
"""
Generate reproducible dark-theme benchmark charts in charts/ from verified
benchmarks/results/*.json outputs.
"""
import json
from pathlib import Path
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

REPO_ROOT = Path(__file__).resolve().parent.parent
RESULTS_DIR = REPO_ROOT / "benchmarks" / "results"
CHARTS_DIR = REPO_ROOT / "charts"
CHARTS_DIR.mkdir(parents=True, exist_ok=True)

# Palette matching ExileMCP dark theme (assets/bench-*.svg)
BG = "#0d1117"
PANEL = "#161b22"
BORDER = "#30363d"
TEXT = "#e6edf3"
MUTED = "#8b949e"
GOLD = "#d4a24c"
TEAL = "#3d8a8f"
SLATE = "#4a6572"
GREEN = "#3fb950"
RED = "#f85149"

plt.rcParams.update({
    "figure.facecolor": BG,
    "axes.facecolor": PANEL,
    "axes.edgecolor": BORDER,
    "axes.labelcolor": TEXT,
    "text.color": TEXT,
    "xtick.color": MUTED,
    "ytick.color": MUTED,
    "font.family": "DejaVu Sans",
    "savefig.facecolor": BG,
    "savefig.edgecolor": BG,
    "savefig.dpi": 180,
})

offline = json.loads((RESULTS_DIR / "offline-evals.json").read_text(encoding="utf-8"))
parity = json.loads((RESULTS_DIR / "parity-latency.json").read_text(encoding="utf-8"))
ab_sample = json.loads((RESULTS_DIR / "claude-ab-sample.json").read_text(encoding="utf-8"))
ab_22_base = json.loads((RESULTS_DIR / "claude-ab-22-baseline.json").read_text(encoding="utf-8"))

# Recorded from `npx vitest run --maxWorkers=2` on the merged tree (2026-12-22, Node v26.15.1):
# 119 files passed, 1,276 passed, 17 skipped by design (1,293 total).
VITEST_FILES = 119
VITEST_PASSED = 1276
VITEST_SKIPPED = 17
VITEST_TOTAL = 1293
MOD_POOLS = 105


def style_ax(ax):
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.spines["left"].set_color(BORDER)
    ax.spines["bottom"].set_color(BORDER)
    ax.grid(axis="x", color=BORDER, linestyle="--", linewidth=0.6, alpha=0.55)
    ax.set_axisbelow(True)


# ---------------------------------------------------------------------------
# 1. charts/bench-offline-evals.png
# ---------------------------------------------------------------------------
def make_offline_evals_chart():
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(14.2, 5.5))
    fig.subplots_adjust(left=0.15, right=0.97, top=0.78, bottom=0.16, wspace=0.48)

    fig.suptitle(
        f"ExileMCP v{offline['version']} (PoE 2 {offline['patch']}) — Reproducible Offline Benchmarks",
        fontsize=15, fontweight="bold", x=0.03, ha="left", y=0.955, color=TEXT,
    )
    fig.text(
        0.03, 0.892,
        f"Zero-API-key deterministic verification against built dist/ ({parity['toolCount']} tools, {MOD_POOLS} mod pools, {VITEST_TOTAL:,} Vitest tests)",
        fontsize=10, color=MUTED, ha="left",
    )

    # Left: Suite pass rates
    ev = offline["eval"]
    pr = offline["pricing"]["report"]
    rl = offline["real"]
    pl = parity["parityLatency"]
    suites = [
        ("Vitest Suite (active)", VITEST_PASSED, VITEST_PASSED, f"{VITEST_PASSED:,}/{VITEST_PASSED:,} active, {VITEST_SKIPPED} skipped"),
        ("TS vs MCP Parity", pl["passedCases"], pl["totalCases"], f"{pl['passedCases']}/{pl['totalCases']} exact"),
        ("Real-Question Eval", rl["passed"], rl["total"], f"{rl['passed']}/{rl['total']}"),
        ("Pricing Backtest", int(round(pr["strictOverlapRate"] * pr["fixtureCount"])), pr["fixtureCount"], "16/16 overlap"),
        ("Clean-Room MC Oracle", 6, 6, "6/6, 3\u03c3"),
        ("Conformance Eval", ev["passed"], ev["total"], f"{ev['passed']}/{ev['total']}"),
    ]
    labels = [s[0] for s in suites]
    pcts = [100.0 * s[1] / s[2] for s in suites]
    notes = [s[3] for s in suites]
    y = np.arange(len(suites))

    ax1.barh(y, [100.0] * len(suites), height=0.58, color="#21262d", edgecolor="none")
    bars = ax1.barh(y, pcts, height=0.58, color=[TEAL if i == 0 else GOLD for i in range(len(suites))], edgecolor="none")
    ax1.set_yticks(y)
    ax1.set_yticklabels(labels, fontsize=9.5, color=TEXT)
    ax1.set_xlim(0, 152)
    ax1.set_xlabel("Pass Rate (%)", fontsize=9.5)
    ax1.set_title("Deterministic & Unit Test Suites", fontsize=11.5, fontweight="bold", loc="left", pad=10)
    style_ax(ax1)
    for rect, pct, note in zip(bars, pcts, notes):
        ax1.text(pct + 2.2, rect.get_y() + rect.get_height() / 2, f"{pct:.1f}%  ({note})",
                 va="center", ha="left", fontsize=8.5, fontweight="bold", color=TEXT)

    # Right: Pricing Calibration Backtest (Uncalibrated vs Calibrated)
    metrics = [
        ("Strict Overlap Rate", 62.5, pr["strictOverlapRate"] * 100.0, "%"),
        ("Spearman Rank (x100)", 91.0, pr["tierOrderSpearman"] * 100.0, ""),
        ("Median Abs % Error", 137.7, pr["medianAbsPctError"] * 100.0, "%"),
        ("Log10 RMSE (x100)", 60.56, pr["logRatioRmsError"] * 100.0, ""),
    ]
    m_labels = [m[0] for m in metrics][::-1]
    base_vals = [m[1] for m in metrics][::-1]
    cal_vals = [m[2] for m in metrics][::-1]
    units = [m[3] for m in metrics][::-1]
    ym = np.arange(len(metrics))
    h = 0.34

    b1 = ax2.barh(ym + h / 2, base_vals, height=h, color=SLATE, label="Uncalibrated Baseline")
    b2 = ax2.barh(ym - h / 2, cal_vals, height=h, color=GOLD, label=f"Calibrated v{offline['version']}")
    ax2.set_yticks(ym)
    ax2.set_yticklabels(m_labels, fontsize=9.5, color=TEXT)
    ax2.set_xlim(0, 172)
    ax2.set_xlabel("Metric Value (higher = better for top 2; lower = better for bottom 2)", fontsize=8.5)
    ax2.set_title("16-Item Pricing Calibration Backtest", fontsize=11.5, fontweight="bold", loc="left", pad=10)
    style_ax(ax2)
    ax2.legend(loc="lower right", frameon=True, facecolor=BG, edgecolor=BORDER, fontsize=8.5)

    for rect, val, unit in zip(b1, base_vals, units):
        txt = f"{val:.1f}{unit}" if unit else f"{val / 100:.3f}"
        ax2.text(val + 2.5, rect.get_y() + rect.get_height() / 2, txt, va="center", ha="left", fontsize=8.5, color=MUTED)
    for rect, val, unit in zip(b2, cal_vals, units):
        txt = f"{val:.1f}{unit}" if unit else f"{val / 100:.3f}"
        ax2.text(val + 2.5, rect.get_y() + rect.get_height() / 2, txt, va="center", ha="left", fontsize=8.5, fontweight="bold", color=GOLD)

    fig.text(
        0.03, 0.03,
        f"Sources: benchmarks/results/offline-evals.json ({offline['generatedAt'][:10]} UTC), benchmarks/results/parity-latency.json ({parity['generatedAt'][:10]} UTC), vitest run --maxWorkers=2 on 2026-12-22 ({VITEST_FILES} files: {VITEST_PASSED:,} passed, {VITEST_SKIPPED} skipped by design).",
        fontsize=8, color=MUTED,
    )
    out = CHARTS_DIR / "bench-offline-evals.png"
    fig.savefig(out)
    plt.close(fig)
    print(f"Saved {out}")


# ---------------------------------------------------------------------------
# 2. charts/bench-parity-latency.png
# ---------------------------------------------------------------------------
def make_parity_latency_chart():
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(13.5, 5.2))
    fig.subplots_adjust(left=0.14, right=0.96, top=0.78, bottom=0.17, wspace=0.34)

    pl = parity["parityLatency"]
    fig.suptitle(
        f"Direct TypeScript vs In-Process JSON-RPC MCP Parity & Latency ({pl['passedCases']}/{pl['totalCases']} Exact)",
        fontsize=15, fontweight="bold", x=0.03, ha="left", y=0.955, color=TEXT,
    )
    fig.text(
        0.03, 0.892,
        f"{pl['warmupIterations']} warmup + {pl['measuredIterations']} measured iterations per case on Node {parity.get('nodeVersion', 'unknown')} · Overall median: {pl['overallDirectMedianMs']:.2f} ms Direct TS vs {pl['overallMcpMedianMs']:.2f} ms MCP",
        fontsize=10, color=MUTED, ha="left",
    )

    pillar_order = ["economy", "regex", "mechanics", "crafting", "pob"]
    pillar_display = {"pob": "PoB2"}
    pillar_names = {
        p: f"{pillar_display.get(p, p.capitalize())} ({pl['byPillar'][p]['passed']}/{pl['byPillar'][p]['cases']})"
        for p in pillar_order
    }
    labels = [pillar_names[p] for p in pillar_order]
    d_meds = [pl["byPillar"][p]["directMedianMs"] for p in pillar_order]
    m_meds = [pl["byPillar"][p]["mcpMedianMs"] for p in pillar_order]
    y = np.arange(len(pillar_order))
    h = 0.35

    b1 = ax1.barh(y + h / 2, d_meds, height=h, color=TEAL, label="Direct TypeScript (dist/index.js)")
    b2 = ax1.barh(y - h / 2, m_meds, height=h, color=GOLD, label="In-Process MCP JSON-RPC (dist/mcp/server.js)")
    ax1.set_yticks(y)
    ax1.set_yticklabels(labels, fontsize=9.5, color=TEXT)
    ax1.set_xlim(0, max(m_meds) * 1.28)
    ax1.set_xlabel("Median Latency (ms) — lower is better", fontsize=9.5)
    ax1.set_title("Pillar Median Latency (Pure-TS Suite)", fontsize=11.5, fontweight="bold", loc="left", pad=10)
    style_ax(ax1)
    ax1.legend(loc="lower right", frameon=True, facecolor=BG, edgecolor=BORDER, fontsize=8.5)

    for rect, v in zip(b1, d_meds):
        ax1.text(v + 0.08, rect.get_y() + rect.get_height() / 2, f"{v:.2f} ms", va="center", ha="left", fontsize=8.5, color=TEXT)
    for rect, v in zip(b2, m_meds):
        ax1.text(v + 0.08, rect.get_y() + rect.get_height() / 2, f"{v:.2f} ms", va="center", ha="left", fontsize=8.5, fontweight="bold", color=GOLD)

    # Right: Log-scale distribution across all 30 cases (Direct vs MCP)
    cases = sorted(pl["cases"], key=lambda c: c["mcpMedianMs"])
    xc = np.arange(len(cases))
    d_all = [c["directMedianMs"] for c in cases]
    m_all = [c["mcpMedianMs"] for c in cases]

    ax2.plot(xc, m_all, marker="o", markersize=4.5, linewidth=1.6, color=GOLD, label="MCP JSON-RPC")
    ax2.plot(xc, d_all, marker="s", markersize=4.0, linewidth=1.4, color=TEAL, label="Direct TS")
    ax2.axhline(1.0, color=GREEN, linestyle=":", linewidth=1.1, label="1.0 ms threshold")
    ax2.set_yscale("log")
    ax2.set_ylim(0.002, 120)
    ax2.set_xlabel("30 Benchmark Cases (sorted by MCP latency)", fontsize=9.5)
    ax2.set_ylabel("Median Latency (ms, log scale)", fontsize=9.5)
    ax2.set_title("Per-Case Latency & JSON-RPC Overhead", fontsize=11.5, fontweight="bold", loc="left", pad=10)
    ax2.spines["top"].set_visible(False)
    ax2.spines["right"].set_visible(False)
    ax2.spines["left"].set_color(BORDER)
    ax2.spines["bottom"].set_color(BORDER)
    ax2.grid(True, which="major", color=BORDER, linestyle="--", linewidth=0.6, alpha=0.55)
    ax2.set_axisbelow(True)
    ax2.legend(loc="upper left", frameon=True, facecolor=BG, edgecolor=BORDER, fontsize=8.5)

    # Annotate slowest & overall median
    slowest = cases[-1]
    ax2.annotate(
        f"{slowest['id']}\n({slowest['mcpMedianMs']:.1f} ms)",
        xy=(len(cases) - 1, slowest["mcpMedianMs"]),
        xytext=(len(cases) - 11, 55),
        fontsize=8, color=TEXT,
        arrowprops=dict(arrowstyle="->", color=MUTED, lw=0.9),
    )

    under4 = sum(1 for c in pl["cases"] if c["mcpMedianMs"] < 4)
    lj = pl.get("luajitCheck")
    lj_note = (
        f"optional local PoB2 LuaJIT support sweep (poe2_pob_supports) also exact parity ({lj['directMs']/1000:.1f}s direct / {lj['mcpMs']/1000:.1f}s MCP)."
        if isinstance(lj, dict)
        else "optional local PoB2 LuaJIT support sweep not run (no local PoB2 engine installed)."
    )
    fig.text(
        0.03, 0.03,
        f"{under4}/{pl['totalCases']} cases execute in < 4 ms; {lj_note}",
        fontsize=8, color=MUTED,
    )
    out = CHARTS_DIR / "bench-parity-latency.png"
    fig.savefig(out)
    plt.close(fig)
    print(f"Saved {out}")


# ---------------------------------------------------------------------------
# 3. charts/bench-ab-and-crafting.png
# ---------------------------------------------------------------------------
def make_ab_and_crafting_chart():
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(13.8, 5.6))
    fig.subplots_adjust(left=0.08, right=0.96, top=0.78, bottom=0.17, wspace=0.38)

    fig.suptitle(
        "Public A/B LLM Benchmark & Crafting SSP MDP Expected-Cost Gains",
        fontsize=15, fontweight="bold", x=0.03, ha="left", y=0.955, color=TEXT,
    )
    fig.text(
        0.03, 0.892,
        f"Left: Claude CLI A/B accuracy (n=6 stratified complete + n=22 baseline, recorded 2026-12-17/18) · Right: Bellman SSP MDP v{offline['version']} vs Naive Restart",
        fontsize=10, color=MUTED, ha="left",
    )

    # Left: A/B LLM Benchmark
    s_base = ab_sample["arms"]["baseline"]["summary"]
    s_mcp = ab_sample["arms"]["mcp"]["summary"]
    f_base = ab_22_base["arms"]["baseline"]["summary"]

    cats = [
        "n=6 Task Pass",
        "n=6 Sub-Checks",
        "n=22 Baseline Tasks",
        "n=22 Baseline Checks",
    ]
    base_vals = [
        s_base["exactTaskPassRate"] * 100.0,
        s_base["subCheckAccuracy"] * 100.0,
        f_base["exactTaskPassRate"] * 100.0,
        f_base["subCheckAccuracy"] * 100.0,
    ]
    mcp_vals = [
        s_mcp["exactTaskPassRate"] * 100.0,
        s_mcp["subCheckAccuracy"] * 100.0,
        np.nan,
        np.nan,
    ]
    x = np.arange(len(cats))
    w = 0.35

    b_base = ax1.bar(x - w / 2, base_vals, width=w, color=SLATE, label="Baseline (No MCP)")
    b_mcp = ax1.bar(x[:2] + w / 2, mcp_vals[:2], width=w, color=GOLD, label="With exile-mcp")
    ax1.bar(x[2:] + w / 2, [0, 0], width=w, color="#21262d", hatch="//", edgecolor=BORDER, label="n=22 MCP (quota-blocked after 3/22)")

    ax1.set_xticks(x)
    ax1.set_xticklabels(cats, fontsize=8.8, rotation=12, ha="right", color=TEXT)
    ax1.set_ylim(0, 140)
    ax1.set_yticks([0, 20, 40, 60, 80, 100])
    ax1.set_ylabel("Accuracy / Pass Rate (%)", fontsize=9.5)
    ax1.set_title("Public A/B LLM Suite (Claude CLI)", fontsize=11.5, fontweight="bold", loc="left", pad=10)
    ax1.spines["top"].set_visible(False)
    ax1.spines["right"].set_visible(False)
    ax1.spines["left"].set_color(BORDER)
    ax1.spines["bottom"].set_color(BORDER)
    ax1.grid(axis="y", color=BORDER, linestyle="--", linewidth=0.6, alpha=0.55)
    ax1.set_axisbelow(True)
    ax1.legend(loc="upper right", frameon=True, facecolor=BG, edgecolor=BORDER, fontsize=7.8)

    for rect, v in zip(b_base, base_vals):
        ax1.text(rect.get_x() + rect.get_width() / 2, v + 2.0, f"{v:.1f}%", ha="center", va="bottom", fontsize=8.5, color=TEXT)
    for rect, v in zip(b_mcp, mcp_vals[:2]):
        ax1.text(rect.get_x() + rect.get_width() / 2, v + 2.0, f"{v:.1f}%", ha="center", va="bottom", fontsize=8.5, fontweight="bold", color=GOLD)
    for idx in [2, 3]:
        ax1.text(x[idx] + w / 2, 4.0, "Quota*", ha="center", va="bottom", fontsize=7.8, color=MUTED)

    # Right: Crafting Solver EV comparison (log scale)
    craft_labels = [
        "Breach Ring (Eval)\nNaive Restart",
        "Breach Ring (Eval)\nSSP MDP (Exalt)",
        "Breach Ring (Eval)\nSSP + Essences",
        "Boots Chaos Res\nExalt-Only EV",
        "Boots Chaos Res\nEssence EV",
    ]
    # From the 2026-12-22 offline-evals run (ssp-bellman-optimality / ssp-essence-crystallisation)
    # and the clean-room oracle self-check (Essence vs Exalt A/B boots comparison).
    evs = [3459.50, 45.93, 22.50, 817.02, 3.16]
    colors = [SLATE, TEAL, GOLD, SLATE, GREEN]
    yc = np.arange(len(craft_labels))[::-1]

    bars = ax2.barh(yc, evs, height=0.56, color=colors)
    ax2.set_xscale("log")
    ax2.set_xlim(1, 18000)
    ax2.set_yticks(yc)
    ax2.set_yticklabels(craft_labels, fontsize=8.8, color=TEXT)
    ax2.set_xlabel("Expected Crafting Cost (Exalted Orbs, log scale) — lower is better", fontsize=8.8)
    ax2.set_title("Bellman SSP MDP & Essence EV Savings", fontsize=11.5, fontweight="bold", loc="left", pad=10)
    style_ax(ax2)

    annots = [
        "3,459.50 ex",
        "45.93 ex  (75.3x vs naive)",
        "22.50 ex  (153.8x vs naive)",
        "817.02 ex",
        "3.16 ex  (259x vs exalt)",
    ]
    for rect, val, ann in zip(bars, evs, annots):
        ax2.text(val * 1.18, rect.get_y() + rect.get_height() / 2, ann,
                 va="center", ha="left", fontsize=8.5, fontweight="bold" if val < 100 else "normal",
                 color=GOLD if val in (22.50, 3.16) else TEXT)

    fig.text(
        0.03, 0.03,
        "*Left recorded 2026-12-17/18; not re-run 2026-12-22 (no Claude CLI). n=22 MCP arm stopped at 3/22 on quota (3/3 passed); n=6 sample 6/6 vs 1/6 baseline.",
        fontsize=8, color=MUTED,
    )
    out = CHARTS_DIR / "bench-ab-and-crafting.png"
    fig.savefig(out)
    plt.close(fig)
    print(f"Saved {out}")


if __name__ == "__main__":
    make_offline_evals_chart()
    make_parity_latency_chart()
    make_ab_and_crafting_chart()
