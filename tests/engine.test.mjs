// node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MODEL, PRESETS, clone, solve, study, summary, relayTime,
  transformerImpedance, sourceImpedance, faultCurrents,
} from '../src/engine.js';

const close = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

test('hand calculation, 60 kV busbar', () => {
  // Z_Q = 1.1 * 60^2 / 2500 = 1.584 ohm ; X = 1.584 / sqrt(1+0.1^2)
  const { zq } = sourceImpedance(DEFAULT_MODEL.hv);
  assert.ok(close(zq, 1.584, 1e-12));
  // I"k3 = 1.1 * 60000 / (sqrt(3) * 1.584) = 24 056.3 A
  const r = solve(DEFAULT_MODEL, 'max');
  const hv = r.nodes.find((n) => n.id === 'HV');
  assert.ok(close(hv.ik3, 24056.3, 1e-5));
  // I"k2 = sqrt(3)/2 * I"k3 = 20 833.3 A
  assert.ok(close(hv.ik2, 20833.3, 1e-5));
  // no zero-sequence path at 60 kV: single-phase is withheld
  assert.equal(hv.ik1, null);
});

test('hand calculation, transformer correction factor K_T', () => {
  // base = 22^2/40 = 12.1 ohm ; Z_T = 0.12*12.1 = 1.452 ohm
  // R_T = 0.18*22^2/40^2 = 0.05445 ohm ; X_T = sqrt(Z_T^2-R_T^2) = 1.45098 ohm
  // x_T = 1.45098/12.1 = 0.119915 ; K_T = 0.95*1.1/(1+0.6*0.119915) = 0.974861
  const t = transformerImpedance(DEFAULT_MODEL.transformer, 1.1);
  assert.ok(close(t.zt, 1.452, 1e-12));
  assert.ok(close(t.rt, 0.05445, 1e-12));
  assert.ok(close(t.xt, 1.45098, 1e-5));
  assert.ok(close(t.xTpu, 0.119915, 1e-5));
  assert.ok(close(t.kT, 0.974861, 1e-5));
});

test('hand calculation, 22 kV busbar', () => {
  // Z_TK = 0.974861*(0.05445+j1.45098) = 0.053081+j1.414499
  // Z_Q at 22 kV = 1.584*(22/60)^2 = 0.212960 -> 0.021190+j0.211900
  // sum = 0.074271+j1.626399, |Z| = 1.628094
  // I"k3 = 1.1*22000/(sqrt(3)*1.628094) = 8 581.7 A
  const r = solve(DEFAULT_MODEL, 'max');
  const mv = r.nodes.find((n) => n.id === 'MV');
  assert.ok(close(mv.ik3, 8581.7, 1e-4));
  assert.ok(close(mv.sk, 327.01, 1e-4));   // sqrt(3)*22*8.5817 kA = 327.0 MVA
});

test('line-to-line current is sqrt(3)/2 of the three-phase current', () => {
  const r = solve(DEFAULT_MODEL, 'max');
  for (const n of r.nodes) {
    if (n.ik1 == null) continue;
    assert.ok(close(n.ik2 / n.ik3, Math.sqrt(3) / 2, 1e-12));
  }
});

test('single-phase current uses 2*Z1 + Z0', () => {
  const r = solve(DEFAULT_MODEL, 'max');
  const mv = r.nodes.find((n) => n.id === 'MV');
  const expected = (Math.sqrt(3) * 1.1 * 22000)
    / Math.hypot(2 * mv.Z1.r + mv.Z0.r, 2 * mv.Z1.x + mv.Z0.x);
  assert.ok(close(mv.ik1, expected, 1e-12));
});

test('fault current falls along the feeder and with c_min', () => {
  const max = solve(DEFAULT_MODEL, 'max');
  const min = solve(DEFAULT_MODEL, 'min');
  const bus = max.nodes.find((n) => n.id === 'MV').ik3;
  const end = max.nodes.find((n) => n.id === 'F3').ik3;
  assert.ok(bus > end);
  const endMin = min.nodes.find((n) => n.id === 'F3').ik3;
  assert.ok(endMin < end);
  // the minimum-current case also corrects cable resistance to 90 C
  const f2max = max.nodes.find((n) => n.id === 'F2').ik3;
  const f2min = min.nodes.find((n) => n.id === 'F2').ik3;
  assert.ok(f2min / f2max < 0.95);
});

test('IEC 60255-151 operating times match the published worked example', () => {
  // ieccalculators.com, IDMT relay curves: Is = 400 A, TMS = 0.2, I = 4000 A
  const relay = { id: 'X', is: 400, curve: 'SI', tms: 0.2, inst: { on: false } };
  assert.ok(close(relayTime(relay, 4000).t, 0.5941, 1e-3));
  assert.ok(close(relayTime({ ...relay, curve: 'VI' }, 4000).t, 0.3, 1e-3));
  assert.ok(close(relayTime({ ...relay, curve: 'EI' }, 4000).t, 0.1616, 1e-2));
});

test('a relay below pickup does not operate', () => {
  const relay = { id: 'X', is: 400, curve: 'SI', tms: 0.2, inst: { on: false } };
  assert.equal(relayTime(relay, 380).t, null);
});

test('definite-time high set overrides the curve', () => {
  const relay = { id: 'X', is: 400, curve: 'SI', tms: 0.2, inst: { on: true, is: 5000, t: 0.05 } };
  assert.equal(relayTime(relay, 6000).t, 0.05);
  assert.ok(relayTime(relay, 4000).t > 0.05);
});

test('base case is selective and the bad preset is not', () => {
  const base = study(DEFAULT_MODEL);
  assert.equal(base.coord.verdict, true);
  assert.ok(base.coord.pairs.every((p) => p.status !== 'not selective'));
  const bad = study(PRESETS.bad.model());
  assert.equal(bad.coord.verdict, false);
  assert.ok(bad.coord.failures.some((p) => p.dt < 0));   // upstream trips first
});

test('grading margin drives the verdict', () => {
  const m = clone(DEFAULT_MODEL);
  m.grading.margin = 30;
  assert.equal(study(m).coord.verdict, false);
  m.grading.margin = 0.3;
  assert.equal(study(m).coord.verdict, true);
});

test('every displayed value is finite and every MV node has three currents', () => {
  const s = summary(DEFAULT_MODEL);
  for (const [id, n] of Object.entries(s.nodesMax)) {
    for (const k of ['ik3', 'ik2', 'kappa', 'rx', 'ip', 'sk']) {
      assert.ok(Number.isFinite(n[k]), `${id}.${k}`);
    }
    if (id !== 'HV') assert.ok(n.ik1 > 0);
  }
});

test('peak current uses kappa = 1.02 + 0.98 exp(-3 R/X)', () => {
  const f = faultCurrents(22, { r: 0.1, x: 1 }, { r: 0.1, x: 1 }, 1.1);
  const kappa = 1.02 + 0.98 * Math.exp(-3 * 0.1);
  assert.ok(close(f.kappa, kappa, 1e-12));
  assert.ok(close(f.ip, kappa * Math.SQRT2 * f.ik3, 1e-12));
});
