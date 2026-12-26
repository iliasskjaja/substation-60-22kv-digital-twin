/* IEC 60909-0 short-circuit engine and IEC 60255-151 overcurrent coordination
 * for a 60/22 kV substation. Pure functions, no DOM, importable from Node for
 * the tests and for the independent Python cross-check.
 *
 * Impedances are complex numbers written {r, x} in ohms, referred to the
 * voltage level of the node where the fault is applied.
 */

export const SQRT3 = Math.sqrt(3);

/* ---------------------------------------------------------------- complex */

export const z = (r, x) => ({ r, x });
export const zadd = (a, b) => z(a.r + b.r, a.x + b.x);
export const zscale = (a, k) => z(a.r * k, a.x * k);
export const zabs = (a) => Math.hypot(a.r, a.x);
export const zarg = (a) => Math.atan2(a.x, a.r);

/* ------------------------------------------------------------- constants */

/** IEC 60909-0 Table 1: voltage factor c by voltage level. */
export const C_TABLE = {
  HV: { max: 1.1, min: 1.0 },   // > 35 kV
  MV: { max: 1.1, min: 1.0 },   // 1 kV to 35 kV
};

/** IEC 60255-151 Annex A, Table A.1 (curves A, B, C). c = 0 for all three. */
export const CURVES = {
  SI: { k: 0.14, alpha: 0.02, name: 'Standard inverse', ref: 'Table A.1, curve A' },
  VI: { k: 13.5, alpha: 1.0, name: 'Very inverse', ref: 'Table A.1, curve B' },
  EI: { k: 80.0, alpha: 2.0, name: 'Extremely inverse', ref: 'Table A.1, curve C' },
};

/** Temperature coefficient of resistance, copper/aluminium (1/K). */
export const ALPHA_R = 0.004;

/** End-of-short-circuit conductor temperature used for the minimum-current
 *  case (IEC 60909-0, 6.2): overhead lines 20 C, XLPE cables 90 C. */
export const THETA_E = { overhead: 20, cable: 90 };

/* ------------------------------------------------------------ default case */

export const DEFAULT_MODEL = {
  name: '60/22 kV substation, one transformer, three MV feeders',
  hv: { un: 60, sk: 2500, rx: 0.1, cQ: 1.1 },      // Sk" in MVA at 60 kV
  mv: { un: 22 },
  transformer: {
    sn: 40, uk: 12, pkr: 0.18,                     // MVA, %, MW at rated current
    urHV: 60, urLV: 22, vector: 'Dyn11',
    z0Factor: 1.0,                                 // Z0T = z0Factor * Z1T (assumption)
  },
  feeders: [
    { id: 'F1', name: 'Feeder 1', kind: 'overhead', length: 12, r1: 0.19, x1: 0.40, r0: 0.45, x0: 1.20, loadMVA: 8 },
    { id: 'F2', name: 'Feeder 2', kind: 'cable', length: 4, r1: 0.16, x1: 0.12, r0: 0.55, x0: 0.42, loadMVA: 6 },
    { id: 'F3', name: 'Feeder 3', kind: 'overhead', length: 25, r1: 0.19, x1: 0.40, r0: 0.45, x0: 1.20, loadMVA: 10 },
  ],
  relays: [
    { id: 'R1', name: '60 kV incomer', node: 'HV', ct: 600, is: 480, curve: 'SI', tms: 0.40, inst: { on: false, is: 6000, t: 0.05 } },
    { id: 'R2', name: 'Transformer 22 kV side', node: 'MV', ct: 1200, is: 1260, curve: 'SI', tms: 0.15, inst: { on: false, is: 9000, t: 0.05 } },
    { id: 'R3', name: '22 kV feeder (feeder under study)', node: 'FEEDER', ct: 300, is: 315, curve: 'SI', tms: 0.08, inst: { on: false, is: 6000, t: 0.05 } },
  ],
  grading: { margin: 0.3, overloadFactor: 1.2 },
  fault: { type: '3ph', case: 'max', location: 'F1', km: 6 },
};

export const clone = (o) => JSON.parse(JSON.stringify(o));

/* --------------------------------------------------------- network pieces */

/** Upstream network impedance at the HV busbar, in ohms at Un_HV.
 *  IEC 60909-0: Z_Q = c_Q * Un^2 / Sk", split by the R/X ratio of the source. */
export function sourceImpedance(hv) {
  const zq = (hv.cQ * hv.un * hv.un) / hv.sk;       // kV^2 / MVA = ohm
  const x = zq / Math.sqrt(1 + hv.rx * hv.rx);
  const r = x * hv.rx;
  return { z: z(r, x), zq };
}

/** Two-winding transformer, referred to the LV side, with the IEC 60909-0
 *  6.3.3 correction factor K_T. */
export function transformerImpedance(t, cMax) {
  const base = (t.urLV * t.urLV) / t.sn;            // ohm
  const zt = (t.uk / 100) * base;
  const rt = (t.pkr * t.urLV * t.urLV) / (t.sn * t.sn);
  const xt = Math.sqrt(Math.max(zt * zt - rt * rt, 0));
  const xTpu = xt / base;                           // per unit on the transformer rating
  const kT = (0.95 * cMax) / (1 + 0.6 * xTpu);
  return { base, zt, rt, xt, xTpu, kT, ztk: zscale(z(rt, xt), kT) };
}

/** Feeder series impedance for a length, in ohms at the MV level.
 *  For the minimum-current case the resistance is taken at the
 *  end-of-short-circuit temperature (IEC 60909-0, 6.2). */
export function feederImpedance(f, km, kase) {
  const theta = THETA_E[f.kind] ?? 20;
  const rFactor = kase === 'min' ? 1 + ALPHA_R * (theta - 20) : 1;
  return {
    z1: z(f.r1 * rFactor * km, f.x1 * km),
    z0: z(f.r0 * rFactor * km, f.x0 * km),
    rFactor,
    theta,
  };
}

/* --------------------------------------------------------------- solving */

/** Fault current for the three fault types at one node.
 *  Z0 null means the zero-sequence path is not modelled at that node and the
 *  single-phase result is withheld (shown as "-"). */
export function faultCurrents(unKV, Z1, Z0, c) {
  const ik3 = (c * unKV * 1000) / (SQRT3 * zabs(Z1));
  const ik2 = (c * unKV * 1000) / (2 * zabs(Z1));
  const ik1 = Z0 ? (SQRT3 * c * unKV * 1000) / zabs(zadd(zscale(Z1, 2), Z0)) : null;
  const ratio = Z1.r / Z1.x;
  const kappa = 1.02 + 0.98 * Math.exp(-3 * ratio);
  return {
    ik3, ik2, ik1,
    kappa,
    rx: ratio,
    ip: kappa * Math.SQRT2 * ik3,     // kappa * sqrt(2) * Ik" (IEC 60909-0, 8.1.1)
    sk: (SQRT3 * unKV * ik3) / 1000,  // MVA from kV and A
  };
}

/** Solve the whole substation for one fault case ('max' or 'min'). */
export function solve(model, kase = 'max') {
  const cHV = C_TABLE.HV[kase];
  const cMV = C_TABLE.MV[kase];
  const src = sourceImpedance(model.hv);
  const tr = transformerImpedance(model.transformer, C_TABLE.HV.max);

  const ratio = model.mv.un / model.hv.un;
  const zqMV = zscale(src.z, ratio * ratio);

  // Zero-sequence path seen from the MV side: the HV delta winding blocks the
  // upstream network, so only the transformer takes part.
  const z0t = zscale(tr.ztk, model.transformer.z0Factor);
  const z0Source = null;

  const z1MVbus = zadd(zqMV, tr.ztk);

  const nodes = [];
  nodes.push(nodeResult({
    id: 'HV', label: '60 kV incoming busbar', un: model.hv.un, level: 'HV',
    Z1: src.z, Z0: z0Source, c: cHV, kind: 'busbar',
  }));
  nodes.push(nodeResult({
    id: 'MV', label: 'T1 secondary / 22 kV busbar', un: model.mv.un, level: 'MV',
    Z1: z1MVbus, Z0: z0t, c: cMV, kind: 'busbar',
  }));

  for (const f of model.feeders) {
    const zf = feederImpedance(f, f.length, kase);
    nodes.push(nodeResult({
      id: f.id, label: `${f.name}, end of line (${f.length} km)`, un: model.mv.un, level: 'MV',
      Z1: zadd(z1MVbus, zf.z1), Z0: zadd(z0t, zf.z0), c: cMV, kind: 'feeder',
      feeder: f.id, km: f.length,
    }));
  }

  // Adjustable point on the selected feeder.
  const sel = model.feeders.find((f) => f.id === model.fault.location);
  let point = null;
  if (sel) {
    const km = Math.min(Math.max(model.fault.km, 0), sel.length);
    const zf = feederImpedance(sel, km, kase);
    point = nodeResult({
      id: 'P', label: `${sel.name}, fault at ${km.toFixed(2)} km`, un: model.mv.un, level: 'MV',
      Z1: zadd(z1MVbus, zf.z1), Z0: zadd(z0t, zf.z0), c: cMV, kind: 'point',
      feeder: sel.id, km,
    });
    nodes.push(point);
  }

  return {
    kase, cHV, cMV, src, tr, zqMV, z0t, z1MVbus, nodes, point,
    feeder: sel || null,
    assumptions: buildAssumptions(model, tr),
  };
}

function nodeResult(n) {
  const f = faultCurrents(n.un, n.Z1, n.Z0, n.c);
  return { ...n, ...f };
}

function buildAssumptions(model, tr) {
  return [
    'IEC 60909-0, equivalent voltage source c*Un/sqrt(3) at the fault location, bolted faults.',
    `Voltage factor: c_max = ${C_TABLE.HV.max}, c_min = ${C_TABLE.MV.min} (IEC 60909-0 Table 1, HV and MV).`,
    `Network feeder: Z_Q = c_Q*Un^2/Sk" with c_Q = ${model.hv.cQ} and R/X = ${model.hv.rx}; single source, no motor contribution.`,
    `Transformer: K_T = 0.95*c_max/(1+0.6*x_T) = ${tr.kT.toFixed(4)}, applied to R_T and X_T (IEC 60909-0, 6.3.3).`,
    'Line and cable resistances at 20 C for the maximum-current case; for the minimum-current case at the end-of-short-circuit temperature (20 C overhead, 90 C cable).',
    `Zero sequence: transformer ${model.transformer.vector}, LV star point solidly earthed; the HV delta blocks the upstream zero-sequence, so Z_0 = ${model.transformer.z0Factor} * Z_1T at the 22 kV nodes. No earth-fault current from the 60 kV network.`,
    'Single-phase fault is only shown where a zero-sequence path is modelled; it is withheld at the 60 kV busbar.',
    'Peak current i_p = kappa*sqrt(2)*Ik" with kappa = 1.02 + 0.98*exp(-3*R/X) (radial network, single source).',
  ];
}

/* ------------------------------------------------------------- protection */

/** IEC 60255-151 operating time for one relay at one primary current.
 *  Returns {t, element} or {t: null, reason}. */
export function relayTime(relay, iPrimary, opts = {}) {
  if (relay.inst && relay.inst.on && iPrimary >= relay.inst.is) {
    return { t: relay.inst.t, element: 'I>> definite time', multiple: iPrimary / relay.inst.is };
  }
  const multiple = iPrimary / relay.is;
  if (!(multiple > 1)) return { t: null, element: 'no operation', multiple, reason: 'below pickup' };
  const curve = CURVES[relay.curve] || CURVES.SI;
  const t = (relay.tms * curve.k) / (Math.pow(multiple, curve.alpha) - 1);
  return { t, element: `IEC ${relay.curve}`, multiple };
}

/** Current seen by a relay for a fault at a node, in primary amps on the
 *  relay's own side of the transformer. */
export function relayCurrent(model, relay, node) {
  const ik = node.ik3;
  if (relay.node === 'HV') return ik * (model.mv.un / model.hv.un);
  return ik;
}

export function loadCurrent(model, relay) {
  const tr = model.transformer;
  const totalLoad = model.feeders.reduce((s, f) => s + f.loadMVA, 0);
  if (relay.node === 'HV') return (tr.sn * 1000) / (SQRT3 * model.hv.un);
  if (relay.node === 'MV') return (Math.min(totalLoad, tr.sn) * 1000) / (SQRT3 * model.mv.un);
  const id = relay.node === 'FEEDER' ? model.fault.location : relay.node;
  const f = model.feeders.find((x) => x.id === id) || (relay.node === 'FEEDER' ? model.feeders[0] : null);
  return f ? (f.loadMVA * 1000) / (SQRT3 * model.mv.un) : 0;
}

/** Which relays see a fault at a node: R1 everywhere, R2 for MV-side faults,
 *  R3 only on its own feeder. */
export function relaysSeeing(model, node) {
  return model.relays.filter((r) => {
    if (r.node === 'HV') return true;
    if (node.level === 'HV') return false;
    if (r.node === 'MV') return true;
    // Feeder relay: only the feeder under study, downstream of its own CT.
    return r.node === 'FEEDER' && node.feeder === model.fault.location && node.km > 0;
  });
}

/** Full coordination study: one entry per fault location and per adjacent
 *  relay pair, plus the verdict. */
export function coordination(model, cases) {
  const margin = model.grading.margin;
  const pairs = [];
  const faults = [];
  // The feeder relay belongs to the feeder under study, so the grading table
  // covers the incomer, the transformer and that one feeder.
  const seenNodes = [...new Set(['HV', 'MV', model.fault.location, 'P'])];

  for (const id of seenNodes) {
    const node = cases.nodes.find((n) => n.id === id);
    if (!node) continue;
    const active = relaysSeeing(model, node);
    const rows = active.map((r) => {
      const i = relayCurrent(model, r, node);
      const trip = relayTime(r, i);
      return { relay: r.id, name: r.name, i, ...trip };
    });
    faults.push({ node: node.id, label: node.label, ik: node.ik3, rows });

    // Adjacent pairs, upstream first: R2 above R3, R1 above R2.
    const order = ['R3', 'R2', 'R1'];
    for (let k = 0; k + 1 < order.length; k++) {
      const down = rows.find((r) => r.relay === order[k]);
      const up = rows.find((r) => r.relay === order[k + 1]);
      if (!down || !up) continue;
      let status;
      let dt = null;
      if (down.t == null) {
        status = 'downstream relay does not pick up at this current';
      } else if (up.t == null) {
        status = 'upstream relay does not pick up at this current (no backup coverage here)';
      } else {
        dt = up.t - down.t;
        status = dt >= margin ? 'selective' : 'not selective';
      }
      pairs.push({
        fault: node.id, faultLabel: node.label, upstream: up.relay, downstream: down.relay,
        iDown: down.i, tDown: down.t, iUp: up.i, tUp: up.t, dt, status,
        ok: status === 'selective',
      });
    }
  }

  const graded = pairs.filter((p) => p.dt != null);
  const worst = graded.length ? graded.reduce((a, b) => (a.dt <= b.dt ? a : b)) : null;
  const failures = pairs.filter((p) => p.status === 'not selective');

  const pickup = model.relays.map((r) => {
    const il = loadCurrent(model, r);
    const ratio = r.is / il;
    return { relay: r.id, load: il, is: r.is, ratio, ok: ratio >= model.grading.overloadFactor };
  });

  return {
    faults, pairs, worst, pickup,
    margin,
    verdict: failures.length === 0,
    failures,
    blind: pairs.filter((p) => p.status && p.status.startsWith('upstream relay does not pick up')),
  };
}

/* ------------------------------------------------------------ whole study */

export function study(model) {
  const max = solve(model, 'max');
  const min = solve(model, 'min');
  const coord = coordination(model, max);
  const gap = max.nodes.map((n) => {
    const m = min.nodes.find((x) => x.id === n.id);
    return {
      id: n.id, label: n.label,
      ikMax: n.ik3, ikMin: m ? m.ik3 : null,
      drop: m ? (1 - m.ik3 / n.ik3) * 100 : null,
    };
  });
  return { max, min, coord, gap };
}

/* ------------------------------------------------- comparable summary */

const pick = (n) => ({
  ik3: n.ik3, ik2: n.ik2, ik1: n.ik1, kappa: n.kappa, rx: n.rx, ip: n.ip, sk: n.sk,
});

/** Everything the independent Python reference recomputes, in one object. */
export function summary(model) {
  const max = solve(model, 'max');
  const min = solve(model, 'min');
  const coord = coordination(model, max);
  const byId = (s) => Object.fromEntries(s.nodes.map((n) => [n.id, pick(n)]));
  return {
    kT: max.tr.kT,
    nodesMax: byId(max),
    nodesMin: byId(min),
    pairs: coord.pairs.map((p) => ({
      fault: p.fault, upstream: p.upstream, downstream: p.downstream,
      iDown: p.iDown, tDown: p.tDown, iUp: p.iUp, tUp: p.tUp, dt: p.dt, status: p.status,
    })),
    verdict: coord.verdict,
  };
}

/* ---------------------------------------------------------------- presets */

const withOverrides = (fn) => { const m = clone(DEFAULT_MODEL); fn(m); return m; };

export const PRESETS = {
  base: {
    label: 'Base case',
    model: () => clone(DEFAULT_MODEL),
  },
  weak: {
    label: 'Weak 60 kV source (800 MVA), 40 km feeder',
    model: () => withOverrides((m) => {
      m.hv.sk = 800;
      m.feeders[2].length = 40;
      m.fault.location = 'F3';
      m.fault.km = 8;
    }),
  },
  bad: {
    label: 'Bad settings (TMS swapped between R2 and R3)',
    model: () => withOverrides((m) => {
      m.relays[1].tms = 0.08;   // transformer relay too fast
      m.relays[2].tms = 0.30;   // feeder relay too slow
      m.fault.km = 6;
    }),
  },
};
