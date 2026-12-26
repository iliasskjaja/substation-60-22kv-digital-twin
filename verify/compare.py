#!/usr/bin/env python3
"""Compare the browser engine with the independent Python reference.

    node verify/dump-engine.mjs && python3 verify/reference.py && python3 verify/compare.py

Any difference above the tolerance is a failure and stops the build.
"""
import json
import math
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
RTOL, ATOL = 1e-9, 1e-6
TOL_T = 1e-9
failures = []
checks = 0


def close(a, b, rtol=RTOL, atol=ATOL):
    if a is None and b is None:
        return True
    if a is None or b is None:
        return False
    return abs(a - b) <= atol + rtol * max(abs(a), abs(b))


def cmp(label, a, b, rtol=RTOL, atol=ATOL):
    global checks
    checks += 1
    if not close(a, b, rtol, atol):
        failures.append(f"{label}: engine={a!r} reference={b!r}")


def main():
    global checks
    eng = {c["name"]: c["summary"] for c in json.loads((HERE / "engine-output.json").read_text())["cases"]}
    ref = {c["name"]: c for c in json.loads((HERE / "reference-output.json").read_text())["cases"]}
    if set(eng) != set(ref):
        print(f"case mismatch: {sorted(eng)} vs {sorted(ref)}")
        return 1
    print(f"{'case':<6} {'node':<5} {'Ik3 engine (A)':>15} {'Ik3 reference (A)':>18} {'d %':>9}")
    for name in sorted(eng):
        e, r = eng[name], ref[name]
        cmp(f"{name}.kT", e["kT"], r["kT"])
        for side in ("nodesMax", "nodesMin"):
            for nid, ev in e[side].items():
                rv = r[side][nid]
                for field in ("ik3", "ik2", "ik1", "kappa", "rx", "ip", "sk"):
                    cmp(f"{name}.{side}.{nid}.{field}", ev[field], rv[field])
                if side == "nodesMax":
                    d = 100 * (ev["ik3"] - rv["ik3"]) / rv["ik3"]
                    print(f"{name:<6} {nid:<5} {ev['ik3']:15.1f} {rv['ik3']:18.1f} {d:9.2e}")
        cmp(f"{name}.pairCount", len(e["pairs"]), len(r["pairs"]))
        for a, b in zip(e["pairs"], r["pairs"]):
            for field in ("fault", "upstream", "downstream", "status"):
                checks += 1
                if a[field] != b[field]:
                    failures.append(f"{name}.pair.{field}: engine={a[field]!r} reference={b[field]!r}")
            for field in ("iDown", "iUp", "dt"):
                cmp(f"{name}.pair.{a['fault']}.{a['upstream']}/{a['downstream']}.{field}", a[field], b[field])
            for field in ("tDown", "tUp"):
                cmp(f"{name}.pair.{a['fault']}.{field}", a[field], b[field], rtol=TOL_T, atol=TOL_T)
        checks += 1
        if e["verdict"] != r["verdict"]:
            failures.append(f"{name}.verdict: engine={e['verdict']} reference={r['verdict']}")

    print(f"\n{checks} comparisons, tolerance {RTOL:g} relative / {ATOL:g} absolute")
    if failures:
        print(f"{len(failures)} MISMATCHES")
        for f in failures[:40]:
            print("  " + f)
        return 1
    print("engine and independent reference agree on every value")
    return 0


if __name__ == "__main__":
    sys.exit(main())
