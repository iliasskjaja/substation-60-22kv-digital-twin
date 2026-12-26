#!/usr/bin/env python3
"""Independent IEC 60909-0 / IEC 60255-151 reference calculation.

Deliberately shares no code with the browser engine: it re-implements the
standard formulas from the model in verify/engine-output.json and writes its
own results to verify/reference-output.json. verify/compare.py then checks
that both give the same numbers.

    python3 verify/reference.py
"""
import cmath
import json
import math
import pathlib

SQRT3 = math.sqrt(3)
C_FACTOR = {"max": 1.1, "min": 1.0}          # IEC 60909-0 Table 1, HV and MV
CURVES = {"SI": (0.14, 0.02), "VI": (13.5, 1.0), "EI": (80.0, 2.0)}  # IEC 60255-151 A.1
ALPHA_R = 0.004
THETA_E = {"overhead": 20.0, "cable": 90.0}
HERE = pathlib.Path(__file__).resolve().parent


def source_impedance(hv):
    zq = hv["cQ"] * hv["un"] ** 2 / hv["sk"]
    x = zq / math.sqrt(1 + hv["rx"] ** 2)
    return complex(x * hv["rx"], x)


def transformer_impedance(tr, c_max):
    base = tr["urLV"] ** 2 / tr["sn"]
    zt = tr["uk"] / 100 * base
    rt = tr["pkr"] * tr["urLV"] ** 2 / tr["sn"] ** 2
    xt = math.sqrt(max(zt * zt - rt * rt, 0.0))
    x_t = xt / base
    kt = 0.95 * c_max / (1 + 0.6 * x_t)
    return kt * complex(rt, xt), kt


def feeder_impedance(f, km, case):
    theta = THETA_E.get(f["kind"], 20.0)
    rf = 1 + ALPHA_R * (theta - 20) if case == "min" else 1.0
    return complex(f["r1"] * rf * km, f["x1"] * km), complex(f["r0"] * rf * km, f["x0"] * km)


def node_values(un, z1, z0, c):
    ik3 = c * un * 1000 / (SQRT3 * abs(z1))
    ik2 = c * un * 1000 / (2 * abs(z1))
    ik1 = SQRT3 * c * un * 1000 / abs(2 * z1 + z0) if z0 is not None else None
    rx = z1.real / z1.imag
    kappa = 1.02 + 0.98 * math.exp(-3 * rx)
    return {"ik3": ik3, "ik2": ik2, "ik1": ik1, "kappa": kappa, "rx": rx,
            "ip": kappa * math.sqrt(2) * ik3, "sk": SQRT3 * un * ik3 / 1000}


def solve(model, case):
    c = C_FACTOR[case]
    src = source_impedance(model["hv"])
    ztk, kt = transformer_impedance(model["transformer"], C_FACTOR["max"])
    ratio = model["mv"]["un"] / model["hv"]["un"]
    bus = src * ratio * ratio + ztk
    z0t = ztk * model["transformer"]["z0Factor"]
    nodes = {
        "HV": dict(un=model["hv"]["un"], level="HV", feeder=None, km=None,
                   **node_values(model["hv"]["un"], src, None, c)),
        "MV": dict(un=model["mv"]["un"], level="MV", feeder=None, km=None,
                   **node_values(model["mv"]["un"], bus, z0t, c)),
    }
    for f in model["feeders"]:
        z1f, z0f = feeder_impedance(f, f["length"], case)
        nodes[f["id"]] = dict(un=model["mv"]["un"], level="MV", feeder=f["id"], km=f["length"],
                              **node_values(model["mv"]["un"], bus + z1f, z0t + z0f, c))
    sel = next((f for f in model["feeders"] if f["id"] == model["fault"]["location"]), None)
    if sel is not None:
        km = min(max(model["fault"]["km"], 0), sel["length"])
        z1f, z0f = feeder_impedance(sel, km, case)
        nodes["P"] = dict(un=model["mv"]["un"], level="MV", feeder=sel["id"], km=km,
                          **node_values(model["mv"]["un"], bus + z1f, z0t + z0f, c))
    return nodes, kt


def relay_time(rel, i):
    inst = rel.get("inst") or {}
    if inst.get("on") and i >= inst["is"]:
        return inst["t"]
    mult = i / rel["is"]
    if mult <= 1:
        return None
    k, a = CURVES[rel["curve"]]
    return rel["tms"] * k / (mult ** a - 1)


def sees(model, rel, node):
    if rel["node"] == "HV":
        return True
    if node["level"] == "HV":
        return False
    if rel["node"] == "MV":
        return True
    return (rel["node"] == "FEEDER" and node["feeder"] == model["fault"]["location"]
            and node["km"] and node["km"] > 0)


def coordination(model, nodes):
    margin = model["grading"]["margin"]
    order = ["R3", "R2", "R1"]
    pairs = []
    for fid in ["HV", "MV", model["fault"]["location"], "P"]:
        node = nodes.get(fid)
        if node is None:
            continue
        rows = {}
        for rel in model["relays"]:
            if not sees(model, rel, node):
                continue
            i = node["ik3"] * (model["mv"]["un"] / model["hv"]["un"]) if rel["node"] == "HV" else node["ik3"]
            rows[rel["id"]] = (i, relay_time(rel, i))
        for k in range(len(order) - 1):
            down = rows.get(order[k])
            up = rows.get(order[k + 1])
            if not down or not up:
                continue
            if down[1] is None:
                status, dt = "downstream relay does not pick up at this current", None
            elif up[1] is None:
                status, dt = "upstream relay does not pick up at this current (no backup coverage here)", None
            else:
                dt = up[1] - down[1]
                status = "selective" if dt >= margin else "not selective"
            pairs.append({"fault": fid, "upstream": order[k + 1], "downstream": order[k],
                          "iDown": down[0], "tDown": down[1], "iUp": up[0], "tUp": up[1],
                          "dt": dt, "status": status})
    return pairs, not any(p["status"] == "not selective" for p in pairs)


def main():
    data = json.loads((HERE / "engine-output.json").read_text())
    out = []
    for case in data["cases"]:
        model = case["model"]
        nodes_max, kt = solve(model, "max")
        nodes_min, _ = solve(model, "min")
        pairs, verdict = coordination(model, nodes_max)
        keep = ("ik3", "ik2", "ik1", "kappa", "rx", "ip", "sk")
        out.append({
            "name": case["name"],
            "kT": kt,
            "nodesMax": {k: {f: v[f] for f in keep} for k, v in nodes_max.items()},
            "nodesMin": {k: {f: v[f] for f in keep} for k, v in nodes_min.items()},
            "pairs": pairs,
            "verdict": verdict,
        })
    (HERE / "reference-output.json").write_text(json.dumps({"cases": out}, indent=1))
    print(f"reference: {len(out)} cases recomputed -> verify/reference-output.json")


if __name__ == "__main__":
    main()
