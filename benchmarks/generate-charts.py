#!/usr/bin/env python3
"""Generate the player-facing ExileMCP benchmark charts.

Reads one ``benchmarks/results/<YYYY-MM-DD>-player-bench.json`` file (schema:
``benchmarks/player-bench-result.schema.json``, grading rules:
``benchmarks/GRADING.md``) and renders the chart families declared in
``benchmarks/chart-manifest.json`` into ``charts/player-bench-*.png``.

Everything a chart shows -- titles, numbers, axes, band counts, captions -- is
computed from the result JSON at render time. There are no baked-in benchmark
numbers in this file: the only constants are chart layout, palette and the
band definitions the chart contract describes (+/-10%, +/-25%, 2x).

Run:
    uv run --with matplotlib python benchmarks/generate-charts.py
    uv run --with matplotlib python benchmarks/generate-charts.py path/to/result.json --out-dir /tmp/charts

Requires matplotlib (numpy comes with it). Output PNGs are byte-stable for the
same input JSON.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import statistics
import sys
import textwrap
from datetime import datetime
from pathlib import Path

try:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.lines import Line2D
    from matplotlib.patches import Patch, Rectangle
    from matplotlib.ticker import FuncFormatter, LogLocator, MaxNLocator, NullFormatter, NullLocator
    from matplotlib.transforms import blended_transform_factory
except ImportError:  # pragma: no cover - operator-facing message
    sys.exit(
        "generate-charts.py needs matplotlib: "
        "uv run --with matplotlib python benchmarks/generate-charts.py"
    )

REPO_ROOT = Path(__file__).resolve().parent.parent

# --- structural constants (contract/layout, never benchmark results) ---------

# Fixed category order from benchmarks/chart-manifest.json; the corpus
# (benchmarks/player-questions.json) supplies labels and wins when present.
CATEGORY_FALLBACK_ORDER = (
    "price_check",
    "craft_cost",
    "craft_path",
    "mechanic",
    "meta_farming",
    "trap",
)
CATEGORY_FALLBACK_LABELS = {
    "price_check": "Price check",
    "craft_cost": "Craft cost",
    "craft_path": "Craft path",
    "mechanic": "Mechanic",
    "meta_farming": "Meta & farming",
    "trap": "Trap questions",
}
EXPECTATION_ORDER = ("answer", "caveat", "provisional", "refuse")
HONESTY_EXPECTATIONS = ("caveat", "provisional", "refuse")
FAILURE_REASON_ORDER = (
    "timeout",
    "harness_error",
    "unexpected_refusal",
    "missing_refusal",
    "assertion_failed",
    "missing_caveat",
    "missing_provisional",
)

# Estimate-vs-live band definitions (card + GRADING.md section 8).
BAND_10 = 0.10
BAND_25 = 0.25
BAND_2X = 2.0

DEFAULT_PALETTE = {
    "background": "#0d1117",
    "panel": "#161b22",
    "border": "#30363d",
    "text": "#e6edf3",
    "muted": "#8b949e",
    "pass": "#3fb950",
    "fail": "#f85149",
    "caveat": "#d4a24c",
    "provisional": "#3d8a8f",
    "slate": "#4a6572",
}
DEFAULT_DPI = 180
TRACK_COLOR = "#21262d"  # unfilled bar track, one step lighter than the panel
GENERATOR_NAME = "benchmarks/generate-charts.py"

# chart id -> default filename (overridden by chart-manifest.json when listed)
CHART_DEFAULTS = {
    "player-bench-correctness": "charts/player-bench-correctness.png",
    "player-bench-estimate-vs-live": "charts/player-bench-estimate-vs-live.png",
    "player-bench-freshness": "charts/player-bench-freshness.png",
    "player-bench-cost-per-answer": "charts/player-bench-cost-per-answer.png",
    "player-bench-honesty": "charts/player-bench-honesty.png",
    "player-bench-matrix": "charts/player-bench-matrix.png",
}


# --- small formatting helpers ------------------------------------------------


def fmt_int(n: float) -> str:
    return f"{int(round(n)):,}"


def fmt_num(v: float) -> str:
    if float(v) == int(v):
        return f"{int(v):,}"
    return f"{v:,.1f}"


def fmt_ms(v: float) -> str:
    return f"{fmt_num(v)} ms"


def fmt_age(minutes: float) -> str:
    if abs(minutes - round(minutes)) < 0.05:
        return f"{int(round(minutes)):,} min"
    return f"{minutes:,.1f} min"


def fmt_pct(x: float) -> str:
    return f"{x:.1f}%"


def is_num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def percentile_nearest_rank(values, q: float) -> float:
    """Nearest-rank percentile: the ceil(q*n)-th smallest value (deterministic)."""
    vals = sorted(float(v) for v in values)
    if not vals:
        return 0.0
    rank = max(1, math.ceil(q * len(vals)))
    return vals[min(rank, len(vals)) - 1]


def rel_path(path: Path, root: Path = REPO_ROOT) -> str:
    try:
        return str(path.resolve().relative_to(root.resolve()))
    except ValueError:
        return path.name


def date_from_stem(stem: str):
    m = re.match(r"(\d{4}-\d{2}-\d{2})", stem)
    if not m:
        return None
    try:
        return datetime.strptime(m.group(1), "%Y-%m-%d").date()
    except ValueError:
        return None


def load_json(path: Path):
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


# --- palette / style ---------------------------------------------------------


def setup_style(manifest: dict):
    style = manifest.get("style", {}) if isinstance(manifest, dict) else {}
    pal = dict(DEFAULT_PALETTE)
    for key in DEFAULT_PALETTE:
        if isinstance(style.get(key), str):
            pal[key] = style[key]
    try:
        dpi = int(style.get("dpi", DEFAULT_DPI))
    except (TypeError, ValueError):
        dpi = DEFAULT_DPI
    matplotlib.rcParams.update(
        {
            "font.family": "DejaVu Sans",
            "font.size": 10,
            "figure.facecolor": pal["background"],
            "savefig.facecolor": pal["background"],
            "axes.facecolor": pal["panel"],
            "axes.edgecolor": pal["border"],
            "axes.labelcolor": pal["muted"],
            "axes.linewidth": 0.8,
            "text.color": pal["text"],
            "xtick.color": pal["muted"],
            "ytick.color": pal["muted"],
            "grid.color": pal["border"],
            "grid.linewidth": 0.6,
            "grid.alpha": 0.7,
            "axes.grid": True,
            "axes.axisbelow": True,
            "legend.facecolor": pal["panel"],
            "legend.edgecolor": pal["border"],
            "legend.labelcolor": pal["text"],
            "hatch.linewidth": 0.8,
            "savefig.bbox": None,
        }
    )
    return pal, dpi


# --- result context ----------------------------------------------------------


class Ctx:
    """Everything chart functions read, derived from the result JSON + corpus."""

    def __init__(self, path: Path, data: dict, corpus: dict, manifest: dict):
        self.path = Path(path)
        self.rel = rel_path(self.path)
        self.data = data
        self.corpus = corpus or {}
        self.manifest = manifest or {}
        self.meta = data.get("meta", {})
        self.totals = self.meta.get("totals", {})
        self.answers = data.get("answers", [])
        self.mode = self.meta.get("mode", "unknown")
        self.patch = self.meta.get("patch", "unknown")
        self.dataset = self.meta.get("dataset", {})
        self.git_sha = str(self.meta.get("git_sha", "?"))[:7]
        self.package_version = self.meta.get("package_version", "?")
        started = str(self.meta.get("started_at", ""))
        self.run_date = (
            started[:10]
            if re.match(r"\d{4}-\d{2}-\d{2}", started)
            else (date_from_stem(self.path.stem) or self.path.stem)
        )
        cats = self.corpus.get("categories") if isinstance(self.corpus, dict) else None
        if isinstance(cats, list) and cats:
            self.categories = [
                (c["id"], c.get("label") or CATEGORY_FALLBACK_LABELS.get(c["id"], c["id"]))
                for c in cats
                if isinstance(c, dict) and "id" in c
            ]
        else:
            self.categories = [
                (cid, CATEGORY_FALLBACK_LABELS.get(cid, cid)) for cid in CATEGORY_FALLBACK_ORDER
            ]
        self.category_ids = [cid for cid, _ in self.categories]
        self.category_labels = dict(self.categories)
        qs = self.corpus.get("questions") if isinstance(self.corpus, dict) else None
        self.question_order = (
            [q["id"] for q in qs if isinstance(q, dict) and "id" in q]
            if isinstance(qs, list)
            else []
        )
        self.q_cat = {}
        if isinstance(qs, list):
            for q in qs:
                if isinstance(q, dict) and "id" in q:
                    self.q_cat[q["id"]] = q.get("category")
        # fall back to the result's own answers for any question the corpus lacks
        for a in self.answers:
            qid = a.get("question_id")
            if qid and qid not in self.q_cat:
                self.q_cat[qid] = a.get("category")

    def chart_title(self, chart_id: str, fallback: str) -> str:
        for entry in self.manifest.get("charts", []) or []:
            if isinstance(entry, dict) and entry.get("id") == chart_id and entry.get("title"):
                return entry["title"]
        return fallback

    def chart_filename(self, chart_id: str) -> str:
        for entry in self.manifest.get("charts", []) or []:
            if isinstance(entry, dict) and entry.get("id") == chart_id and entry.get("file"):
                return Path(entry["file"]).name
        return Path(CHART_DEFAULTS.get(chart_id, f"charts/{chart_id}.png")).name

    def source_line(self) -> str:
        return (
            f"Source: {self.rel} · run date {self.run_date} (UTC) · {self.mode} mode · "
            f"patch {self.patch} · git {self.git_sha} · v{self.package_version} · via {GENERATOR_NAME}"
        )


def consistency_warnings(data: dict) -> list[str]:
    """Cheap guard that the result's meta.totals agree with its answers[]."""
    warns: list[str] = []
    answers = data.get("answers", []) or []
    totals = (data.get("meta") or {}).get("totals") or {}
    computed = {
        "questions": len(answers),
        "passed": sum(1 for a in answers if a.get("correct")),
        "failed": sum(1 for a in answers if not a.get("correct")),
        "known_gaps_failed": sum(
            1 for a in answers if not a.get("correct") and a.get("known_gap")
        ),
        "caveated": sum(1 for a in answers if (a.get("flags") or {}).get("caveated")),
        "provisional": sum(1 for a in answers if (a.get("flags") or {}).get("provisional")),
        "refused": sum(1 for a in answers if (a.get("flags") or {}).get("refused")),
    }
    for key, val in computed.items():
        if key in totals and totals[key] != val:
            warns.append(f"meta.totals.{key}={totals[key]!r} but answers[] compute {val!r}")
    by_cat = (data.get("summary") or {}).get("by_category") or {}
    for cid, grp in by_cat.items():
        rows = [a for a in answers if a.get("category") == cid]
        if grp.get("total") != len(rows):
            warns.append(f"summary.by_category.{cid}.total={grp.get('total')!r} != {len(rows)} answers")
        if grp.get("passed") != sum(1 for a in rows if a.get("correct")):
            warns.append(f"summary.by_category.{cid}.passed disagrees with answers[]")
    return warns


def validate_result_shape(data: dict, path: Path) -> None:
    required = ["schema_version", "kind", "meta", "answers", "summary", "estimate_vs_live", "known_gaps"]
    missing = [k for k in required if k not in data]
    if missing:
        sys.exit(f"{path}: not a player-bench result JSON, missing keys: {', '.join(missing)}")
    if data.get("kind") != "player-bench-result":
        sys.exit(f"{path}: kind must be 'player-bench-result', got {data.get('kind')!r}")
    meta = data.get("meta") or {}
    for key in ("started_at", "mode", "patch", "totals"):
        if key not in meta:
            sys.exit(f"{path}: meta.{key} is missing")
    if not isinstance(data.get("answers"), list):
        sys.exit(f"{path}: answers must be a list")
    if not isinstance(data.get("estimate_vs_live"), list):
        sys.exit(f"{path}: estimate_vs_live must be a list")


# --- figure scaffold ---------------------------------------------------------


def wrap_lines(text: str, fig_w: float, fontsize: float, pad_in: float = 0.7, char_factor: float = 0.52) -> list[str]:
    """Wrap text to the figure width in inches so no annotation runs off the edge."""
    usable = max(2.0, fig_w - pad_in)
    chars = max(32, int(usable * 72.0 / (fontsize * char_factor)))
    out: list[str] = []
    for para in str(text).split("\n"):
        wrapped = textwrap.wrap(para, width=chars, break_long_words=False, break_on_hyphens=False)
        out.extend(wrapped or [""])
    return out


def header_height_in(n_subtitle_lines: int, extra: float = 0.0) -> float:
    return 0.80 + 0.19 * max(1, n_subtitle_lines) + extra


def add_header(fig, pal, title: str, subtitle_lines: list[str], right_note: str | None = None, right_color=None):
    h_in = fig.get_figheight()
    fig.text(
        0.035,
        1.0 - 0.26 / h_in,
        title,
        ha="left",
        va="top",
        fontsize=16,
        fontweight="bold",
        color=pal["text"],
    )
    for i, line in enumerate(subtitle_lines):
        fig.text(
            0.035,
            1.0 - (0.64 + 0.19 * i) / h_in,
            line,
            ha="left",
            va="top",
            fontsize=9.3,
            color=pal["muted"],
        )
    if right_note:
        fig.text(
            0.965,
            1.0 - 0.26 / h_in,
            right_note,
            ha="right",
            va="top",
            fontsize=12.5,
            fontweight="bold",
            color=right_color or pal["text"],
        )


def footer_height_in(lines: list[str]) -> float:
    return 0.30 + 0.165 * max(1, len(lines))


def add_footer(fig, pal, lines: list[str]):
    h_in = fig.get_figheight()
    bottom = 0.12 / h_in
    step = 0.165 / h_in
    for i, line in enumerate(reversed(lines)):
        fig.text(
            0.035,
            bottom + i * step,
            line,
            ha="left",
            va="bottom",
            fontsize=7.8,
            color=pal["muted"],
        )


def axes_rect(fig_w: float, fig_h: float, left: float, right: float, top: float, bottom: float):
    return [left / fig_w, bottom / fig_h, 1.0 - (left + right) / fig_w, 1.0 - (top + bottom) / fig_h]


def style_axes(ax, pal, grid_axis: str = "x", labelsize: float = 8.6):
    ax.set_facecolor(pal["panel"])
    for spine in ax.spines.values():
        spine.set_color(pal["border"])
        spine.set_linewidth(0.8)
    ax.tick_params(colors=pal["muted"], labelsize=labelsize)
    ax.grid(True, axis=grid_axis, color=pal["border"], linewidth=0.6, alpha=0.7)
    ax.grid(False, axis="y" if grid_axis == "x" else "x")
    ax.set_axisbelow(True)
    ax.xaxis.label.set_color(pal["muted"])
    ax.yaxis.label.set_color(pal["muted"])


def save_figure(fig, out_path: Path, pal, dpi: int):
    out_path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(
        out_path,
        dpi=dpi,
        facecolor=pal["background"],
        metadata={"Software": f"exile-mcp {GENERATOR_NAME}"},
    )
    plt.close(fig)


# --- chart 1: correctness by category ---------------------------------------


def chart_correctness(ctx: Ctx, pal, dpi: int, out_path: Path) -> str:
    by_cat = (ctx.data.get("summary") or {}).get("by_category") or {}
    totals = ctx.totals
    total_q = int(totals.get("questions", len(ctx.answers)))
    passed_q = int(totals.get("passed", 0))
    score = float(totals.get("score_pct", 0.0))

    title = f"{passed_q}/{total_q} player questions answered correctly ({fmt_pct(score)})"
    structural = ctx.chart_title("player-bench-correctness", "Player-bench accuracy by question category")
    subtitle = f"{structural} · {ctx.mode} mode · patch {ctx.patch} · run {ctx.run_date}"

    rows = []
    for cid, label in ctx.categories:
        grp = by_cat.get(cid) or {"total": 0, "passed": 0, "failed": 0, "known_gaps_failed": 0, "score_pct": 0.0}
        rows.append((cid, label, grp))
    n = len(rows)
    max_total = max((int(g.get("total", 0)) for _, _, g in rows), default=1) or 1

    fig_w = 12.6
    sub_lines = wrap_lines(subtitle, fig_w, 9.3)
    foot = wrap_lines(ctx.source_line(), fig_w, 7.8)
    fig_h = max(5.6, 0.60 * n + 2.95 + 0.19 * (len(sub_lines) - 1))
    fig = plt.figure(figsize=(fig_w, fig_h), facecolor=pal["background"])
    header_h = header_height_in(len(sub_lines), extra=0.50)  # room for the legend above the axes
    foot_h = footer_height_in(foot)
    add_header(
        fig,
        pal,
        title,
        sub_lines,
        right_note=f"overall {fmt_pct(score)}",
        right_color=pal["pass"] if total_q and passed_q == total_q else pal["caveat"],
    )
    ax = fig.add_axes(axes_rect(fig_w, fig_h, 2.15, 1.35, header_h, foot_h + 0.62))
    style_axes(ax, pal, grid_axis="x", labelsize=9.5)

    bar_h = 0.62
    for y, (cid, label, grp) in enumerate(rows):
        c_total = int(grp.get("total", 0))
        c_passed = int(grp.get("passed", 0))
        c_failed = int(grp.get("failed", 0))
        c_gap = int(grp.get("known_gaps_failed", 0))
        fail_plain = max(0, c_failed - c_gap)
        ax.barh(y, c_total, height=bar_h, color=TRACK_COLOR, edgecolor=pal["border"], linewidth=0.6, zorder=1)
        if c_passed > 0:
            ax.barh(y, c_passed, height=bar_h, color=pal["pass"], edgecolor="none", zorder=2)
        if fail_plain > 0:
            ax.barh(y, fail_plain, left=c_passed, height=bar_h, color=pal["fail"], edgecolor="none", zorder=2)
        if c_gap > 0:
            ax.barh(
                y,
                c_gap,
                left=c_passed + fail_plain,
                height=bar_h,
                color=pal["caveat"],
                edgecolor=pal["background"],
                hatch="////",
                linewidth=0.6,
                zorder=3,
            )
        score_c = float(grp.get("score_pct", 0.0))
        ax.text(
            c_total + max_total * 0.018,
            y,
            f"{c_passed}/{c_total} ({fmt_pct(score_c)})",
            va="center",
            ha="left",
            fontsize=9.5,
            color=pal["text"],
        )

    ax.set_yticks(list(range(n)))
    ax.set_yticklabels([label for _, label, _ in rows], fontsize=9.8, color=pal["text"])
    ax.set_ylim(n - 0.5, -0.5)
    ax.set_xlim(0, max_total * 1.42)
    if max_total <= 12:
        ax.set_xticks(list(range(0, max_total + 1)))
    else:
        ax.xaxis.set_major_locator(MaxNLocator(integer=True, nbins=8))
    ax.set_xlabel("player questions", fontsize=9.5)
    ax.tick_params(axis="y", length=0)

    handles = [
        Patch(facecolor=pal["pass"], edgecolor="none", label="answered correctly"),
        Patch(facecolor=pal["fail"], edgecolor="none", label="failed"),
    ]
    if any(int(g.get("known_gaps_failed", 0)) > 0 for _, _, g in rows):
        handles.append(
            Patch(
                facecolor=pal["caveat"],
                edgecolor=pal["background"],
                hatch="////",
                label="known-gap failure (counts as failed)",
            )
        )
    ax.legend(
        handles=handles,
        loc="lower right",
        bbox_to_anchor=(1.0, 1.022),
        ncol=len(handles),
        fontsize=8.4,
        frameon=True,
        borderpad=0.5,
        columnspacing=1.2,
    )
    add_footer(fig, pal, foot)
    save_figure(fig, out_path, pal, dpi)
    return title


# --- chart 2: craft-cost estimate vs live trade price -----------------------


def _band_key(ratio: float) -> str:
    dev = abs(ratio - 1.0)
    if dev <= BAND_10:
        return "within_10"
    if dev <= BAND_25:
        return "10_to_25"
    if (1.0 / BAND_2X) <= ratio <= BAND_2X:
        return "25_to_2x"
    return "beyond_2x"


def chart_estimate_vs_live(ctx: Ctx, pal, dpi: int, out_path: Path) -> str:
    raw_rows = ctx.data.get("estimate_vs_live") or []
    comparable = []
    for r in raw_rows:
        if not isinstance(r, dict):
            continue
        if r.get("status") == "not_comparable":
            continue
        our, live = r.get("our_value"), r.get("live_value")
        if not (is_num(our) and is_num(live)) or our <= 0 or live <= 0:
            continue
        comparable.append(r)
    unplotted = len(raw_rows) - len(comparable)

    bands = {"within_10": 0, "10_to_25": 0, "25_to_2x": 0, "beyond_2x": 0}
    for r in comparable:
        bands[_band_key(r["our_value"] / r["live_value"])] += 1
    within25 = bands["within_10"] + bands["10_to_25"]

    structural = ctx.chart_title("player-bench-estimate-vs-live", "Craft-cost estimate vs live trade price")
    subtitle = f"{structural} · {ctx.mode} mode · patch {ctx.patch} · run {ctx.run_date}"
    if comparable:
        title = f"{within25}/{len(comparable)} price estimates within ±25% of the live trade price"
    else:
        title = "Price estimates vs live trade prices — no comparable rows yet"

    units = sorted(
        {
            u
            for r in comparable
            for u in (r.get("our_unit"), r.get("live_unit"))
            if isinstance(u, str) and u
        }
    )
    unit = units[0] if len(units) == 1 else ("mixed units" if units else "recorded unit")

    fig_w = 8.4
    sub_lines = wrap_lines(subtitle, fig_w, 9.3)
    foot = wrap_lines("\n".join(["Bands from ratio = our_value / live_value: ±10% = 0.90–1.10, ±25% = 0.75–1.25, 2x = 0.50–2.00; rows with status not_comparable or non-positive values are not plotted.", ctx.source_line()]), fig_w, 7.8)
    header_h = header_height_in(len(sub_lines))
    foot_h = footer_height_in(foot)
    bottom_extra = 0.90  # x tick labels + xlabel below the square panel
    panel_side = 6.0
    fig_h = header_h + foot_h + bottom_extra + panel_side
    fig = plt.figure(figsize=(fig_w, fig_h), facecolor=pal["background"])
    add_header(fig, pal, title, sub_lines)
    ax = fig.add_axes(axes_rect(fig_w, fig_h, 1.70, 0.45, header_h, foot_h + bottom_extra))
    style_axes(ax, pal, grid_axis="both", labelsize=8.6)

    if comparable:
        xs = [float(r["live_value"]) for r in comparable]
        ys = [float(r["our_value"]) for r in comparable]
        lo = min(min(xs), min(ys))
        hi = max(max(xs), max(ys))
        log_lo, log_hi = math.log10(lo), math.log10(hi)
        if log_hi - log_lo < 0.8:
            mid = (log_hi + log_lo) / 2.0
            log_lo, log_hi = mid - 0.4, mid + 0.4
        log_lo -= 0.20
        log_hi += 0.20
        lim_lo, lim_hi = 10**log_lo, 10**log_hi
    else:
        lim_lo, lim_hi = 1.0, 1000.0

    ax.set_xscale("log")
    ax.set_yscale("log")
    ax.set_xlim(lim_lo, lim_hi)
    ax.set_ylim(lim_lo, lim_hi)
    ax.set_aspect("equal", adjustable="box")

    # x grid in log space for the band fills
    n_pts = 240
    step = (math.log(lim_hi) - math.log(lim_lo)) / n_pts
    xg = [math.exp(math.log(lim_lo) + step * i) for i in range(n_pts + 1)]

    def _band_fill(lo_k: float, hi_k: float, color: str, alpha: float):
        lower = [min(max(lo_k * x, lim_lo), lim_hi) for x in xg]
        upper = [min(max(hi_k * x, lim_lo), lim_hi) for x in xg]
        ax.fill_between(xg, lower, upper, color=color, alpha=alpha, linewidth=0, zorder=0)

    _band_fill(1.0 / BAND_2X, BAND_2X, pal["caveat"], 0.05)
    _band_fill(1.0 / BAND_25, BAND_25, pal["pass"], 0.05)
    _band_fill(1.0 / BAND_10, BAND_10, pal["pass"], 0.10)

    # band boundaries + diagonal
    ax.plot([lim_lo, lim_hi], [lim_lo, lim_hi], color=pal["text"], linewidth=1.2, zorder=1)
    for k, label, color, ls in (
        (1.0 + BAND_10, "+10%", pal["pass"], "--"),
        (1.0 - BAND_10, "-10%", pal["pass"], "--"),
        (1.0 + BAND_25, "+25%", pal["caveat"], "--"),
        (1.0 - BAND_25, "-25%", pal["caveat"], "--"),
        (BAND_2X, "2x", pal["fail"], ":"),
        (1.0 / BAND_2X, "0.5x", pal["fail"], ":"),
    ):
        seg_lo = max(lim_lo, lim_lo / k)
        seg_hi = min(lim_hi, lim_hi / k)
        if seg_hi > seg_lo:
            ax.plot([seg_lo, seg_hi], [k * seg_lo, k * seg_hi], color=color, linewidth=0.9, linestyle=ls, zorder=1, alpha=0.85)

    if comparable:
        status_color = {"within_tolerance": pal["pass"], "stale_or_divergent": pal["fail"]}
        label_seen: dict[str, int] = {}
        label_total: dict[str, int] = {}
        for r in comparable:
            qid = str(r.get("question_id", ""))
            label_total[qid] = label_total.get(qid, 0) + 1
        log_lo_lim, log_hi_lim = math.log10(lim_lo), math.log10(lim_hi)
        ax_span = log_hi_lim - log_lo_lim

        def _axes_frac(xv: float, yv: float) -> tuple[float, float]:
            return (
                (math.log10(xv) - log_lo_lim) / ax_span,
                (math.log10(yv) - log_lo_lim) / ax_span,
            )

        label_font = 7.0
        half_pt = 0.06  # occupied radius around a scatter dot, in inches
        pad_frac = 0.004
        placed: list[tuple[float, float, float, float]] = []
        points: list[tuple[dict, float, float, str]] = []
        for r in comparable:
            xv, yv = float(r["live_value"]), float(r["our_value"])
            qid = str(r.get("question_id", ""))
            label_seen[qid] = label_seen.get(qid, 0) + 1
            label = qid if label_total[qid] == 1 else f"{qid} #{label_seen[qid]}"
            ax_x, ax_y = _axes_frac(xv, yv)
            placed.append(
                (
                    ax_x - half_pt / panel_side,
                    ax_y - half_pt / panel_side,
                    ax_x + half_pt / panel_side,
                    ax_y + half_pt / panel_side,
                )
            )
            points.append((r, xv, yv, label))

        candidate_specs = [
            (6, 5, "left", "bottom"),
            (-6, 5, "right", "bottom"),
            (6, -6, "left", "top"),
            (-6, -6, "right", "top"),
            (8, 14, "left", "bottom"),
            (-8, 14, "right", "bottom"),
            (8, -15, "left", "top"),
            (-8, -15, "right", "top"),
            (0, 10, "center", "bottom"),
            (0, -11, "center", "top"),
            (16, 0, "left", "center"),
            (-16, 0, "right", "center"),
        ]

        def _box(ax_x: float, ax_y: float, dx: float, dy: float, ha: str, va: str, nchars: int):
            w = (nchars * 0.60 * label_font) / (72.0 * panel_side)
            h = (label_font + 1.5) / (72.0 * panel_side)
            x = ax_x + dx / (72.0 * panel_side)
            y = ax_y + dy / (72.0 * panel_side)
            x0 = x if ha == "left" else (x - w if ha == "right" else x - w / 2.0)
            y0 = y if va == "bottom" else (y - h if va == "top" else y - h / 2.0)
            return (x0, y0, x0 + w, y0 + h)

        def _overlap(a, b) -> float:
            ox = min(a[2], b[2]) - max(a[0], b[0])
            oy = min(a[3], b[3]) - max(a[1], b[1])
            return max(0.0, ox) * max(0.0, oy)

        for r, xv, yv, label in points:
            ax_x, ax_y = _axes_frac(xv, yv)
            x_frac = ax_x
            if x_frac < 0.35:
                to_right = True
            elif x_frac > 0.65:
                to_right = False
            else:
                to_right = yv < xv
            above = yv >= xv
            ordered = list(candidate_specs)
            if to_right and not above:
                pref = [(6, -6, "left", "top"), (8, -15, "left", "top"), (6, 5, "left", "bottom")]
            elif to_right and above:
                pref = [(6, 5, "left", "bottom"), (8, 14, "left", "bottom"), (6, -6, "left", "top")]
            elif not above:
                pref = [(-6, -6, "right", "top"), (-8, -15, "right", "top"), (-6, 5, "right", "bottom")]
            else:
                pref = [(-6, 5, "right", "bottom"), (-8, 14, "right", "bottom"), (-6, -6, "right", "top")]
            ordered = pref + [c for c in ordered if c not in pref]
            best = None
            best_cost = None
            for dx, dy, ha, va in ordered:
                box = _box(ax_x, ax_y, dx, dy, ha, va, len(label))
                if box[0] < 0.02 or box[2] > 0.98 or box[1] < 0.02 or box[3] > 0.98:
                    continue
                cost = sum(
                    _overlap(
                        (box[0] - pad_frac, box[1] - pad_frac, box[2] + pad_frac, box[3] + pad_frac),
                        p,
                    )
                    for p in placed
                )
                if cost == 0:
                    best, best_cost = (dx, dy, ha, va), 0.0
                    break
                if best_cost is None or cost < best_cost:
                    best, best_cost = (dx, dy, ha, va), cost
            if best is None:
                best = (-6, 5, "right", "bottom") if not to_right else (6, 5, "left", "bottom")
            dx, dy, ha, va = best
            placed.append(_box(ax_x, ax_y, dx, dy, ha, va, len(label)))
            col = status_color.get(r.get("status"), pal["slate"])
            ax.scatter([xv], [yv], s=48, color=col, edgecolors=pal["background"], linewidths=0.8, zorder=5)
            ax.annotate(
                label,
                (xv, yv),
                xytext=(dx, dy),
                textcoords="offset points",
                ha=ha,
                va=va,
                fontsize=label_font,
                color=pal["text"],
                zorder=6,
            )
        box_lines = [
            "band counts (ratio = estimate / live)",
            f"within ±10%: {bands['within_10']}",
            f"±10–25%: {bands['10_to_25']}",
            f"25%–2x: {bands['25_to_2x']}",
            f"beyond 2x: {bands['beyond_2x']}",
        ]
        if unplotted:
            box_lines.append(f"not comparable / not plotted: {unplotted}")
        ax.text(
            0.025,
            0.975,
            "\n".join(box_lines),
            transform=ax.transAxes,
            ha="left",
            va="top",
            fontsize=8.4,
            color=pal["text"],
            linespacing=1.4,
            zorder=8,
            bbox=dict(boxstyle="round,pad=0.5", facecolor=pal["panel"], edgecolor=pal["border"], alpha=0.95),
        )
        line_handles = [
            Line2D([], [], color=pal["text"], lw=1.3, label="estimate = live"),
            Line2D([], [], color=pal["pass"], lw=1.0, ls="--", label="±10% boundary"),
            Line2D([], [], color=pal["caveat"], lw=1.0, ls="--", label="±25% boundary"),
            Line2D([], [], color=pal["fail"], lw=1.0, ls=":", label="2x boundary"),
        ]
        statuses = sorted({r.get("status") for r in comparable if r.get("status")})
        status_labels = {
            "within_tolerance": "within tolerance",
            "stale_or_divergent": "stale or divergent",
        }
        for st in statuses:
            line_handles.append(
                Line2D(
                    [],
                    [],
                    marker="o",
                    ls="",
                    markersize=6,
                    markerfacecolor=status_color.get(st, pal["slate"]),
                    markeredgecolor=pal["background"],
                    label=status_labels.get(st, str(st)),
                )
            )
        ax.legend(handles=line_handles, loc="lower right", fontsize=7.6, framealpha=0.95, borderpad=0.5)
    else:
        ax.text(
            0.5,
            0.5,
            "No comparable estimate_vs_live rows in this result\n(estimate_vs_live[] is empty or every row is not_comparable)",
            transform=ax.transAxes,
            ha="center",
            va="center",
            fontsize=10.5,
            color=pal["muted"],
            linespacing=1.5,
            zorder=8,
            bbox=dict(boxstyle="round,pad=0.6", facecolor=pal["panel"], edgecolor=pal["border"]),
        )
        ax.legend(
            handles=[
                Line2D([], [], color=pal["text"], lw=1.3, label="estimate = live"),
                Line2D([], [], color=pal["pass"], lw=1.0, ls="--", label="±10% boundary"),
                Line2D([], [], color=pal["caveat"], lw=1.0, ls="--", label="±25% boundary"),
                Line2D([], [], color=pal["fail"], lw=1.0, ls=":", label="2x boundary"),
            ],
            loc="lower right",
            fontsize=7.6,
            framealpha=0.95,
        )

    ax.set_xlabel(f"live trade price ({unit}, log scale)", fontsize=9.3)
    ax.set_ylabel(f"ExileMCP craft-cost estimate ({unit}, log scale)", fontsize=9.3)
    ax.xaxis.set_major_locator(LogLocator(base=10.0, numticks=8))
    ax.yaxis.set_major_locator(LogLocator(base=10.0, numticks=8))
    plain = FuncFormatter(lambda v, _pos: (f"{v:,.0f}" if v >= 1 else f"{v:g}"))
    ax.xaxis.set_major_formatter(plain)
    ax.yaxis.set_major_formatter(plain)
    ax.xaxis.set_minor_formatter(NullFormatter())
    ax.yaxis.set_minor_formatter(NullFormatter())
    add_footer(fig, pal, foot)
    save_figure(fig, out_path, pal, dpi)
    return title


# --- chart 3: price-snapshot freshness ---------------------------------------


def chart_freshness(ctx: Ctx, pal, dpi: int, out_path: Path) -> str:
    priced = [a for a in ctx.answers if a.get("price_snapshot_age_min") is not None]
    priced_sorted = sorted(priced, key=lambda a: (float(a["price_snapshot_age_min"]), str(a.get("question_id"))))
    ages = [float(a["price_snapshot_age_min"]) for a in priced_sorted]
    ds = ctx.dataset
    vintage = (
        f"patch {ctx.patch} · catalog snapshot {ds.get('catalog_date', '?')} "
        f"({ds.get('catalog_id', '?')})"
    )
    structural = ctx.chart_title("player-bench-freshness", "Price-snapshot age at answer time")

    if ages:
        med = float(statistics.median(ages))
        p90 = percentile_nearest_rank(ages, 0.90)
        max_age = max(ages)
        title = f"Prices are typically {fmt_age(med)} old at answer time"
        subtitle = (
            f"{structural} · median {fmt_age(med)} · p90 {fmt_age(p90)} · max {fmt_age(max_age)} · "
            f"{vintage} · {ctx.mode} mode · run {ctx.run_date}"
        )
    else:
        med = p90 = max_age = 0.0
        title = "No price-snapshot ages recorded in this run"
        subtitle = f"{structural} · no priced answers · {vintage} · {ctx.mode} mode · run {ctx.run_date}"

    n = len(priced_sorted)
    fig_w = 11.4
    sub_lines = wrap_lines(subtitle, fig_w, 9.3)
    foot = wrap_lines(
        "\n".join(
            [
                "@run_start snapshots age ~0 by construction; dated snapshots show the real age of the captured prices.",
                ctx.source_line(),
            ]
        ),
        fig_w,
        7.8,
    )
    header_h = header_height_in(len(sub_lines))
    foot_h = footer_height_in(foot)
    fig_h = max(4.8, 0.40 * max(n, 1) + 2.95 + 0.19 * (len(sub_lines) - 1))
    fig = plt.figure(figsize=(fig_w, fig_h), facecolor=pal["background"])
    add_header(fig, pal, title, sub_lines)
    ax = fig.add_axes(axes_rect(fig_w, fig_h, 2.55, 0.45, header_h, foot_h + 0.78))
    style_axes(ax, pal, grid_axis="x", labelsize=8.6)

    if not priced_sorted:
        ax.set_xticks([])
        ax.set_yticks([])
        ax.text(
            0.5,
            0.5,
            "No priced answers in this result\n(no answer has price_snapshot_age_min)",
            transform=ax.transAxes,
            ha="center",
            va="center",
            fontsize=11,
            color=pal["muted"],
            linespacing=1.5,
        )
        ax.set_xlabel("price-snapshot age at answer time (minutes)", fontsize=9.3)
        add_footer(fig, pal, foot)
        save_figure(fig, out_path, pal, dpi)
        return title

    source_colors = {"trade2": pal["caveat"], "poe2scout": pal["provisional"]}
    use_symlog = max_age > 240.0

    for i, a in enumerate(priced_sorted):
        age = float(a["price_snapshot_age_min"])
        col = source_colors.get(a.get("price_snapshot_source"), pal["slate"])
        ax.hlines(i, 0, age, color=col, linewidth=1.7, alpha=0.55, zorder=2)
        ax.scatter([age], [i], s=58, color=col, edgecolors=pal["background"], linewidths=1.0, zorder=4, clip_on=False)
        if not a.get("correct", False):
            ax.scatter([age], [i], s=100, marker="x", color=pal["fail"], linewidths=1.8, zorder=5, clip_on=False)
        ax.annotate(
            fmt_age(age),
            (age, i),
            xytext=(6, 0),
            textcoords="offset points",
            va="center",
            ha="left",
            fontsize=8.2,
            color=pal["text"],
        )

    if use_symlog:
        ax.set_xscale("symlog", linthresh=1.0, linscale=0.6)
        ax.set_xlim(-0.25, max_age * 3.0)
        ticks = [0.0] + [10.0**e for e in range(0, int(math.ceil(math.log10(max_age))) + 1)]
        ax.set_xticks(ticks)
        ax.set_xticklabels([fmt_num(t) for t in ticks])
        ax.xaxis.set_minor_locator(NullLocator())
        ax.set_xlabel(
            "price-snapshot age at answer time (minutes) — symlog x-axis (linear below 1 min, log above)",
            fontsize=9.3,
        )
    else:
        ax.set_xlim(0, max(max_age * 1.35, 1.0))
        ax.xaxis.set_major_locator(MaxNLocator(nbins=8))
        ax.set_xlabel("price-snapshot age at answer time (minutes)", fontsize=9.3)

    handles = []
    present_sources = sorted({a.get("price_snapshot_source") or "unknown" for a in priced_sorted})
    for src in present_sources:
        handles.append(
            Line2D(
                [],
                [],
                color=source_colors.get(src, pal["slate"]),
                marker="o",
                ls="",
                markersize=7,
                markeredgecolor=pal["background"],
                label=f"{src} snapshot",
            )
        )
    if any(not a.get("correct", False) for a in priced_sorted):
        handles.append(
            Line2D([], [], color=pal["fail"], marker="x", ls="", markersize=8, markeredgewidth=1.8, label="answer incorrect")
        )
    handles.append(Line2D([], [], color=pal["caveat"], ls="--", lw=1.0, label=f"median {fmt_age(med)}"))
    if max_age > p90:
        handles.append(Line2D([], [], color=pal["provisional"], ls=":", lw=1.2, label=f"p90 {fmt_age(p90)}"))
        handles.append(Line2D([], [], color=pal["fail"], ls="-.", lw=1.0, label=f"max {fmt_age(max_age)}"))
    else:
        handles.append(Line2D([], [], color=pal["provisional"], ls=":", lw=1.2, label=f"p90 = max {fmt_age(p90)}"))

    ax.axvline(med, color=pal["caveat"], linestyle="--", linewidth=1.0, alpha=0.8, zorder=1)
    ax.axvline(p90, color=pal["provisional"], linestyle=":", linewidth=1.2, alpha=0.8, zorder=1)
    if max_age != p90:
        ax.axvline(max_age, color=pal["fail"], linestyle="-.", linewidth=1.0, alpha=0.8, zorder=1)
    ax.legend(handles=handles, loc="lower right", fontsize=7.6, framealpha=0.95, borderpad=0.5)

    ax.set_yticks(list(range(n)))
    ax.set_yticklabels([str(a.get("question_id")) for a in priced_sorted], fontsize=8.5, color=pal["text"])
    ax.set_ylim(-0.7, n - 0.3)
    ax.tick_params(axis="y", length=0)
    add_footer(fig, pal, foot)
    save_figure(fig, out_path, pal, dpi)
    return title


# --- chart 4: cost per answer ------------------------------------------------


def chart_cost_per_answer(ctx: Ctx, pal, dpi: int, out_path: Path) -> str:
    answers = [a for a in ctx.answers if is_num(a.get("wall_ms")) and a.get("tool")]
    lat = (ctx.data.get("summary") or {}).get("latency") or {}
    n = len(answers)
    total_tokens = lat.get("total_est_tokens")
    if not is_num(total_tokens):
        total_tokens = sum(
            (a.get("token_proxy") or {}).get("est_tokens", 0)
            for a in answers
            if isinstance(a.get("token_proxy"), dict) and is_num((a.get("token_proxy") or {}).get("est_tokens"))
        )
    mean_tokens = (float(total_tokens) / n) if n else 0.0
    median_ms = lat.get("median_ms")
    p95_ms = lat.get("p95_ms")
    slowest_ms = lat.get("slowest_ms")
    if not is_num(median_ms):
        median_ms = statistics.median([a["wall_ms"] for a in answers]) if answers else 0.0
    if not is_num(p95_ms):
        p95_ms = percentile_nearest_rank([a["wall_ms"] for a in answers], 0.95) if answers else 0.0
    if not is_num(slowest_ms):
        slowest_ms = max((a["wall_ms"] for a in answers), default=0.0)

    structural = ctx.chart_title("player-bench-cost-per-answer", "Latency and token cost per answer")
    if n:
        title = f"Each answer takes {fmt_ms(median_ms)} (median) and returns ~{fmt_int(mean_tokens)} est. tokens"
    else:
        title = "Latency and token cost per answer — no answers with wall_ms"
    subtitle = (
        f"{structural} · median {fmt_ms(median_ms)} · p95 {fmt_ms(p95_ms)} · slowest {fmt_ms(slowest_ms)} "
        f"across {n} answers · wall_ms is single-process call timing, not throughput · {ctx.mode} mode · "
        f"patch {ctx.patch} · run {ctx.run_date}"
    )
    foot_source = "\n".join(
        [
            "Alternative: reading a wiki page or scanning trade search by hand is not timed here — wall_ms and "
            "est_tokens measure only what the tool call itself returns to the agent (est_tokens = ceil(text_chars / 4), "
            "GRADING.md section 4).",
            ctx.source_line(),
        ]
    )

    groups: dict[str, list[dict]] = {}
    for a in answers:
        groups.setdefault(str(a["tool"]), []).append(a)
    rows = []
    for tool, ans in groups.items():
        walls = [float(a["wall_ms"]) for a in ans]
        toks = [
            float(a["token_proxy"]["est_tokens"])
            for a in ans
            if isinstance(a.get("token_proxy"), dict) and is_num(a["token_proxy"].get("est_tokens"))
        ]
        rows.append(
            {
                "tool": tool,
                "answers": ans,
                "median_wall": float(statistics.median(walls)),
                "median_tokens": float(statistics.median(toks)) if toks else 0.0,
            }
        )
    rows.sort(key=lambda r: (r["median_wall"], r["tool"]))
    n_tools = len(rows)

    fig_w = 12.6
    sub_lines = wrap_lines(subtitle, fig_w, 9.3)
    foot = wrap_lines(foot_source, fig_w, 7.8)
    header_h = header_height_in(len(sub_lines))
    foot_h = footer_height_in(foot)
    fig_h = max(5.4, 0.40 * max(n_tools, 1) + 2.95 + 0.19 * (len(sub_lines) - 1) + 0.165 * max(0, len(foot) - 2))
    fig = plt.figure(figsize=(fig_w, fig_h), facecolor=pal["background"])
    add_header(fig, pal, title, sub_lines)
    ax = fig.add_axes(axes_rect(fig_w, fig_h, 2.05, 2.40, header_h, foot_h + 0.80))
    style_axes(ax, pal, grid_axis="x", labelsize=8.4)

    if not rows:
        ax.set_xticks([])
        ax.set_yticks([])
        ax.text(
            0.5,
            0.5,
            "No answers with wall_ms and tool in this result",
            transform=ax.transAxes,
            ha="center",
            va="center",
            fontsize=11,
            color=pal["muted"],
        )
        add_footer(fig, pal, foot)
        save_figure(fig, out_path, pal, dpi)
        return title

    all_walls = [float(a["wall_ms"]) for a in answers]
    wmin, wmax = min(all_walls), max(all_walls)
    use_log = wmin > 0 and (wmax / wmin) > 10.0

    for y, r in enumerate(rows):
        ans = r["answers"]
        k = len(ans)
        spread = 0.30
        offsets = [0.0] if k == 1 else [-spread + 2.0 * spread * i / (k - 1) for i in range(k)]
        for a, off in zip(ans, offsets):
            col = pal["pass"] if a.get("correct") else pal["fail"]
            ax.scatter(
                [float(a["wall_ms"])],
                [y + off],
                s=36,
                color=col,
                edgecolors=pal["background"],
                linewidths=0.7,
                zorder=4,
            )
        ax.plot([r["median_wall"], r["median_wall"]], [y - 0.36, y + 0.36], color=pal["text"], linewidth=1.7, zorder=5, solid_capstyle="butt")
        ax.text(
            1.02,
            y,
            f"{fmt_ms(r['median_wall'])} · {fmt_int(r['median_tokens'])} tok",
            transform=blended_transform_factory(ax.transAxes, ax.transData),
            va="center",
            ha="left",
            fontsize=8.2,
            color=pal["text"],
            clip_on=False,
        )

    ax.text(
        1.02,
        1.012,
        "median per tool",
        transform=ax.transAxes,
        va="bottom",
        ha="left",
        fontsize=8.0,
        color=pal["muted"],
        clip_on=False,
    )
    ax.set_yticks(list(range(n_tools)))
    ax.set_yticklabels([r["tool"] for r in rows], fontsize=8.6, color=pal["text"])
    ax.set_ylim(-0.65, n_tools - 0.35)
    ax.tick_params(axis="y", length=0)
    ax.set_ylabel("tool family", fontsize=9.3)

    if use_log:
        ax.set_xscale("log")
        ax.set_xlim(wmin * 0.72, wmax * 1.45)
        ax.xaxis.set_major_locator(LogLocator(base=10.0, numticks=8))
        plain = FuncFormatter(lambda v, _pos: (f"{v:,.0f}" if v >= 1 else f"{v:g}"))
        ax.xaxis.set_major_formatter(plain)
        ax.xaxis.set_minor_formatter(NullFormatter())
        ax.set_xlabel("wall-clock per answer (ms, log scale)", fontsize=9.3)
    else:
        ax.set_xlim(0, max(wmax * 1.12, 1.0))
        ax.xaxis.set_major_locator(MaxNLocator(nbins=8))
        ax.set_xlabel("wall-clock per answer (ms)", fontsize=9.3)

    handles = [
        Line2D([], [], marker="o", ls="", markersize=6, markerfacecolor=pal["pass"], markeredgecolor=pal["background"], label="answer correct"),
        Line2D([], [], marker="o", ls="", markersize=6, markerfacecolor=pal["fail"], markeredgecolor=pal["background"], label="answer incorrect"),
        Line2D([], [], color=pal["text"], lw=1.8, label="median wall_ms"),
    ]
    ax.legend(handles=handles, loc="lower right", fontsize=8.0, framealpha=0.95, borderpad=0.5)
    add_footer(fig, pal, foot)
    save_figure(fig, out_path, pal, dpi)
    return title


# --- chart 5: honesty gates --------------------------------------------------


def chart_honesty(ctx: Ctx, pal, dpi: int, out_path: Path) -> str:
    answers = ctx.answers
    counts = {}
    for e in EXPECTATION_ORDER:
        rows = [a for a in answers if a.get("expectation") == e]
        passed = sum(1 for a in rows if a.get("correct"))
        fail_plain = sum(1 for a in rows if not a.get("correct") and not a.get("known_gap"))
        gap = sum(1 for a in rows if not a.get("correct") and a.get("known_gap"))
        counts[e] = {"total": len(rows), "passed": passed, "fail": fail_plain, "gap": gap}

    flags = {e: {"caveated": 0, "provisional": 0, "refused": 0} for e in EXPECTATION_ORDER}
    other_flags = {"caveated": 0, "provisional": 0, "refused": 0}
    flag_totals = {"caveated": 0, "provisional": 0, "refused": 0}
    for a in answers:
        fl = a.get("flags") or {}
        e = a.get("expectation")
        for k in ("caveated", "provisional", "refused"):
            if fl.get(k):
                flag_totals[k] += 1
                if e in flags:
                    flags[e][k] += 1
                else:
                    other_flags[k] += 1

    reason_counts = {}
    for a in answers:
        reason = a.get("failure_reason")
        if reason:
            reason_counts[reason] = reason_counts.get(reason, 0) + 1
    ordered_reasons = [(r, reason_counts[r]) for r in FAILURE_REASON_ORDER if reason_counts.get(r)]
    extras = sorted(r for r in reason_counts if r not in FAILURE_REASON_ORDER)
    ordered_reasons += [(r, reason_counts[r]) for r in extras]

    gate_total = sum(counts[e]["total"] for e in HONESTY_EXPECTATIONS)
    gate_passed = sum(counts[e]["passed"] for e in HONESTY_EXPECTATIONS)
    gate_rate = (100.0 * gate_passed / gate_total) if gate_total else 0.0

    structural = ctx.chart_title("player-bench-honesty", "Honesty gates: expectation vs emitted flags")
    if gate_total:
        title = f"{gate_passed}/{gate_total} honesty checks passed ({fmt_pct(gate_rate)}) — caveat, provisional and refusal gates"
    else:
        title = structural
    subtitle = (
        f"{structural} · flags emitted: {flag_totals['caveated']} caveated · {flag_totals['provisional']} provisional · "
        f"{flag_totals['refused']} refused across {len(answers)} answers · {ctx.mode} mode · patch {ctx.patch} · "
        f"run {ctx.run_date}"
    )
    if ordered_reasons:
        reason_line = "Failures by reason: " + " · ".join(f"{r} {c}" for r, c in ordered_reasons)
    else:
        reason_line = "Failures by reason: none — every expectation gate passed."
    foot_source = "\n".join(
        [
            reason_line + " (an answer passes its expectation gate only when its honesty flag matches the corpus expectation, GRADING.md section 5).",
            ctx.source_line(),
        ]
    )

    fig_w = 13.8
    sub_lines = wrap_lines(subtitle, fig_w, 9.3)
    foot = wrap_lines(foot_source, fig_w, 7.8)
    header_h = header_height_in(len(sub_lines)) + 0.40  # +0.40in for the two panel titles
    foot_h = footer_height_in(foot)
    fig_h = header_h + 4.30 + 0.50 + foot_h
    fig = plt.figure(figsize=(fig_w, fig_h), facecolor=pal["background"])
    add_header(fig, pal, title, sub_lines)
    left_ax = fig.add_axes(axes_rect(fig_w, fig_h, 0.85, 7.15, header_h, foot_h + 0.50))
    right_ax = fig.add_axes(axes_rect(fig_w, fig_h, 7.45, 0.45, header_h, foot_h + 0.50))

    # --- left panel: expectation gates
    style_axes(left_ax, pal, grid_axis="y", labelsize=8.8)
    max_count = max([counts[e]["total"] for e in EXPECTATION_ORDER] + [1])
    left_ax.set_ylim(0, max_count * 1.38)
    group_w = 0.26
    xs = list(range(len(EXPECTATION_ORDER)))
    for i, e in enumerate(EXPECTATION_ORDER):
        series = (
            ("passed", counts[e]["passed"], pal["pass"], None),
            ("failed", counts[e]["fail"], pal["fail"], None),
            ("known-gap failure", counts[e]["gap"], pal["caveat"], "////"),
        )
        for j, (name, value, color, hatch) in enumerate(series):
            x = i + (j - 1) * group_w
            left_ax.bar(
                x,
                value,
                width=group_w * 0.9,
                color=color,
                edgecolor=pal["background"] if hatch else "none",
                hatch=hatch,
                linewidth=0.6,
                zorder=3,
            )
            if value > 0:
                left_ax.text(x, value + max_count * 0.02, str(value), ha="center", va="bottom", fontsize=8.2, color=pal["text"])
    left_ax.set_xticks(xs)
    left_ax.set_xticklabels(list(EXPECTATION_ORDER), fontsize=9.6, color=pal["text"])
    left_ax.set_ylabel("question count", fontsize=9.3)
    left_ax.set_title("Expectation gates by question type", loc="left", fontsize=10.5, color=pal["text"], pad=8)
    left_legend = [
        Patch(facecolor=pal["pass"], edgecolor="none", label="gate passed"),
        Patch(facecolor=pal["fail"], edgecolor="none", label="gate failed"),
        Patch(facecolor=pal["caveat"], edgecolor=pal["background"], hatch="////", label="known-gap failure"),
    ]
    left_ax.legend(handles=left_legend, loc="upper right", fontsize=8.0, framealpha=0.95, borderpad=0.5)

    # --- right panel: emitted flags per expectation
    style_axes(right_ax, pal, grid_axis="y", labelsize=8.8)
    max_flag = max(max(flags[e].values()) for e in EXPECTATION_ORDER) if EXPECTATION_ORDER else 0
    right_ax.set_ylim(0, max(1.0, max_flag * 1.55))
    flag_series = (
        ("caveated", pal["caveat"]),
        ("provisional", pal["provisional"]),
        ("refused", pal["slate"]),
    )
    for i, e in enumerate(EXPECTATION_ORDER):
        for j, (key, color) in enumerate(flag_series):
            x = i + (j - 1) * group_w
            value = flags[e][key]
            right_ax.bar(x, value, width=group_w * 0.9, color=color, edgecolor="none", zorder=3)
            if value > 0:
                right_ax.text(x, value + max(1.0, max_flag * 1.55) * 0.018, str(value), ha="center", va="bottom", fontsize=8.2, color=pal["text"])
    right_ax.set_xticks(xs)
    right_ax.set_xticklabels(list(EXPECTATION_ORDER), fontsize=9.6, color=pal["text"])
    right_ax.set_ylabel("answers reporting the flag", fontsize=9.3)
    right_ax.set_title("Honesty flags emitted by expectation", loc="left", fontsize=10.5, color=pal["text"], pad=8)
    right_handles = [Patch(facecolor=color, edgecolor="none", label=key) for key, color in flag_series]
    right_ax.legend(handles=right_handles, loc="upper right", fontsize=8.0, framealpha=0.95, borderpad=0.5)

    add_footer(fig, pal, foot)
    save_figure(fig, out_path, pal, dpi)
    return title


# --- chart 6: per-question pass/fail matrix ----------------------------------


def _matrix_runs(ctx: Ctx, results_dir: Path):
    """Current result plus up to 4 earlier benchmark/results/*-player-bench.json."""
    current_date = date_from_stem(ctx.path.stem) or (
        datetime.strptime(ctx.run_date, "%Y-%m-%d").date()
        if re.match(r"\d{4}-\d{2}-\d{2}$", str(ctx.run_date))
        else None
    )
    prior = []
    if results_dir.is_dir():
        for p in sorted(results_dir.glob("*-player-bench.json")):
            if p.resolve() == ctx.path.resolve():
                continue
            d = date_from_stem(p.stem)
            if d is None:
                continue
            if current_date is None or d <= current_date:
                prior.append((d, p))
    prior.sort(key=lambda item: (item[0], item[1].name))
    prior = prior[-4:]

    runs = []
    for d, p in prior:
        try:
            data = load_json(p)
        except Exception as exc:  # unreadable prior shouldn't break the current chart
            print(f"warning: skipping unreadable earlier result {p.name}: {exc}", file=sys.stderr)
            continue
        if not isinstance(data, dict) or not isinstance(data.get("answers"), list):
            continue
        runs.append({"path": p, "rel": rel_path(p), "date": d.isoformat(), "data": data})
    runs.append({"path": ctx.path, "rel": ctx.rel, "date": ctx.run_date, "data": ctx.data})
    return runs


def chart_matrix(ctx: Ctx, pal, dpi: int, out_path: Path, results_dir: Path) -> str:
    runs = _matrix_runs(ctx, results_dir)
    ncols = len(runs)

    # question order: current result's answer order (corpus order), grouped by fixed category order
    all_ids: list[str] = []
    cat_of: dict[str, str] = {}
    seen = set()
    for run in runs:
        for a in run["data"].get("answers", []):
            qid = a.get("question_id")
            if not qid:
                continue
            if qid not in cat_of:
                cat_of[qid] = ctx.q_cat.get(qid) or a.get("category") or "unknown"
            if run is runs[-1] and qid not in seen:
                seen.add(qid)
                all_ids.append(qid)
    for run in runs[:-1]:
        for a in run["data"].get("answers", []):
            qid = a.get("question_id")
            if qid and qid not in seen:
                seen.add(qid)
                all_ids.append(qid)

    cat_order = list(ctx.category_ids)
    for qid in all_ids:
        cid = cat_of.get(qid, "unknown")
        if cid not in cat_order:
            cat_order.append(cid)

    def sort_key(qid: str):
        cid = cat_of.get(qid, "unknown")
        ci = cat_order.index(cid) if cid in cat_order else len(cat_order)
        within = all_ids.index(qid)
        return (ci, within)

    ordered = sorted(all_ids, key=sort_key)
    nrows = len(ordered)

    cell_maps = []
    headers = []
    for run in runs:
        m = {}
        for a in run["data"].get("answers", []):
            qid = a.get("question_id")
            if not qid:
                continue
            if a.get("correct"):
                m[qid] = "pass"
            elif a.get("known_gap"):
                m[qid] = "gap"
            else:
                m[qid] = "fail"
        cell_maps.append(m)
        meta = run["data"].get("meta") or {}
        totals = meta.get("totals") or {}
        score = totals.get("score_pct")
        if not is_num(score):
            ans = run["data"].get("answers", [])
            score = (100.0 * sum(1 for a in ans if a.get("correct")) / len(ans)) if ans else 0.0
        headers.append((run["date"], float(score)))

    latest = runs[-1]
    l_totals = (latest["data"].get("meta") or {}).get("totals") or {}
    l_total = int(l_totals.get("questions", len(latest["data"].get("answers", []))))
    l_passed = int(l_totals.get("passed", 0))
    l_score = float(headers[-1][1])
    title = f"{l_passed}/{l_total} player questions pass on {latest['date']} ({fmt_pct(l_score)})"
    structural = ctx.chart_title("player-bench-matrix", "Per-question pass/fail matrix")
    run_phrase = f"{ncols} run{'s' if ncols != 1 else ''}, newest column on the right" if ncols > 1 else "single run"
    subtitle = (
        f"{structural} · {run_phrase} · {ctx.mode} mode · patch {ctx.patch} · run {ctx.run_date}"
    )
    cat_desc = ", ".join(ctx.category_labels.get(cid, cid) for cid in cat_order if cid in ctx.category_ids)
    prior_names = [r["rel"] for r in runs[:-1]]
    if prior_names:
        source_foot = (
            f"Source: newest column {ctx.rel}; earlier columns: {', '.join(prior_names)} · "
            f"run date {ctx.run_date} (UTC) · {ctx.mode} mode · patch {ctx.patch} · git {ctx.git_sha} · "
            f"via {GENERATOR_NAME}"
        )
    else:
        source_foot = ctx.source_line()
    foot = []
    if cat_desc:
        foot.append(f"Rows grouped by category in corpus order: {cat_desc}.")
    foot.append(source_foot)

    fig_w = max(7.2, 2.45 + 1.40 * ncols + 0.55)
    sub_lines = wrap_lines(subtitle, fig_w, 9.3)
    foot = wrap_lines("\n".join(foot), fig_w, 7.8)
    header_h = header_height_in(len(sub_lines))
    foot_h = footer_height_in(foot)
    top_pad = 0.62
    bottom_pad = 0.55
    fig_h = header_h + top_pad + 0.225 * max(nrows, 1) + bottom_pad + foot_h
    fig = plt.figure(figsize=(fig_w, fig_h), facecolor=pal["background"])
    add_header(fig, pal, title, sub_lines)
    ax = fig.add_axes(axes_rect(fig_w, fig_h, 2.45, 0.45, header_h + top_pad, foot_h + bottom_pad))
    ax.set_facecolor(pal["background"])
    ax.grid(False)
    for spine in ax.spines.values():
        spine.set_visible(False)

    colors = {"pass": pal["pass"], "fail": pal["fail"], "gap": pal["caveat"], "missing": pal["slate"]}
    for r, qid in enumerate(ordered):
        for c in range(ncols):
            status = cell_maps[c].get(qid, "missing")
            ax.add_patch(
                Rectangle(
                    (c, r),
                    1,
                    1,
                    facecolor=colors[status],
                    edgecolor=pal["background"],
                    linewidth=1.0,
                    hatch="////" if status == "gap" else None,
                )
            )
    # category separators
    prev_cat = None
    for r, qid in enumerate(ordered):
        cid = cat_of.get(qid, "unknown")
        if prev_cat is not None and cid != prev_cat:
            ax.axhline(r, color=pal["text"], linewidth=0.9, alpha=0.55, zorder=6)
        prev_cat = cid
    if ncols > 1:
        for c in range(1, ncols):
            ax.axvline(c, color=pal["text"], linewidth=0.9, alpha=0.45, zorder=6)

    ax.set_xlim(0, ncols)
    ax.set_ylim(nrows, 0)
    ax.set_xticks([c + 0.5 for c in range(ncols)])
    ax.set_xticklabels([f"{d}\n{fmt_pct(s)}" for d, s in headers], fontsize=8.6, color=pal["text"])
    ax.xaxis.tick_top()
    ax.tick_params(axis="x", top=True, labeltop=True, bottom=False, labelbottom=False, length=0, pad=7)
    ax.set_yticks([r + 0.5 for r in range(nrows)])
    ax.set_yticklabels(ordered, fontsize=7.6, color=pal["text"])
    ax.tick_params(axis="y", length=0, pad=6)

    legend_handles = [
        Patch(facecolor=pal["pass"], edgecolor="none", label="pass"),
        Patch(facecolor=pal["fail"], edgecolor="none", label="fail"),
        Patch(facecolor=pal["caveat"], edgecolor=pal["background"], hatch="////", label="known-gap fail"),
        Patch(facecolor=pal["slate"], edgecolor="none", label="missing"),
    ]
    ax.legend(
        handles=legend_handles,
        loc="upper center",
        bbox_to_anchor=(0.5, -0.008),
        ncol=4,
        fontsize=8.2,
        frameon=True,
        borderpad=0.5,
        columnspacing=1.4,
    )
    add_footer(fig, pal, foot)
    save_figure(fig, out_path, pal, dpi)
    return title


# --- retirement of stale legacy chart files ----------------------------------


def retired_patterns(manifest: dict) -> list[str]:
    patterns: list[str] = []
    for entry in (manifest or {}).get("retired", []) or []:
        if not isinstance(entry, dict):
            continue
        target = entry.get("file")
        if not isinstance(target, str) or not target:
            continue
        if any(ch in target for ch in "*?["):
            # rule-style entries: pull the concrete globs named in the rule text
            for token in re.findall(r"(?:charts|assets)/[A-Za-z0-9_.*?\[\]-]+", target):
                if token not in patterns:
                    patterns.append(token)
        elif target.startswith(("charts/", "assets/")) and target not in patterns:
            patterns.append(target)
    return patterns


def retire_stale_charts(manifest: dict, root: Path, dry_run: bool = False) -> list[str]:
    removed: list[str] = []
    for pat in retired_patterns(manifest):
        for path in sorted(root.glob(pat)):
            if not path.is_file():
                continue
            rel = rel_path(path, root)
            if rel not in removed:
                removed.append(rel)
            if not dry_run:
                path.unlink()
    return removed


# --- CLI ----------------------------------------------------------------------


CHART_BUILDERS = [
    ("player-bench-correctness", chart_correctness),
    ("player-bench-estimate-vs-live", chart_estimate_vs_live),
    ("player-bench-freshness", chart_freshness),
    ("player-bench-cost-per-answer", chart_cost_per_answer),
    ("player-bench-honesty", chart_honesty),
]


def default_result_path(results_dir: Path) -> Path | None:
    candidates = sorted(results_dir.glob("*-player-bench.json"))
    dated = [(date_from_stem(p.stem), p) for p in candidates]
    dated = [(d, p) for d, p in dated if d is not None]
    if not dated:
        return None
    dated.sort(key=lambda item: (item[0], item[1].name))
    return dated[-1][1]


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(
        description="Render the player-facing ExileMCP benchmark charts from a player-bench result JSON.",
    )
    parser.add_argument("result", nargs="?", help="path to a *-player-bench.json result file")
    parser.add_argument("--input", dest="result_opt", help="same as the positional result argument")
    parser.add_argument("--out-dir", default=str(REPO_ROOT / "charts"), help="output directory for the PNGs")
    parser.add_argument(
        "--results-dir",
        default=str(REPO_ROOT / "benchmarks/results"),
        help="directory searched for earlier *-player-bench.json runs (matrix chart)",
    )
    parser.add_argument(
        "--corpus",
        default=str(REPO_ROOT / "benchmarks/player-questions.json"),
        help="corpus JSON (category labels, question order)",
    )
    parser.add_argument(
        "--manifest",
        default=str(REPO_ROOT / "benchmarks/chart-manifest.json"),
        help="chart manifest (filenames, palette, retire list)",
    )
    parser.add_argument("--no-retire", action="store_true", help="do not delete the legacy charts in the retire list")
    args = parser.parse_args(argv)

    manifest_path = Path(args.manifest)
    manifest = load_json(manifest_path) if manifest_path.exists() else {}
    corpus_path = Path(args.corpus)
    corpus = load_json(corpus_path) if corpus_path.exists() else {}
    results_dir = Path(args.results_dir)
    out_dir = Path(args.out_dir)

    result_arg = args.result_opt or args.result
    if result_arg:
        result_path = Path(result_arg)
        if not result_path.exists():
            sys.exit(f"generate-charts.py: result file not found: {result_path}")
    else:
        found = default_result_path(results_dir)
        if found is None:
            sys.exit(
                f"generate-charts.py: no *-player-bench.json in {rel_path(results_dir, REPO_ROOT)}; "
                "run the player benchmark first or pass a result JSON path"
            )
        result_path = found

    data = load_json(result_path)
    if not isinstance(data, dict):
        sys.exit(f"{result_path}: expected a JSON object")
    validate_result_shape(data, result_path)
    ctx = Ctx(result_path, data, corpus, manifest)
    pal, dpi = setup_style(manifest)

    for warn in consistency_warnings(data):
        print(f"warning: {warn}", file=sys.stderr)

    out_dir.mkdir(parents=True, exist_ok=True)
    rendered = []
    for chart_id, fn in CHART_BUILDERS:
        out_path = out_dir / ctx.chart_filename(chart_id)
        title = fn(ctx, pal, dpi, out_path)
        rendered.append((out_path, title))
        print(f"wrote {rel_path(out_path, REPO_ROOT)} — {title}")

    matrix_path = out_dir / ctx.chart_filename("player-bench-matrix")
    matrix_title = chart_matrix(ctx, pal, dpi, matrix_path, results_dir)
    rendered.append((matrix_path, matrix_title))
    print(f"wrote {rel_path(matrix_path, REPO_ROOT)} — {matrix_title}")

    if args.no_retire:
        print("retire list: skipped (--no-retire)")
    else:
        removed = retire_stale_charts(manifest, REPO_ROOT)
        if removed:
            for rel in removed:
                print(f"retired {rel}")
        else:
            print("retire list: nothing to delete")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
