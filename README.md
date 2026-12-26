# 60/22 kV substation: short-circuit study and protection coordination

A 60/22 kV substation in the browser. Change the plant data, the fault location or the relay settings and the fault current at every node, the operating time of each relay and the selectivity verdict are recomputed live.

**Live demo: https://iliasskjaja.github.io/substation-60-22kv-digital-twin/**

![Single-line diagram of the substation with the fault current path](figures/single-line.png)

The substation is one 60 kV incomer, a 40 MVA 60/22 kV transformer, a 22 kV busbar and three feeders (two overhead, one cable). The study follows IEC 60909-0 for the currents and IEC 60255-151 for the relay curves.

## What the page gives you

- **Fault current at every node**: 60 kV busbar, transformer secondary (the 22 kV busbar), the end of each feeder, and any point you pick along a feeder with a slider. Three-phase, two-phase and single-phase to earth, with the peak current i_p and the short-circuit power.
- **Both voltage factors**: every current is shown at c_max = 1.1 and at c_min = 1.0, with the drop between them, because switchgear is rated on the maximum and protection is checked against the minimum.
- **Three protection levels**: the 60 kV incomer, the transformer 22 kV side and the 22 kV feeder. Current setting, TMS, IEC curve (SI, VI, EI) and an optional definite-time high set, all editable.
- **Time-current curves on a log-log chart** with the current each relay sees for the selected fault marked on its own curve.
- **A selectivity verdict, pair by pair**, with the actual time margin between the upstream and the downstream relay, and a clear "not selective" state when the settings overlap.
- **A calculation note** that shows every impedance with its formula and the numbers substituted, so a number on the screen can be traced back to the standard.

## Method

### Fault current, IEC 60909-0

The equivalent voltage source c·Un/√3 is placed at the fault location and the network is reduced to one impedance seen from there.

| Quantity | Formula |
| --- | --- |
| Network feeder | Z_Q = c_Q·Un²/Sk″ , split by the R/X ratio of the source |
| Transformer | Z_T = (uk/100)·Un²/Sn , R_T = Pkr·Un²/Sn² , X_T = √(Z_T² − R_T²) |
| Transformer correction | K_T = 0.95·c_max/(1 + 0.6·x_T) with x_T = X_T·Sn/Un² , then Z_TK = K_T·Z_T |
| Line and cable | Z_L = (R′ + jX′)·L , Z_0 = (R0′ + jX0′)·L |
| Three-phase | Ik″3 = c·Un/(√3·\|Z1\|) |
| Two-phase | Ik″2 = c·Un/\|Z1 + Z2\| = (√3/2)·Ik″3 |
| Single-phase | Ik″1 = √3·c·Un/\|2·Z1 + Z0\| |
| Peak | i_p = κ·√2·Ik″3 with κ = 1.02 + 0.98·e^(−3·R/X) |
| Short-circuit power | Sk″ = √3·Un·Ik″3 |

Voltage factors from Table 1 of the standard: c_max = 1.1 and c_min = 1.0 at both 60 kV and 22 kV.

### Worked example: the 22 kV busbar, base case

Transformer, referred to 22 kV:

```
base       = Un²/Sn            = 22²/40            = 12.1 Ω
Z_T        = (uk/100)·base     = 0.12 × 12.1       = 1.452 Ω
R_T        = Pkr·Un²/Sn²       = 0.18 × 22²/40²    = 0.05445 Ω
X_T        = √(Z_T² − R_T²)                        = 1.45098 Ω
x_T        = X_T/base          = 1.45098/12.1      = 0.11992 p.u.
K_T        = 0.95 × 1.1/(1 + 0.6 × 0.11992)        = 0.97486
Z_TK       = K_T × Z_T                             = 0.05308 + j1.41450 Ω
```

Upstream network, referred to 22 kV:

```
Z_Q        = 1.1 × 60²/2500                        = 1.584 Ω
X_Q        = Z_Q/√(1 + 0.1²)                       = 1.57612 Ω ,  R_Q = 0.15761 Ω
Z_Q,22     = Z_Q × (22/60)²                        = 0.02119 + j0.21190 Ω
```

Fault at the busbar:

```
Z1         = Z_Q,22 + Z_TK                         = 0.07427 + j1.62640 Ω ,  |Z1| = 1.62809 Ω
Ik″3       = 1.1 × 22000/(√3 × 1.62809)            = 8 581.7 A
Ik″2       = (√3/2) × 8581.7                       = 7 432.0 A
Ik″1       = √3 × 1.1 × 22000/|2·Z1 + Z0|          = 8 972.3 A
Sk″        = √3 × 22 × 8.5817                      = 327.0 MVA
```

The single-phase current is slightly above the three-phase current at this busbar. That is what the zero-sequence model gives: the transformer is Dyn11, so the 60 kV delta blocks the upstream zero-sequence and Z_0 behind the 22 kV busbar is only the transformer, smaller than Z_1 which also contains the 60 kV network. It is stated on the page and it is the first thing to check against the earthing of the 60 kV network before using it for an earth-fault setting.

### Protection, IEC 60255-151

Operating time from the standard curve equation:

```
t = TMS · k / ((I/Is)^α − 1)
```

| Curve | k | α |
| --- | --- | --- |
| Standard inverse (SI) | 0.14 | 0.02 |
| Very inverse (VI) | 13.5 | 1 |
| Extremely inverse (EI) | 80 | 2 |

For the fault at 6.0 km on feeder 1 (Ik″3 = 3.32 kA) the three relays give:

| Relay | I seen | I/Is | t |
| --- | --- | --- | --- |
| R3, feeder | 3 322 A | 10.55 | 0.232 s |
| R2, transformer 22 kV | 3 322 A | 2.64 | 1.073 s |
| R1, 60 kV incomer | 1 218 A | 2.54 | 2.979 s |

Margins: 0.840 s between R3 and R2, 1.91 s between R2 and R1, against a required 0.30 s.

![Time-current curves](figures/tcc.png)

![Fault current along each feeder and the maximum and minimum current case](figures/fault-levels.png)

![Grading margin, pair by pair](figures/grading.png)

### Selectivity

For each fault location the page builds the list of relays that see the fault, computes the current each one actually measures (referred through the transformer for the 60 kV relay), then compares the operating times of each adjacent pair. Three outcomes per pair:

- **selective**: the upstream relay is at least the grading margin later than the downstream one;
- **not selective**: the margin is short or negative, meaning the upstream relay can trip first and lose the healthy part of the board;
- **upstream relay does not pick up**: the fault current is below the upstream setting, so there is no backup for that fault. This is a coverage answer, not a selectivity failure, and it shows up on the long 25 km feeder where the transformer relay set above full load cannot see a far-end fault.

A separate check compares each setting with the load current, because a setting below the load trips the feeder in normal operation.

## Verification

Two independent implementations of the same standard are compared on every build.

1. **Unit tests** (`node --test`, 13 tests) include values computed by hand for this network and the published worked example of the IEC 60255-151 curve (Is = 400 A, TMS = 0.2, I = 4000 A gives 0.594 s in SI).
2. **Cross-check against a Python reference** written from the standard, sharing no code with the browser engine: `verify/reference.py` recomputes the network from the model, `verify/compare.py` compares every current, every impedance ratio, every relay current and every operating time, on three cases and two settings sets. 396 values are compared, tolerance 1e-9 relative. Any divergence fails the build.

```
node --test                        # engine unit tests
node verify/dump-engine.mjs        # engine results for the three cases
python3 verify/reference.py        # independent recomputation
python3 verify/compare.py          # comparison, exit code 1 on any divergence
```

CI runs all four steps on every push, plus a syntax check of both source files.

## What the model assumes

These are written on the Assumptions tab of the page as well, because a number without its assumptions is not an engineering result.

- **IEC 60909-0**, equivalent voltage source method, bolted faults. Voltage factor c from Table 1 (HV and MV), transformer correction K_T from 6.3.3.
- **Network feeder** modelled as one source: Z_Q = c_Q·Un²/Sk″ with c_Q = 1.1 and the R/X ratio you enter. **No motor contribution**: the substation has no MV motor modelled, and no asynchronous motor contribution is added.
- **Transformer**: two-winding, 40 MVA, uk = 12 %, Pkr = 180 kW, Dyn11. Z_0 of the transformer taken equal to Z_1 (adjustable on the page); the HV delta blocks the upstream zero-sequence, so no earth-fault current comes from the 60 kV network.
- **Lines and cables**: constant R′ and X′ per km. Resistance at 20 °C for the maximum-current case, at the end-of-short-circuit temperature for the minimum-current case (20 °C overhead, 90 °C cable).
- **Single-phase fault** is only shown where a zero-sequence path is modelled; it is withheld at the 60 kV busbar, where the 60 kV network earthing is unknown.
- **Protection**: overcurrent function only. No distance, differential, breaker-failure or directional element. Relay accuracy classes, overshoot, reset time and DC offset are not modelled. The 0.30 s grading margin is engineering practice for numerical relays, not a value from IEC 60255-151.
- **Settings are illustrative**: the CT ratios, Is and TMS are chosen to show a coordinated scheme, not taken from a relay datasheet.

## Layout

```
index.html              the page
src/engine.js           IEC 60909 and IEC 60255-151, pure functions, no DOM
src/app.js              diagram, tables, chart, calculation note
src/styles.css
tests/engine.test.mjs   node --test
verify/reference.py     independent Python implementation
verify/compare.py       engine against reference, fails on divergence
verify/dump-engine.mjs  runs the engine on the three cases
figures/make_figures.py builds the figures in this README from the same model
```

Run it locally:

```
python3 -m http.server 8000
# open http://localhost:8000
```

No build step, no dependency, no server side.

## References

- IEC 60909-0, *Short-circuit currents in three-phase AC systems - Part 0: Calculation of currents*: voltage factor c (Table 1), transformer correction factor K_T (6.3.3), equivalent voltage source method.
- IEC 60255-151, *Measuring relays and protection equipment - functional requirements for over/under current protection*: curve constants, Annex A Table A.1.
- Public cross-check of the K_T expression: [DIgSILENT PowerFactory knowledge base](https://www.digsilent.de/en/faq-reader-powerfactory/why-are-the-results-of-short-citcuit-calculation-depending-on-max-voltage-tolerance.html) and [this summary of the IEC 60909-0 procedure](https://ecalpro.com/docs/short-circuit-calculation-iec-60909).

MIT licence.
