/* UI layer: reads the model, calls the engine, renders the diagram, the
 * tables, the time-current chart and the calculation note. No framework. */

import {
  DEFAULT_MODEL, PRESETS, CURVES, SQRT3, clone, study,
  relayTime, relayCurrent, relaysSeeing, loadCurrent,
} from './engine.js';

/* ------------------------------------------------------------- utilities */

const $ = (s) => document.querySelector(s);
const nf = (v, d = 2) => {
  const x = typeof v === 'string' ? Number(v) : v;
  return (x == null || !Number.isFinite(x))
    ? '—'
    : new Intl.NumberFormat('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d }).format(x);
};

const amp = (a) => (a == null ? '—' : a >= 1000 ? `${nf(a / 1000, 2)} kA` : `${nf(a, 0)} A`);
const ampAxis = (a) => (a >= 1000 ? `${nf(a / 1000, a >= 10000 ? 0 : 1)}k` : `${nf(a, 0)}`);
const ohm = (v, d = 4) => `${nf(v, d)} Ω`;
const sec = (t) => (t == null ? '—' : t >= 10 ? `${nf(t, 1)} s` : t >= 1 ? `${nf(t, 2)} s` : `${nf(t, 3)} s`);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const state = { model: clone(DEFAULT_MODEL), preset: 'base', tab: 'results' };

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return n;
};

const selectedNodeId = () => (['HV', 'MV'].includes(state.model.fault.location) ? state.model.fault.location : 'P');
const selectedFeeder = () => state.model.feeders.find((f) => f.id === state.model.fault.location) || null;

/* ------------------------------------------------------------------ panel */

function numField(obj, key, label, opts = {}) {
  const { step = 1, min = 0, unit = '' } = opts;
  const input = el('input', { type: 'number', value: obj[key], step, min, inputmode: 'decimal' });
  input.addEventListener('input', () => {
    const v = parseFloat(input.value);
    if (Number.isFinite(v)) { obj[key] = v; render(); }
  });
  return el('div', { class: 'f' },
    el('label', {}, label, unit ? el('span', { class: 'unit' }, ` ${unit}`) : null),
    input);
}

function selectField(obj, key, label, options, onChange) {
  const sel = el('select', {});
  for (const [value, text] of options) {
    const o = el('option', { value }, text);
    if (String(obj[key]) === String(value)) o.setAttribute('selected', 'selected');
    sel.append(o);
  }
  sel.addEventListener('change', () => { obj[key] = sel.value; onChange ? onChange() : render(); });
  return el('div', { class: 'f' }, el('label', {}, label), sel);
}

function buildPanel() {
  const m = state.model;
  const panel = $('#panel');
  panel.textContent = '';

  /* network */
  panel.append(el('h2', {}, 'Network'));
  panel.append(el('div', { class: 'grp' },
    el('h3', {}, '60 kV source', el('small', {}, 'Z_Q = c_Q·Un²/Sk″')),
    numField(m.hv, 'un', 'Nominal voltage', { unit: 'kV', step: 1 }),
    numField(m.hv, 'sk', 'Short-circuit power Sk″', { unit: 'MVA', step: 100 }),
    numField(m.hv, 'rx', 'R/X of the source', { step: 0.01 }),
    numField(m.hv, 'cQ', 'c_Q for Z_Q', { step: 0.01 })));

  /* transformer */
  panel.append(el('div', { class: 'grp' },
    el('h3', {}, 'Transformer T1', el('small', {}, 'Dyn11')),
    numField(m.transformer, 'sn', 'Rated power', { unit: 'MVA', step: 1 }),
    numField(m.transformer, 'uk', 'Short-circuit voltage uk', { unit: '%', step: 0.5 }),
    numField(m.transformer, 'pkr', 'Load loss Pkr', { unit: 'MW', step: 0.01 }),
    numField(m.transformer, 'z0Factor', 'Z0 / Z1 of the transformer', { step: 0.05 }),
    numField(m.mv, 'un', 'MV nominal voltage', { unit: 'kV', step: 1 })));

  /* fault */
  panel.append(el('h2', {}, 'Fault under study'));
  const locOptions = [
    ['HV', '60 kV incoming busbar'],
    ['MV', '22 kV busbar (T1 secondary)'],
    ...m.feeders.map((f) => [f.id, `${f.name} — along the feeder`]),
  ];
  const faultGrp = el('div', { class: 'grp' },
    el('h3', {}, 'Fault location'),
    selectField(m.fault, 'location', 'Location', locOptions, () => { buildPanel(); render(); }),
    selectField(m.fault, 'type', 'Fault type', [['3ph', 'Three-phase'], ['2ph', 'Two-phase'], ['1ph', 'Single-phase to earth']]),
  );
  const fdr = selectedFeeder();
  if (fdr) {
    const km = Math.min(m.fault.km, fdr.length);
    const out = el('output', { class: 'rv' });
    const range = el('input', { type: 'range', min: 0, max: fdr.length, step: 0.1, value: km });
    const paint = () => {
      out.textContent = '';
      out.append(el('span', {}, `0 km`), el('span', {}, `${nf(range.value, 1)} km of ${fdr.length} km`), el('span', {}, `${fdr.length} km`));
    };
    paint();
    range.addEventListener('input', () => {
      m.fault.km = parseFloat(range.value);
      paint();
      render();
    });
    faultGrp.append(el('div', { class: 'range' }, range, out));
  }
  panel.append(faultGrp);

  /* feeders */
  panel.append(el('h2', {}, 'MV feeders'));
  for (const f of m.feeders) {
    panel.append(el('div', { class: 'grp' },
      el('h3', {}, f.name, el('small', {}, f.kind)),
      numField(f, 'length', 'Length', { unit: 'km', step: 0.5 }),
      numField(f, 'r1', "R' positive sequence", { unit: 'Ω/km', step: 0.01 }),
      numField(f, 'x1', "X' positive sequence", { unit: 'Ω/km', step: 0.01 }),
      numField(f, 'r0', "R' zero sequence", { unit: 'Ω/km', step: 0.01 }),
      numField(f, 'x0', "X' zero sequence", { unit: 'Ω/km', step: 0.01 }),
      numField(f, 'loadMVA', 'Load', { unit: 'MVA', step: 0.5 })));
  }

  /* relays */
  panel.append(el('h2', {}, 'Protection settings'));
  for (const r of m.relays) {
    panel.append(el('div', { class: 'grp' },
      el('h3', {}, `${r.id} — ${r.name}`, el('small', {}, r.node === 'HV' ? '60 kV' : r.node === 'MV' ? '22 kV' : 'feeder')),
      numField(r, 'is', 'Current setting Is', { unit: 'A', step: 10 }),
      numField(r, 'tms', 'Time multiplier TMS', { step: 0.01 }),
      selectField(r, 'curve', 'Curve', Object.entries(CURVES).map(([k, c]) => [k, `${k} — ${c.name}`])),
      numField(r, 'ct', 'CT ratio (primary)', { unit: 'A', step: 50 }),
      el('div', { class: 'f' },
        el('label', {}, 'High set I>> (0 = off)'),
        (() => {
          const i = el('input', { type: 'number', value: r.inst.on ? r.inst.is : 0, step: 500, min: 0 });
          i.addEventListener('input', () => {
            const v = parseFloat(i.value);
            if (!Number.isFinite(v)) return;
            r.inst.on = v > 0;
            r.inst.is = v > 0 ? v : r.inst.is;
            render();
          });
          return i;
        })()),
      el('div', { class: 'f' },
        el('label', {}, 'High set time t>>'),
        (() => {
          const i = el('input', { type: 'number', value: r.inst.t, step: 0.01, min: 0 });
          i.addEventListener('input', () => {
            const v = parseFloat(i.value);
            if (Number.isFinite(v)) { r.inst.t = v; render(); }
          });
          return i;
        })())));
  }

  panel.append(el('h2', {}, 'Grading'));
  panel.append(el('div', { class: 'grp' },
    numField(m.grading, 'margin', 'Required margin Δt', { unit: 's', step: 0.05 }),
    numField(m.grading, 'overloadFactor', 'Min. Is / load current', { step: 0.1 })));
}

/* ------------------------------------------------------------------- kpis */

function renderKpis(s) {
  const node = s.max.nodes.find((n) => n.id === selectedNodeId()) || s.max.nodes[1];
  const worst = s.coord.worst;
  const kpis = [
    ['Ik″3 — 60 kV busbar', amp(s.max.nodes[0].ik3), `Sk″ = ${nf(s.max.nodes[0].sk, 0)} MVA`],
    ['Ik″3 — 22 kV busbar', amp(s.max.nodes[1].ik3), `Sk″ = ${nf(s.max.nodes[1].sk, 0)} MVA`],
    ['Ik″3 — selected fault', amp(node.ik3), node.label],
    ['Peak ip at the fault', amp(node.ip), `κ = ${nf(node.kappa, 3)}`],
    ['Selectivity', s.coord.verdict ? 'Ensured' : 'NOT ensured',
      worst ? `worst Δt = ${sec(worst.dt)} (min ${nf(s.coord.margin, 2)} s)` : 'no graded pair'],
    ['Relays grading', `${s.coord.pairs.filter((p) => p.status === 'selective').length}/${s.coord.pairs.length}`,
      'pairs selective at the maximum-current case'],
  ];
  const box = $('#kpis');
  box.textContent = '';
  for (const [k, v, sub] of kpis) {
    box.append(el('div', { class: `kpi${k === 'Selectivity' && !s.coord.verdict ? ' hot' : ''}` },
      el('div', { class: 'k' }, k), el('div', { class: 'v' }, v), el('div', { class: 's' }, sub)));
  }
}

/* ---------------------------------------------------------------- diagram */

const C = { live: '#3fc4e8', fault: '#f05a5a', dead: '#3d4c5b', txt: '#dbe6f0', dim: '#8ba0b4', dim2: '#61788d', amber: '#f0a92b', green: '#37c98a' };

function renderDiagram(s) {
  const m = state.model;
  const nodeId = selectedNodeId();
  const node = s.max.nodes.find((n) => n.id === nodeId);
  const rows = relaysSeeing(m, node).map((r) => {
    const i = relayCurrent(m, r, node);
    return { relay: r.id, i, ...relayTime(r, i) };
  });
  const tripping = rows.filter((r) => r.t != null).sort((a, b) => a.t - b.t)[0] || null;
  const breakerOf = (id) => (id === 'R1' ? 'incomer' : id === 'R2' ? 'q2' : `fb${m.feeders.findIndex((f) => f.id === m.fault.location)}`);
  const tripped = tripping ? breakerOf(tripping.relay) : null;

  const W = 780, H = 562;
  const XHV = 148, YB = 150, XT = 300, YMV = 262;
  const fx = [240, 420, 600];
  const yTop = 316, yEnd = 442;

  /* segments that lose voltage after the trip */
  const dead = new Set();
  if (tripped === 'incomer') ['hvb', 'q1line', 'q1', 't1', 'q2line', 'q2', 'mvb'].forEach((x) => dead.add(x));
  if (tripped === 'incomer' || tripped === 'q2') m.feeders.forEach((f, i) => ['fu' + i, 'fb' + i, 'fd' + i, 'fabove' + i].forEach((x) => dead.add(x)));
  if (tripped && tripped.startsWith('fb')) {
    const i = Number(tripped.slice(2));
    dead.add('fd' + i);
    dead.add('fbelow' + i);
  }

  /* segments carrying the fault current */
  const route = new Set(['src', 'incomer', 'hvb']);
  if (node.level !== 'HV') ['q1line', 'q1', 't1', 'q2line', 'q2', 'mvb'].forEach((x) => route.add(x));
  let faultPos = { x: XHV, y: 198 };
  if (nodeId === 'MV') faultPos = { x: 700, y: YMV };
  if (node.level !== 'HV' && node.feeder) {
    const i = m.feeders.findIndex((f) => f.id === node.feeder);
    const f = m.feeders[i];
    const yf = yTop + (Math.min(node.km, f.length) / f.length) * (yEnd - yTop);
    route.add('fu' + i); route.add('fb' + i);
    route.add(node.km >= f.length ? 'fd' + i : 'fabove' + i);
    faultPos = { x: fx[i], y: yf };
  }

  const cls = (id) => (route.has(id) ? 'fault' : dead.has(id) ? 'dead' : 'live');
  const stroke = (id) => C[cls(id)];
  const w = (id) => (cls(id) === 'fault' ? 3.4 : 2.4);
  const seg = (id, d) => `<path d="${d}" fill="none" stroke="${stroke(id)}" stroke-width="${w(id)}" stroke-linecap="round"/>`;

  const breakerV = (id, x, y) => {
    const open = tripped === id;
    const col = open ? C.fault : stroke(id);
    return `<rect x="${x - 12}" y="${y - 14}" width="24" height="28" rx="3" fill="#0a1119" stroke="${col}" stroke-width="1.4"/>`
      + (open
        ? `<line x1="${x}" y1="${y + 11}" x2="${x + 9}" y2="${y - 11}" stroke="${col}" stroke-width="2.4"/>`
        : `<line x1="${x}" y1="${y - 11}" x2="${x}" y2="${y + 11}" stroke="${col}" stroke-width="2.4"/>`)
      + (open ? `<text x="${x + 16}" y="${y - 6}" fill="${C.fault}" font-size="10" font-weight="700">TRIP</text>` : '');
  };
  const breakerH = (id, x, y) => {
    const open = tripped === id;
    const col = open ? C.fault : stroke(id);
    return `<rect x="${x - 14}" y="${y - 12}" width="28" height="24" rx="3" fill="#0a1119" stroke="${col}" stroke-width="1.4"/>`
      + (open
        ? `<line x1="${x - 11}" y1="${y}" x2="${x + 11}" y2="${y - 9}" stroke="${col}" stroke-width="2.4"/>`
        : `<line x1="${x - 11}" y1="${y}" x2="${x + 11}" y2="${y}" stroke="${col}" stroke-width="2.4"/>`)
      + (open ? `<text x="${x}" y="${y + 28}" fill="${C.fault}" font-size="10" font-weight="700" text-anchor="middle">TRIP</text>` : '');
  };

  const relayBox = (id, x, y, label) => {
    const r = m.relays.find((q) => q.id === id);
    const t = rows.find((q) => q.relay === id);
    const active = !!t && t.t != null;
    const col = active ? C.amber : C.dim2;
    return `<g><rect x="${x}" y="${y}" width="94" height="48" rx="5" fill="#0d1620" stroke="${col}" stroke-width="1.2"/>`
      + `<text x="${x + 8}" y="${y + 15}" fill="${col}" font-size="10.5" font-weight="700">${id} · ${label}</text>`
      + `<text x="${x + 8}" y="${y + 29}" fill="${C.dim}" font-size="9.5">Is ${r.is} A · ${r.curve}</text>`
      + `<text x="${x + 8}" y="${y + 41}" fill="${C.dim}" font-size="9.5">TMS ${nf(r.tms, 2)}</text></g>`;
  };

  const feedersSvg = m.feeders.map((f, i) => {
    const x = fx[i];
    const endIk = s.max.nodes.find((n) => n.id === f.id);
    const isSel = node.feeder === f.id && node.km != null;
    const yf = isSel ? yTop + (Math.min(node.km, f.length) / f.length) * (yEnd - yTop) : null;
    const above = yf != null ? yf : yEnd;
    const label = isSel && nodeId === 'P' ? relayBox('R3', x - 110, yTop - 16, 'feeder') : '';
    return `<g>`
      + seg('fu' + i, `M${x} ${YMV} L${x} ${yTop - 14}`)
      + breakerV('fb' + i, x, yTop)
      + seg('fabove' + i, `M${x} ${yTop + 14} L${x} ${above}`)
      + (yf != null ? seg('fbelow' + i, `M${x} ${yf} L${x} ${yEnd}`) : '')
      + `<polygon points="${x - 6},${yEnd + 2} ${x + 6},${yEnd + 2} ${x},${yEnd + 12}" fill="${stroke(yf != null ? 'fbelow' + i : 'fd' + i)}"/>`
      + `<text x="${x}" y="${yEnd + 30}" fill="${C.txt}" font-size="11" text-anchor="middle">${esc(f.name)} · ${f.length} km</text>`
      + `<text x="${x}" y="${yEnd + 44}" fill="${C.dim}" font-size="10" text-anchor="middle">Ik″3 end = ${amp(endIk.ik3)}</text>`
      + label
      + `</g>`;
  }).join('');

  const faultMarker = `
    <g>
      <circle cx="${faultPos.x}" cy="${faultPos.y}" r="9" fill="none" stroke="${C.fault}" stroke-width="1.6"/>
      <circle cx="${faultPos.x}" cy="${faultPos.y}" r="3.2" fill="${C.fault}"/>
      <text x="${faultPos.x + 14}" y="${faultPos.y - 6}" fill="${C.fault}" font-size="10.5" font-weight="700">${m.fault.type === '1ph' ? 'Ik″1' : m.fault.type === '2ph' ? 'Ik″2' : 'Ik″3'} = ${amp(node.ik3)}</text>
      <text x="${faultPos.x + 14}" y="${faultPos.y + 7}" fill="${C.dim}" font-size="10">${node.km != null ? `${nf(node.km, 1)} km from the busbar` : 'at the busbar'}</text>
    </g>`;

  const svg = `<svg class="diagram" viewBox="0 0 ${W} ${H}" role="img"
    aria-label="Single-line diagram of the 60/22 kV substation with the fault current path">
    <text x="8" y="24" fill="${C.dim2}" font-size="10.5">60 kV</text>
    <text x="8" y="${YMV - 34}" fill="${C.dim2}" font-size="10.5">22 kV</text>

    <circle cx="46" cy="${YB}" r="15" fill="none" stroke="${C.live}" stroke-width="2"/>
    <text x="46" y="${YB + 5}" fill="${C.live}" font-size="13" text-anchor="middle">~</text>
    <text x="46" y="${YB + 34}" fill="${C.dim}" font-size="9.5" text-anchor="middle">Sk″ ${nf(m.hv.sk, 0)} MVA</text>
    <text x="46" y="${YB + 46}" fill="${C.dim2}" font-size="9.5" text-anchor="middle">R/X ${nf(m.hv.rx, 2)}</text>

    ${seg('src', `M61 ${YB} L94 ${YB}`)}
    ${breakerH('incomer', 108, YB)}
    ${seg('src', `M122 ${YB} L${XHV} ${YB}`)}
    ${seg('hvb', `M${XHV} 82 L${XHV} 224`)}
    ${relayBox('R1', 26, 80, 'incomer')}
    ${seg('q1line', `M${XHV} ${YB} L222 ${YB}`)}
    ${breakerH('q1', 236, YB)}
    ${seg('q1line', `M250 ${YB} L${XT} ${YB}`)}
    ${seg('t1', `M${XT} ${YB} L${XT} 156`)}
    <circle cx="${XT}" cy="172" r="15" fill="none" stroke="${stroke('t1')}" stroke-width="2"/>
    <circle cx="${XT}" cy="206" r="15" fill="none" stroke="${stroke('t1')}" stroke-width="2"/>
    ${seg('t1', `M${XT} 221 L${XT} 232`)}
    <text x="${XT + 24}" y="160" fill="${C.txt}" font-size="11.5">T1 · ${m.transformer.sn} MVA · ${m.hv.un}/${m.mv.un} kV · ${m.transformer.vector}</text>
    <text x="${XT + 24}" y="174" fill="${C.dim}" font-size="10">uk = ${m.transformer.uk} %, Pkr = ${m.transformer.pkr} MW</text>
    <text x="${XT + 24}" y="188" fill="${C.dim2}" font-size="10">K_T = ${nf(s.max.tr.kT, 4)} · Z_TK = ${nf(Math.hypot(s.max.tr.ztk.r, s.max.tr.ztk.x), 4)} Ω</text>
    ${breakerV('q2', XT, 244)}
    ${relayBox('R2', XT + 24, 200, '22 kV')}
    ${seg('q2line', `M${XT} 258 L${XT} ${YMV}`)}
    ${seg('mvb', `M176 ${YMV} L700 ${YMV}`)}
    <text x="700" y="${YMV - 12}" fill="${C.dim2}" font-size="10" text-anchor="end">22 kV busbar · Ik″3 = ${amp(s.max.nodes[1].ik3)}</text>
    <text x="${XHV + 10}" y="76" fill="${C.dim2}" font-size="10">60 kV busbar · Ik″3 = ${amp(s.max.nodes[0].ik3)}</text>
    ${feedersSvg}
    ${faultMarker}
    <g transform="translate(16,${H - 44})">
      <rect x="0" y="0" width="748" height="40" rx="6" fill="#0b131b" stroke="#1d2b38"/>
      <line x1="14" y1="20" x2="40" y2="20" stroke="${C.live}" stroke-width="3"/>
      <text x="46" y="24" fill="${C.dim}" font-size="10.5">energised</text>
      <line x1="126" y1="20" x2="152" y2="20" stroke="${C.fault}" stroke-width="3"/>
      <text x="158" y="24" fill="${C.dim}" font-size="10.5">fault current path</text>
      <line x1="292" y1="20" x2="318" y2="20" stroke="${C.dead}" stroke-width="3"/>
      <text x="324" y="24" fill="${C.dim}" font-size="10.5">de-energised after the trip</text>
      <text x="732" y="24" fill="${tripping ? C.amber : C.dim}" font-size="10.5" font-weight="600" text-anchor="end">${tripping ? `${tripping.relay} trips in ${sec(tripping.t)}` : 'no relay operates'}</text>
    </g>
  </svg>`;
  $('#diagram').innerHTML = svg;
}

/* ---------------------------------------------------------------- results */

function renderResults(s) {
  const nodeId = selectedNodeId();
  $('#results-sub').textContent =
    `Maximum-current case (c_max = ${s.max.cHV}), bolted faults. Z1 is the positive-sequence impedance seen at the fault. Single-phase is only shown where a zero-sequence path is modelled.`;
  const rows = s.max.nodes.map((n) => {
    const mn = s.min.nodes.find((x) => x.id === n.id);
    return `<tr class="${n.id === nodeId ? 'sel' : ''}">
      <td class="l">${esc(n.label)}</td>
      <td>${amp(n.ik3)}</td><td>${amp(n.ik2)}</td><td>${n.ik1 == null ? '<span class="muted">not modelled</span>' : amp(n.ik1)}</td>
      <td>${amp(n.ip)}</td><td>${nf(n.sk, 0)}</td><td>${ohm(Math.hypot(n.Z1.r, n.Z1.x))}</td>
      <td>${nf(n.rx, 3)}</td><td>${amp(mn.ik3)}</td>
    </tr>`;
  }).join('');
  $('#results-table').innerHTML = `<table>
    <thead><tr><th>Node</th><th>Ik″3</th><th>Ik″2</th><th>Ik″1</th><th>ip</th><th>Sk″ (MVA)</th><th>|Z1|</th><th>R/X</th><th>Ik″3 at c_min</th></tr></thead>
    <tbody>${rows}</tbody></table>`;

  const gap = s.gap.map((g) => `<tr>
      <td class="l">${esc(g.label)}</td>
      <td>${amp(g.ikMax)}</td><td>${amp(g.ikMin)}</td>
      <td>${nf(g.drop, 1)} %</td>
      <td>${nf((g.ikMax - g.ikMin) / 1000, 2)} kA</td>
    </tr>`).join('');
  $('#gap-table').innerHTML = `<table>
    <thead><tr><th>Node</th><th>Ik″3 at c_max</th><th>Ik″3 at c_min</th><th>drop</th><th>difference</th></tr></thead>
    <tbody>${gap}</tbody></table>`;
}

/* ------------------------------------------------------------- protection */

function renderProtection(s) {
  const m = state.model;
  const nodeId = selectedNodeId();
  const node = s.max.nodes.find((n) => n.id === nodeId);
  const nodeMin = s.min.nodes.find((n) => n.id === nodeId);
  const active = relaysSeeing(m, node);

  const banner = $('#verdict');
  const worst = s.coord.worst;
  const worstFail = s.coord.failures.filter((p) => p.dt != null).sort((a, b) => a.dt - b.dt)[0] || s.coord.failures[0];
  banner.innerHTML = s.coord.verdict
    ? `<div class="verdict ok"><b>Selectivity ensured.</b> Every graded pair keeps at least ${nf(s.coord.margin, 2)} s between the upstream and the downstream relay${worst ? `; the tightest is ${worst.downstream}→${worst.upstream} at ${esc(worst.faultLabel)} with Δt = ${sec(worst.dt)}` : ''}.</div>`
    : `<div class="verdict bad"><b>Selectivity NOT ensured.</b> ${s.coord.failures.length} pair${s.coord.failures.length > 1 ? 's' : ''} below the ${nf(s.coord.margin, 2)} s margin${worstFail ? `; the worst is ${worstFail.downstream}→${worstFail.upstream} at ${esc(worstFail.faultLabel)} with Δt = ${sec(worstFail.dt)}` : ''}.</div>`;

  const relayRows = m.relays.map((r) => {
    const i = relayCurrent(m, r, node);
    const trip = relayTime(r, i);
    const iMin = relayCurrent(m, r, nodeMin);
    const load = loadCurrent(m, r);
    const seen = active.some((a) => a.id === r.id);
    return `<tr class="${seen ? '' : 'muted'}">
      <td class="l">${r.id} — ${esc(r.name)}</td>
      <td>${r.ct}</td><td>${nf(r.is, 0)}</td><td>${nf(load, 0)}</td><td>${nf(r.is / load, 2)}</td>
      <td>${r.curve}</td><td>${nf(r.tms, 2)}</td>
      <td>${seen ? amp(i) : '—'}</td>
      <td>${seen ? nf(i / r.is, 2) : '—'}</td>
      <td>${seen ? sec(trip.t) : '<span class="muted">outside</span>'}</td>
      <td>${seen ? amp(iMin) : '—'}</td>
      <td>${seen ? nf(iMin / r.is, 2) : '—'}</td>
    </tr>`;
  }).join('');
  $('#relay-table').innerHTML = `<table>
    <thead><tr><th>Relay</th><th>CT</th><th>Is (A)</th><th>load (A)</th><th>Is/load</th><th>curve</th><th>TMS</th>
      <th>I at fault</th><th>I/Is</th><th>t</th><th>I at c_min</th><th>I/Is min</th></tr></thead>
    <tbody>${relayRows}</tbody></table>
    <p class="sub" style="margin:10px 0 0">Operating times from t = TMS·k/((I/Is)^α − 1), IEC 60255-151 Table A.1. Rows in grey do not see the selected fault.</p>`;

  $('#pairs-sub').textContent =
    `For each fault location, the upstream relay must arrive at least ${nf(s.coord.margin, 2)} s after the downstream one. The feeder relay is graded on the feeder under study.`;
  const pairRows = s.coord.pairs.map((p) => {
    const ok = p.status === 'selective';
    const cls = p.status === 'not selective' ? 'bad' : ok ? 'ok' : 'warn';
    return `<tr>
      <td class="l">${esc(p.faultLabel)}</td>
      <td>${p.downstream} → ${p.upstream}</td>
      <td>${amp(p.iDown)}</td><td>${sec(p.tDown)}</td>
      <td>${amp(p.iUp)}</td><td>${sec(p.tUp)}</td>
      <td>${p.dt == null ? '—' : sec(p.dt)}</td>
      <td><span class="pill ${cls}">${esc(p.status)}</span></td>
    </tr>`;
  }).join('');
  $('#pairs-table').innerHTML = `<table>
    <thead><tr><th>Fault</th><th>pair</th><th>I downstream</th><th>t downstream</th><th>I upstream</th><th>t upstream</th><th>Δt</th><th>verdict</th></tr></thead>
    <tbody>${pairRows}</tbody></table>`;

  const pickupRows = s.coord.pickup.map((p) => `<tr>
      <td class="l">${p.relay}</td><td>${nf(p.load, 0)}</td><td>${nf(p.is, 0)}</td><td>${nf(p.ratio, 2)}</td>
      <td><span class="pill ${p.ok ? 'ok' : 'warn'}">${p.ok ? 'above load' : 'close to load'}</span></td></tr>`).join('');
  $('#relay-table').innerHTML += `<h3 style="margin-top:16px">Pickup against load current</h3>
    <p class="sub">The setting must stay above the load current, otherwise the relay trips on load. Checked against ${nf(m.grading.overloadFactor, 1)} × load.</p>
    <table><thead><tr><th>Relay</th><th>load (A)</th><th>Is (A)</th><th>Is/load</th><th></th></tr></thead><tbody>${pickupRows}</tbody></table>`;

  renderTcc(s, node, active);
}

/* -------------------------------------------------------------------- tcc */

function renderTcc(s, node, active) {
  const m = state.model;
  const W = 760, H = 400, L = 58, R = 132, T = 26, B = 40;
  const iMin = 100, iMax = 100000, tMin = 0.01, tMax = 1000;
  const x = (i) => L + ((Math.log10(Math.max(i, iMin)) - Math.log10(iMin)) / (Math.log10(iMax) - Math.log10(iMin))) * (W - L - R);
  const y = (t) => T + (1 - (Math.log10(Math.min(Math.max(t, tMin), tMax)) - Math.log10(tMin)) / (Math.log10(tMax) - Math.log10(tMin))) * (H - T - B);
  const colours = { R1: '#a98bf5', R2: '#f0a92b', R3: '#37c98a' };

  let grid = '';
  for (let d = 2; d <= 5; d++) {
    const gx = x(10 ** d);
    grid += `<line x1="${gx}" y1="${T}" x2="${gx}" y2="${H - B}" stroke="#1d2b38"/>`;
    grid += `<text x="${gx}" y="${H - B + 15}" fill="${C.dim2}" font-size="10" text-anchor="middle">${ampAxis(10 ** d)}A</text>`;
    for (let k = 2; k < 10; k++) {
      const sx = x(k * 10 ** d);
      if (sx < W - R) grid += `<line x1="${sx}" y1="${T}" x2="${sx}" y2="${H - B}" stroke="#131e28"/>`;
    }
  }
  for (let d = -2; d <= 3; d++) {
    const gy = y(10 ** d);
    grid += `<line x1="${L}" y1="${gy}" x2="${W - R}" y2="${gy}" stroke="#1d2b38"/>`;
    grid += `<text x="${L - 8}" y="${gy + 3}" fill="${C.dim2}" font-size="10" text-anchor="end">${10 ** d >= 1 ? 10 ** d : `0.${'0'.repeat(-d - 1)}1`} s</text>`;
  }
  grid += `<text x="${(L + W - R) / 2}" y="${H - 6}" fill="${C.dim2}" font-size="10.5" text-anchor="middle">current (A, log scale)</text>`;
  grid += `<text x="14" y="${T - 6}" fill="${C.dim2}" font-size="10.5">time (s)</text>`;

  let curves = '';
  for (const r of m.relays) {
    const pts = [];
    const lo = Math.max(r.is * 1.01, iMin);
    for (let k = 0; k <= 240; k++) {
      const i = lo * (iMax / lo) ** (k / 240);
      const t = relayTime(r, i).t;
      if (t != null && t <= tMax) pts.push(`${x(i).toFixed(1)},${y(t).toFixed(1)}`);
    }
    if (r.inst && r.inst.on && r.inst.is >= iMin && r.inst.is <= iMax) {
      const t0 = Math.min(r.inst.t, tMax);
      curves += `<line x1="${x(r.inst.is)}" y1="${y(t0)}" x2="${x(iMax)}" y2="${y(t0)}" stroke="${colours[r.id]}" stroke-width="1.6" stroke-dasharray="5 3"/>`;
    }
    if (pts.length) curves += `<polyline points="${pts.join(' ')}" fill="none" stroke="${colours[r.id]}" stroke-width="2.2"/>`;
    const tEnd = relayTime(r, iMax).t;
    if (tEnd != null && tEnd <= tMax) {
      curves += `<text x="${x(iMax) + 8}" y="${y(tEnd) + 3}" fill="${colours[r.id]}" font-size="10.5" font-weight="600">${r.id} · ${r.curve}</text>`;
    }
  }

  let marks = '';
  m.relays.forEach((r, ri) => {
    if (!active.some((a) => a.id === r.id)) return;
    const i = relayCurrent(m, r, node);
    const trip = relayTime(r, i);
    if (i < iMin) return;
    const col = colours[r.id];
    marks += `<line x1="${x(i)}" y1="${T}" x2="${x(i)}" y2="${H - B}" stroke="${col}" stroke-width="1" stroke-dasharray="3 3" opacity=".75"/>`;
    if (trip.t != null && trip.t <= tMax) {
      marks += `<circle cx="${x(i)}" cy="${y(trip.t)}" r="4.5" fill="${col}" stroke="#080c11" stroke-width="1.5"/>`;
      marks += `<text x="${x(i) + 7}" y="${y(trip.t) - 7}" fill="${col}" font-size="10" font-weight="600">${sec(trip.t)}</text>`;
    }
    marks += `<text x="${x(i)}" y="${H - B - 4 - ri * 11}" fill="${col}" font-size="9.5" text-anchor="middle">${r.id}</text>`;
  });

  $('#tcc').innerHTML = `<div class="diagram-wrap"><svg viewBox="0 0 ${W} ${H}" style="display:block;width:100%;min-width:560px;height:auto">
    <rect x="0" y="0" width="${W}" height="${H}" fill="#080e14"/>
    ${grid}${curves}${marks}
    <text x="${W - R + 8}" y="${T + 2}" fill="${C.dim}" font-size="10">dashed = I&gt;&gt;</text>
  </svg></div>
  <p class="sub" style="margin:8px 0 0">Dashed vertical lines are the current each relay sees for the fault selected in the panel; the dot is its operating time.</p>`;
}

/* ------------------------------------------------------------------- note */

function renderNote(s) {
  const m = state.model;
  const tr = s.max.tr;
  const nodeId = selectedNodeId();
  const node = s.max.nodes.find((n) => n.id === nodeId);
  const c = s.max.cMV;

  const fdrLines = m.feeders.map((f) => {
    const z1 = { r: f.r1 * f.length, x: f.x1 * f.length };
    const z0 = { r: f.r0 * f.length, x: f.x0 * f.length };
    return `<h4>${esc(f.name)} — ${f.length} km ${f.kind}</h4>
      <div class="frm"><b>Z1</b> = (R′ + jX′)·L = (${f.r1} + j${f.x1}) × ${f.length} = <span class="res">${nf(z1.r, 4)} + j${nf(z1.x, 4)} Ω</span><br>
      <b>Z0</b> = (R0′ + jX0′)·L = (${f.r0} + j${f.x0}) × ${f.length} = <span class="res">${nf(z0.r, 4)} + j${nf(z0.x, 4)} Ω</span></div>`;
  }).join('');

  const relayLines = m.relays.map((r) => {
    const i = relayCurrent(m, r, node);
    const trip = relayTime(r, i);
    const curve = CURVES[r.curve];
    const multiple = i / r.is;
    if (trip.t == null) {
      return `<h4>${r.id} at ${amp(i)}</h4><div class="frm">I/Is = ${nf(multiple, 2)} ≤ 1: the relay does not pick up, no operating time.</div>`;
    }
    if (trip.element.includes('I>>')) {
      return `<h4>${r.id} at ${amp(i)}</h4><div class="frm">I = ${nf(i, 0)} A ≥ I&gt;&gt; = ${nf(r.inst.is, 0)} A: definite-time stage, <span class="res">t = ${nf(r.inst.t, 3)} s</span></div>`;
    }
    return `<h4>${r.id} at ${amp(i)} (${trip.element})</h4>
      <div class="frm">I/Is = ${nf(i, 0)} / ${nf(r.is, 0)} = ${nf(multiple, 3)}<br>
      <b>t</b> = TMS·k/((I/Is)^α − 1) = ${nf(r.tms, 2)} × ${curve.k} / (${nf(multiple, 3)}^${curve.alpha} − 1) = <span class="res">${sec(trip.t)}</span></div>`;
  }).join('');

  $('#note').innerHTML = `
    <h4>1 · Upstream network, at 60 kV</h4>
    <div class="frm"><b>Z_Q</b> = c_Q·Un²/Sk″ = ${m.hv.cQ} × ${m.hv.un}² / ${m.hv.sk} = <span class="res">${ohm(s.max.src.zq)}</span><br>
    <b>X_Q</b> = Z_Q/√(1+(R/X)²) = ${nf(s.max.src.zq, 4)}/√(1+${m.hv.rx}²) = ${ohm(s.max.src.z.x)}<br>
    <b>R_Q</b> = X_Q·(R/X) = ${ohm(s.max.src.z.r)}</div>

    <h4>2 · Transformer T1, referred to ${m.mv.un} kV</h4>
    <div class="frm"><b>Z_T</b> = (uk/100)·Un²/Sn = (${m.transformer.uk}/100) × ${m.mv.un}²/${m.transformer.sn} = ${ohm(tr.zt)}<br>
    <b>R_T</b> = Pkr·Un²/Sn² = ${m.transformer.pkr} × ${m.mv.un}²/${m.transformer.sn}² = ${ohm(tr.rt)}<br>
    <b>X_T</b> = √(Z_T² − R_T²) = <span class="res">${ohm(tr.xt)}</span><br>
    <b>x_T</b> = X_T·Sn/Un² = ${nf(tr.xTpu, 5)} p.u.<br>
    <b>K_T</b> = 0.95·c_max/(1 + 0.6·x_T) = 0.95 × 1.1/(1 + 0.6 × ${nf(tr.xTpu, 5)}) = <span class="res">${nf(tr.kT, 5)}</span><br>
    <b>Z_TK</b> = K_T·Z_T = <span class="res">${nf(tr.ztk.r, 4)} + j${nf(tr.ztk.x, 4)} Ω</span></div>

    <h4>3 · Network impedance referred to ${m.mv.un} kV</h4>
    <div class="frm"><b>Z_Q,22</b> = Z_Q × (${m.mv.un}/${m.hv.un})² = ${ohm(Math.hypot(s.max.src.z.r, s.max.src.z.x))} × ${nf((m.mv.un / m.hv.un) ** 2, 5)} = <span class="res">${nf(s.max.zqMV.r, 4)} + j${nf(s.max.zqMV.x, 4)} Ω</span><br>
    <b>Z1 at the 22 kV busbar</b> = Z_Q,22 + Z_TK = <span class="res">${nf(s.max.z1MVbus.r, 4)} + j${nf(s.max.z1MVbus.x, 4)} Ω</span><br>
    <b>Z0 at the 22 kV busbar</b> = ${m.transformer.z0Factor} × Z_TK = ${nf(s.max.z0t.r, 4)} + j${nf(s.max.z0t.x, 4)} Ω (the HV delta blocks the 60 kV zero sequence)</div>

    <h4>4 · Feeders</h4>
    ${fdrLines}

    <h4>5 · ${esc(node.label)}</h4>
    <div class="frm">
      <b>Z1</b> = <span class="res">${nf(node.Z1.r, 4)} + j${nf(node.Z1.x, 4)} Ω</span>, |Z1| = ${ohm(Math.hypot(node.Z1.r, node.Z1.x))}<br>
      ${node.Z0 ? `<b>Z0</b> = ${nf(node.Z0.r, 4)} + j${nf(node.Z0.x, 4)} Ω<br>` : '<b>Z0</b> not modelled at this node<br>'}
      <b>Ik″3</b> = c·Un/(√3·|Z1|) = ${nf(c, 2)} × ${node.un} 000 / (√3 × ${nf(Math.hypot(node.Z1.r, node.Z1.x), 4)}) = <span class="res">${amp(node.ik3)}</span><br>
      <b>Ik″2</b> = c·Un/(2·|Z1|) = <span class="res">${amp(node.ik2)}</span><br>
      ${node.Z0 ? `<b>Ik″1</b> = √3·c·Un/|2Z1 + Z0| = <span class="res">${amp(node.ik1)}</span><br>` : ''}
      <b>R/X</b> = ${nf(node.rx, 4)}, <b>κ</b> = 1.02 + 0.98·e^(−3·R/X) = ${nf(node.kappa, 4)}<br>
      <b>ip</b> = κ·√2·Ik″3 = <span class="res">${amp(node.ip)}</span><br>
      <b>Sk″</b> = √3·Un·Ik″3 = <span class="res">${nf(node.sk, 1)} MVA</span></div>

    <h4>6 · Relay operating times for this fault</h4>
    ${relayLines}`;
}

/* ------------------------------------------------------------ assumptions */

function renderAssumptions(s) {
  const extra = [
    '<b>Feeder relay.</b> R3 is the overcurrent relay of the feeder under study. The other two feeders have their own relays with their own settings; they are not graded here, but their fault levels are in the table.',
    '<b>Settings are illustrative.</b> The CT ratios, Is and TMS are settings chosen to show a coordinated scheme. They are not manufacturer data and no relay type is claimed.',
    '<b>Only the overcurrent function.</b> No distance, differential, breaker-failure or earth-fault function beyond the single-phase current calculation. Relay accuracy classes, overshoot, reset time and DC offset are not modelled.',
    '<b>Bolted faults.</b> No arc resistance, no fault impedance except the option Rf = 0. No current limitation.',
    '<b>Single-phase current above three-phase at the 22 kV busbar.</b> The HV delta blocks the 60 kV zero sequence, so Z0 there is smaller than Z1 and the single-phase current comes out slightly above the three-phase current. That is what this model gives; check it against the earthing of the 60 kV network before using it for an earth-fault setting.',
    '<b>Grading margin.</b> The 0.3 s default is engineering practice for numerical relays, not a value from IEC 60255-151: the standard defines the curves, not the margin.',
  ];
  $('#assumptions').innerHTML = [...s.max.assumptions.map((a) => `<li>${esc(a)}</li>`), ...extra.map((a) => `<li>${a}</li>`)].join('');
}

/* ------------------------------------------------------------------- tabs */

function setTab(name) {
  state.tab = name;
  if (history.replaceState) history.replaceState(null, '', `#tab-${name}`);
  document.querySelectorAll('#tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('on', p.id === `pane-${name}`));
}

/* ----------------------------------------------------------------- render */

function render() {
  const s = study(state.model);
  renderKpis(s);
  renderDiagram(s);
  renderResults(s);
  renderProtection(s);
  renderNote(s);
  renderAssumptions(s);
}

function buildPresets() {
  const box = $('#presets');
  box.textContent = '';
  for (const [key, p] of Object.entries(PRESETS)) {
    const b = el('button', { type: 'button', 'aria-pressed': String(state.preset === key) }, p.label);
    b.addEventListener('click', () => {
      state.preset = key;
      state.model = p.model();
      buildPanel();
      buildPresets();
      render();
    });
    box.append(b);
  }
}

document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

const wanted = (location.hash || '').replace('#tab-', '').replace('#', '');
const wide = () => window.matchMedia('(min-width: 901px)').matches;
const syncPanel = (initial) => {
  const w = document.getElementById('panelwrap');
  if (!w) return;
  if (wide()) w.setAttribute('open', '');
  else if (initial) w.removeAttribute('open');
};
syncPanel(true);
window.addEventListener('resize', () => syncPanel(false));
buildPanel();
buildPresets();
setTab(['results', 'protection', 'note', 'assumptions'].includes(wanted) ? wanted : 'results');
render();
