#!/usr/bin/env python3
"""Build the README figures from the same model and the same formulas as the
page, using the independent Python reference implementation.

    node verify/dump-engine.mjs && python3 figures/make_figures.py
"""
import json
import math
import pathlib
import sys

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import LogLocator, NullFormatter

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT / "verify"))
import reference as ref  # noqa: E402

BG = "#0b131b"
FG = "#dbe6f0"
DIM = "#8ba0b4"
GRID = "#1d2b38"
COLOURS = {"R1": "#a98bf5", "R2": "#f0a92b", "R3": "#37c98a"}

plt.rcParams.update({
    "figure.facecolor": BG, "axes.facecolor": BG, "savefig.facecolor": BG,
    "text.color": FG, "axes.labelcolor": DIM, "xtick.color": DIM, "ytick.color": DIM,
    "axes.edgecolor": GRID, "grid.color": GRID, "font.size": 10,
    "font.family": "DejaVu Sans",
})


def load_case(name="base"):
    data = json.loads((ROOT / "verify" / "engine-output.json").read_text())
    for case in data["cases"]:
        if case["name"] == name:
            return case["model"]
    raise SystemExit(f"case {name} not found, run node verify/dump-engine.mjs first")


def feeder_curve(model, feeder, steps=140):
    src = ref.source_impedance(model["hv"])
    ztk, _ = ref.transformer_impedance(model["transformer"], 1.1)
    bus = src * (model["mv"]["un"] / model["hv"]["un"]) ** 2 + ztk
    ks = [feeder["length"] * i / steps for i in range(steps + 1)]
    out = []
    for km in ks:
        z1f, z0f = ref.feeder_impedance(feeder, km, "max")
        out.append(ref.node_values(model["mv"]["un"], bus + z1f, None, 1.1)["ik3"])
    return ks, out


def figure_tcc(model, path):
    fig, ax = plt.subplots(figsize=(8.4, 4.8))
    currents = [10 ** (2 + 3 * i / 200) for i in range(201)]
    for relay in model["relays"]:
        ys = []
        for i in currents:
            t = ref.relay_time(relay, i)
            ys.append(t if t else math.nan)
        ax.plot(currents, ys, color=COLOURS[relay["id"]], lw=2.2,
                label=f"{relay['id']} — {relay['curve']}, Is {relay['is']:.0f} A, TMS {relay['tms']:.2f}")
    nodes, _ = ref.solve(model, "max")
    node = nodes["P"]
    for relay in model["relays"]:
        i = node["ik3"] * (model["mv"]["un"] / model["hv"]["un"]) if relay["node"] == "HV" else node["ik3"]
        t = ref.relay_time(relay, i)
        ax.axvline(i, color=COLOURS[relay["id"]], ls=":", lw=1.2, alpha=.85)
        if t:
            ax.plot([i], [t], "o", color=COLOURS[relay["id"]], ms=6, mec=BG)
            ax.annotate(f"{t:.3f} s", (i, t), textcoords="offset points", xytext=(7, 6),
                        color=COLOURS[relay["id"]], fontsize=9, fontweight="bold")
    ax.set_xscale("log")
    ax.set_yscale("log")
    ax.set_xlim(1e2, 1e5)
    ax.set_ylim(1e-2, 1e3)
    ax.set_xlabel("current seen by the relay (A)")
    ax.set_ylabel("operating time (s)")
    ax.grid(True, which="major", lw=.8, alpha=.9)
    ax.grid(True, which="minor", lw=.4, alpha=.45)
    ax.xaxis.set_minor_formatter(NullFormatter())
    ax.yaxis.set_minor_formatter(NullFormatter())
    ax.set_title(f"IEC 60255-151 curves with the fault at {node['km']:.1f} km on feeder 1 "
                 f"(Ik″3 = {node['ik3']/1000:.2f} kA)", color=FG, fontsize=11, loc="left")
    ax.legend(facecolor=BG, edgecolor=GRID, labelcolor=FG, fontsize=8.5, loc="upper right")
    fig.tight_layout()
    fig.savefig(path, dpi=170)
    plt.close(fig)


def figure_fault_levels(model, path):
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.6, 4.2), gridspec_kw={"width_ratios": [1.35, 1]})
    styles = ["-", "-", "--"]
    for f, col, ls in zip(model["feeders"], ["#3fc4e8", "#f0a92b", "#37c98a"], styles):
        ks, ik = feeder_curve(model, f)
        ax1.plot(ks, [v / 1000 for v in ik], color=col, lw=2, ls=ls,
                 label=f"{f['name']} ({f['kind']}, {f['length']} km)")
        ax1.plot([ks[-1]], [ik[-1] / 1000], "o", color=col, ms=5)
        ax1.annotate(f"{ik[-1]/1000:.2f} kA", (ks[-1], ik[-1] / 1000), textcoords="offset points",
                     xytext=(-4, 8), color=col, fontsize=8.5, ha="right")
    ax1.set_xlabel("distance from the 22 kV busbar (km)")
    ax1.set_ylabel("Ik″3 (kA)")
    ax1.set_title("Fault current along each feeder", color=FG, fontsize=10.5, loc="left")
    ax1.grid(True, lw=.6, alpha=.6)
    ax1.legend(facecolor=BG, edgecolor=GRID, labelcolor=FG, fontsize=8.5)

    nodes_max, _ = ref.solve(model, "max")
    nodes_min, _ = ref.solve(model, "min")
    ids = ["HV", "MV", "F1", "F2", "F3"]
    labels = ["60 kV bus", "22 kV bus", "F1 end", "F2 end", "F3 end"]
    x = range(len(ids))
    mx = [nodes_max[i]["ik3"] / 1000 for i in ids]
    mn = [nodes_min[i]["ik3"] / 1000 for i in ids]
    ax2.bar([i - .19 for i in x], mx, width=.38, color="#3fc4e8", label="c_max = 1.1")
    ax2.bar([i + .19 for i in x], mn, width=.38, color="#2b6f86", label="c_min = 1.0")
    ax2.set_xticks(list(x))
    ax2.set_xticklabels(labels, fontsize=8.5)
    ax2.set_yscale("log")
    ax2.set_ylabel("Ik″3 (kA)")
    ax2.set_title("Maximum and minimum current case", color=FG, fontsize=10.5, loc="left")
    ax2.grid(True, axis="y", lw=.6, alpha=.6)
    ax2.legend(facecolor=BG, edgecolor=GRID, labelcolor=FG, fontsize=8.5)
    for i, v in zip(x, mx):
        ax2.text(i - .19, v * 1.12, f"{v:.1f}", ha="center", fontsize=7.5, color=FG)
    fig.tight_layout()
    fig.savefig(path, dpi=170)
    plt.close(fig)


def figure_grading(model, path):
    nodes, _ = ref.solve(model, "max")
    pairs, _ = ref.coordination(model, nodes)
    graded = [p for p in pairs if p["dt"] is not None]
    labels = [f"{p['downstream']} → {p['upstream']}\n{p['fault']}" for p in graded]
    vals = [p["dt"] for p in graded]
    margin = model["grading"]["margin"]
    fig, ax = plt.subplots(figsize=(8.4, 3.4))
    bars = ax.bar(range(len(vals)), vals, color=["#37c98a" if v >= margin else "#f05a5a" for v in vals])
    ax.axhline(margin, color="#f0a92b", ls="--", lw=1.4, label=f"required margin {margin} s")
    ax.set_xticks(range(len(vals)))
    ax.set_xticklabels(labels, fontsize=8)
    ax.set_ylabel("Δt between relays (s)")
    ax.set_title("Grading margin, pair by pair, base case", color=FG, fontsize=10.5, loc="left")
    ax.grid(True, axis="y", lw=.6, alpha=.6)
    ax.legend(facecolor=BG, edgecolor=GRID, labelcolor=FG, fontsize=8.5, loc="upper left")
    for b, v in zip(bars, vals):
        ax.text(b.get_x() + b.get_width() / 2, v + .05, f"{v:.2f}", ha="center", fontsize=8, color=FG)
    fig.tight_layout()
    fig.savefig(path, dpi=170)
    plt.close(fig)


if __name__ == "__main__":
    model = load_case("base")
    figure_tcc(model, HERE / "tcc.png")
    figure_fault_levels(model, HERE / "fault-levels.png")
    figure_grading(model, HERE / "grading.png")
    print("figures written to figures/")
