// Wiring: state, recompute pipeline, save/load, export.
(function () {
  const $ = id => document.getElementById(id);
  const DEFAULT = () => ({
    v: 3,
    polygon: { pts: [0, 1, 2, 3, 4, 5].map(k => [+(0.5 * Math.cos(k * Math.PI / 3)).toFixed(3), +(0.5 * Math.sin(k * Math.PI / 3)).toFixed(3)]) },
    curve: { x: '.25t cos t', y: '.25t sin t', z: '.25t', t0: '2', t1: '4pi', n: 300, mode: 'formula', pts: null, snap: true },
    out: { scale: 1, unit: 'mm', cutLabels: true, rulings: { on: false, mode: 'score', step: 0.25 } },
    tooth: FTM.teeth.defaults(),
    view: { teeth3d: false, curv: false },
    splits: {}, // edge -> [m]: cut across the strip at s = m * toothwidth / 2
    layout: {},
  });
  // states saved before v2 had "joint" (cell x in [0,1]) and splits/layout keyed by curve sample index
  function migrate(s) {
    if ((s.v || 1) < 2) {
      if (s.joint) s.tooth = Object.assign(FTM.teeth.defaults(), { on: s.joint.on !== false, pts: s.joint.pts.map(([x, y]) => [x - 0.5, y]) });
      delete s.joint; delete s.twist; s.splits = {}; s.layout = {}; s.v = 2;
    }
    if (s.v < 3) { if (s.polygon) delete s.polygon.closed; s.v = 3; } // open profiles came with v3
    const d = DEFAULT(); // fill in what older states lack
    for (const k of ['curve', 'out', 'view', 'tooth']) s[k] = Object.assign({}, d[k], s[k]);
    return s;
  }
  let state = DEFAULT();
  try { const a = localStorage.getItem('ftm.auto'); if (a) state = Object.assign(DEFAULT(), migrate(JSON.parse(a))); } catch (e) {}
  const view3d = FTM.View3D($('c3d'));
  let strips = [];
  const flat = FTM.FlatView($('cflat'), {
    split(pc, s) { // snap to the nearest multiple of toothwidth/2 strictly inside the piece
      const h = state.tooth.w / 2, m = Math.round(s / h);
      if (m * h <= pc.s0 + 1e-9 || m * h >= pc.s1 - 1e-9) return;
      (state.splits[pc.edge] = state.splits[pc.edge] || []).push(m); scheduleB();
    },
    placed(pc) { state.layout[pc.key] = Object.assign({}, pc.xf); autosave(); },
  });
  flat.setMode('move');
  const editor = FTM.PolyEditor($('cpoly'), state, () => { $('pclosed').checked = state.polygon.closed !== false; schedule(); });
  const tedit = FTM.ToothEditor($('ctooth'), state, () => { syncTooth(); scheduleB(); tedit.draw(); });
  let pending = false, refit = true, model = null, pieces = [];

  let dirtyA = true, polyNote = '';
  function schedule() { dirtyA = true; scheduleB(); }
  function scheduleB() { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; recompute(); }); } }
  function autosave() { try { localStorage.setItem('ftm.auto', JSON.stringify(snapshot())); } catch (e) {} }

  function setStatus(msg, bad) { const el = $('status'); el.textContent = msg; el.className = bad ? 'bad' : ''; }

  function stageA() { // curve + polygon -> 3D model and unfolded strips
    const c = state.curve, n = Math.max(2, Math.min(3000, Math.round(+c.n) || 300));
    Object.values(scrubs).forEach(sc => sc.el.classList.remove('err'));
    let cur;
    if (c.mode === 'drawn' && c.pts && c.pts.length >= 2) {
      const sp = FTM.spline(c.pts);
      curveEdit.tau = sp.tau;
      cur = FTM.sampleCurve(sp.x, sp.y, sp.z, 0, sp.T, n);
    } else {
      const fn = {};
      for (const k of ['x', 'y', 'z', 't0', 't1']) {
        try { fn[k] = FTM.compileExpr(c[k]); } catch (e) { scrubs[k].el.classList.add('err'); throw new Error(`${k}: ${e.message}`); }
      }
      const t0 = fn.t0(0), t1 = fn.t1(0);
      if (!Number.isFinite(t0) || !Number.isFinite(t1) || t0 === t1) { scrubs.t1.el.classList.add('err'); throw new Error('bad t range'); }
      cur = FTM.sampleCurve(fn.x, fn.y, fn.z, t0, t1, n);
    }
    const fr = FTM.bishopFrame(cur.P, cur.T);
    const closed = state.polygon.closed !== false;
    const drawn = state.polygon.pts, res = closed ? FTM.resolvePolygon(drawn) : drawn;
    // closed: counter-clockwise, no repeated vertices: then n = ds x dt is outward on every strip. Open: as drawn.
    let poly = res.filter((p, i) => { if (!closed && i === res.length - 1) return true; const q = res[(i + 1) % res.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9; });
    if (closed && FTM.polyArea(poly) < 0) poly = poly.slice().reverse();
    if (poly.length < 2) throw new Error('polygon needs at least two distinct vertices');
    const Q = FTM.sweep(poly, cur.P, fr.U, fr.V);
    editor.setNeg(FTM.negVolume(cur.P, fr.U, fr.V));
    strips = FTM.buildStrips(poly, cur.P, cur.T, fr.U, fr.V, closed);
    model = { P: cur.P, T: cur.T, U: fr.U, V: fr.V, Q, closed, kn: strips.map(st => st.kn) };
    polyNote = res !== drawn ? `Self-intersecting polygon: using its ${poly.length}-edge outline` : '';
  }

  function recompute() {
    try {
      if (dirtyA) { dirtyA = false; stageA(); view3d.setModel(model); }
      pieces = FTM.teeth.makePieces(strips, { splits: state.splits, tooth: state.tooth, layout: state.layout, labels: state.out.cutLabels, rulings: state.out.rulings });
      const fit = FTM.teeth.checkFit(strips, state.tooth);
      const step = state.tooth.w / 24;
      view3d.setTeeth(pieces.flatMap(pc => pc.teeth.map(t => ({ edge: pc.edge, pts: FTM.teeth.space(strips[pc.edge], t, true, step) }))));
      setStatus(fit.ok ? polyNote : `Teeth overlap at ${fit.overlaps.length} place${fit.overlaps.length > 1 ? 's' : ''}: the two strips at a seam both have a tooth there`, !fit.ok);
    } catch (e) {
      model = null; pieces = []; strips = []; dirtyA = true;
      view3d.setModel(null);
      setStatus(e.message, true);
    }
    flat.setPieces(pieces, refit); refit = false;
    editor.draw(); tedit.draw();
    autosave();
  }

  function snapshot() { return Object.assign({}, state, { cam: view3d.getCam() }); }

  // ---- inputs ----
  function syncTooth() {
    $('ton').checked = state.tooth.on;
    $('tvary').checked = !!state.tooth.vary; $('tvaryamt').value = state.tooth.varyAmt === undefined ? 2 : state.tooth.varyAmt;
    document.querySelectorAll('input[name=tmap]').forEach(r => { r.checked = r.value === state.tooth.mode; });
  }
  function syncInputs() {
    Object.values(scrubs).forEach(sc => sc.render());
    $('in_n').value = state.curve.n; $('snapc').checked = state.curve.snap !== false;
    syncTooth();
    $('t3d').checked = view3d.opt.teeth = state.view.teeth3d;
    $('curv3d').checked = view3d.opt.curv = !!state.view.curv;
    $('pclosed').checked = state.polygon.closed !== false;
    const r = state.out.rulings; $('rul').checked = r.on; $('rulmode').value = r.mode; $('rulstep').value = r.step;
    $('scale').value = state.out.scale; $('unit').value = state.out.unit; $('exlabels').checked = state.out.cutLabels;
    setCurveMode(state.curve.mode, true);
  }
  // ---- the formula: numbers changed in place, snapping to where the curve closes up ----
  // how far apart the curve's two ends are, as a fraction of its size (Infinity if it can't be worked out)
  function closeGap(c) {
    try {
      const f = ['x', 'y', 'z', 't0', 't1'].map(k => FTM.compileExpr(c[k])), a = f[3](0), b = f[4](0);
      if (!(Math.abs(b - a) > 1e-3)) return Infinity;
      const ev = t => [f[0](t), f[1](t), f[2](t)], p = ev(a), q = ev(b);
      let size = 0;
      for (let i = 1; i < 12; i++) { const r = ev(a + (b - a) * i / 12); size = Math.max(size, Math.hypot(r[0] - p[0], r[1] - p[1], r[2] - p[2])); }
      const g = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) / size;
      return Number.isFinite(g) ? g : Infinity;
    } catch (e) { return Infinity; }
  }
  function snapFor(k) {
    return (make, v, r) => {
      if (state.curve.snap === false || state.curve.mode === 'drawn') return null;
      const G = u => closeGap(Object.assign({}, state.curve, { [k]: make(u) }));
      let best = v, gb = G(v);
      for (let i = 0; i <= 40; i++) { const u = v - r + 2 * r * i / 40, g = G(u); if (g < gb) { gb = g; best = u; } }
      let lo = best - r / 20, hi = best + r / 20; const ph = (Math.sqrt(5) - 1) / 2;
      for (let i = 0; i < 60; i++) { const a = hi - ph * (hi - lo), b = lo + ph * (hi - lo); if (G(a) < G(b)) hi = b; else lo = a; }
      const u = (lo + hi) / 2;
      return G(u) < 1e-6 && Math.abs(u - v) <= r ? u : null;
    };
  }
  const scrubs = {};
  ['x', 'y', 'z', 't0', 't1'].forEach(k => {
    scrubs[k] = FTM.Scrub($('in_' + k), { get: () => state.curve[k], set: v => { state.curve[k] = v; refit = true; schedule(); }, snap: snapFor(k) });
  });
  $('in_n').addEventListener('input', e => { state.curve.n = e.target.value; schedule(); });
  $('snapc').addEventListener('change', e => { state.curve.snap = e.target.checked; autosave(); });

  // ---- the curve drawn in space ----
  const drawUndo = [];
  const curveEdit = {
    get pts() { return state.curve.pts; }, tau: null, _snap: null,
    before() { curveEdit._snap = JSON.stringify(state.curve.pts); },
    change() { schedule(); },
    commit() { if (curveEdit._snap && curveEdit._snap !== JSON.stringify(state.curve.pts)) { drawUndo.push(curveEdit._snap); if (drawUndo.length > 100) drawUndo.shift(); } curveEdit._snap = null; refit = true; schedule(); },
    cancel() { curveEdit._snap = null; },
  };
  // control points for drawing: the current curve, sampled evenly
  function ptsFromModel(k) {
    const P = model ? model.P : [[0, 0, 0], [1, 0, 0], [2, 1, 0], [3, 1, 1]], out = [];
    for (let i = 0; i <= k; i++) out.push(P[Math.round(i * (P.length - 1) / k)].map(v => +v.toFixed(4)));
    return out;
  }
  function setCurveMode(m, quiet) {
    if (m === 'drawn' && !(state.curve.pts && state.curve.pts.length >= 2)) state.curve.pts = ptsFromModel(7);
    state.curve.mode = m;
    $('formula').classList.toggle('on', m !== 'drawn'); $('drawc').classList.toggle('on', m === 'drawn');
    view3d.setEdit(m === 'drawn' ? curveEdit : null);
    if (m !== 'drawn') $('ddlg').hidden = true; else $('fdlg').hidden = true;
    if (!quiet) { refit = true; schedule(); }
  }
  $('formula').addEventListener('click', () => { const was = state.curve.mode !== 'drawn'; setCurveMode('formula'); $('fdlg').hidden = was ? !$('fdlg').hidden : false; });
  $('drawc').addEventListener('click', () => { const was = state.curve.mode === 'drawn'; setCurveMode('drawn'); $('ddlg').hidden = was ? !$('ddlg').hidden : false; });
  $('fclose').addEventListener('click', () => { $('fdlg').hidden = true; });
  $('dclose').addEventListener('click', () => { $('ddlg').hidden = true; });
  $('d_from').addEventListener('click', () => {
    drawUndo.push(JSON.stringify(state.curve.pts));
    state.curve.mode = 'formula'; dirtyA = true; try { stageA(); } catch (e) {}
    state.curve.pts = ptsFromModel(9); state.curve.mode = 'drawn'; schedule();
  });
  $('d_undo').addEventListener('click', () => { const u = drawUndo.pop(); if (u) { state.curve.pts = JSON.parse(u); schedule(); } });
  document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => view3d.setView(b.dataset.view)));
  $('curv3d').addEventListener('change', e => { state.view.curv = view3d.opt.curv = e.target.checked; view3d.draw(); autosave(); });
  $('pclosed').addEventListener('change', e => { refit = true; editor.setClosed(e.target.checked); });
  $('tvary').addEventListener('change', e => { state.tooth.vary = e.target.checked; scheduleB(); });
  $('tvaryamt').addEventListener('input', e => { state.tooth.varyAmt = Math.max(0, +e.target.value || 0); scheduleB(); });
  $('rul').addEventListener('change', e => { state.out.rulings.on = e.target.checked; scheduleB(); });
  $('rulmode').addEventListener('change', e => { state.out.rulings.mode = e.target.value; scheduleB(); });
  $('rulstep').addEventListener('input', e => { const v = +e.target.value; if (v > 0) { state.out.rulings.step = v; scheduleB(); } });
  $('scale').addEventListener('input', e => { state.out.scale = +e.target.value || 1; schedule(); });
  $('unit').addEventListener('change', e => { state.out.unit = e.target.value; schedule(); });
  $('exlabels').addEventListener('change', e => { state.out.cutLabels = e.target.checked; schedule(); });
  document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => editor.setMode(b.dataset.mode)));
  $('undo').addEventListener('click', () => editor.undo());
  document.querySelectorAll('[data-xf]').forEach(b => b.addEventListener('click', () => editor.setXform(b.classList.contains('on') ? null : b.dataset.xf)));
  document.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => {
    const p = b.dataset.preset.split('|'); Object.assign(state.curve, { x: p[0], y: p[1], z: p[2], t0: p[3], t1: p[4] });
    state.curve.mode = 'formula'; syncInputs(); refit = true; schedule();
  }));

  // ---- formula dialog, polygon shapes ----
  let shape = null;
  let shapeUndo = false;
  const openShape = s => {
    shape = s; shapeUndo = false;
    $('sdtitle').textContent = s === 'regular' ? 'Regular polygon' : 'Star';
    $('sd_n').parentElement.firstChild.textContent = s === 'regular' ? 'sides ' : 'points ';
    $('sd_n').value = s === 'regular' ? 6 : 5;
    $('sd_rl').hidden = s === 'regular';
    $('sdlg').hidden = false;
    applyShape();
    $('sd_n').focus(); $('sd_n').select();
  };
  const R0 = 0.5, rnd = v => +v.toFixed(4);
  function applyShape() { // the polygon is rebuilt immediately and again whenever a value changes
    const n = Math.max(shape === 'regular' ? 3 : 2, Math.min(200, Math.round(+$('sd_n').value) || 0)), pts = [];
    if (!n) return;
    if (shape === 'regular') for (let k = 0; k < n; k++) pts.push([rnd(R0 * Math.cos(2 * Math.PI * k / n)), rnd(R0 * Math.sin(2 * Math.PI * k / n))]);
    else {
      const r = Math.max(0.05, Math.min(0.95, +$('sd_r').value || 0.4));
      for (let k = 0; k < 2 * n; k++) { const rad = k % 2 ? R0 * r : R0, an = Math.PI / 2 + Math.PI * k / n; pts.push([rnd(rad * Math.cos(an)), rnd(rad * Math.sin(an))]); }
    }
    refit = true;
    editor.setPolygon({ pts }, shapeUndo); shapeUndo = true;
  }
  $('sh_reg').addEventListener('click', () => openShape('regular'));
  $('sh_star').addEventListener('click', () => openShape('star'));
  $('sh_seg').addEventListener('click', () => { $('sdlg').hidden = true; refit = true; editor.setPolygon({ pts: [[-R0, 0], [R0, 0]] }); });
  $('sd_n').addEventListener('input', applyShape); $('sd_r').addEventListener('input', applyShape);
  $('sd_ok').addEventListener('click', () => { $('sdlg').hidden = true; });
  $('sdclose').addEventListener('click', () => { $('sdlg').hidden = true; });
  $('sdlg').addEventListener('keydown', e => { if (e.key === 'Enter') $('sdlg').hidden = true; else if (e.key === 'Escape') $('sdlg').hidden = true; });

  // ---- tabs, tooth, flat tools ----
  function showTab(t) {
    $('v_poly').hidden = t !== 'poly'; $('v_tooth').hidden = t !== 'tooth';
    $('tab_poly').classList.toggle('on', t === 'poly'); $('tab_tooth').classList.toggle('on', t === 'tooth');
    editor.draw(); tedit.draw();
  }
  $('tab_poly').addEventListener('click', () => showTab('poly'));
  $('tab_tooth').addEventListener('click', () => { showTab('tooth'); tedit.fit(); });
  function mobileTab(m) {
    document.body.dataset.m = m;
    document.querySelectorAll('#mtabs button').forEach(b => b.classList.toggle('on', b.dataset.m === m));
    if (m === 'poly' || m === 'tooth') { showTab(m); if (m === 'tooth') tedit.fit(); }
    requestAnimationFrame(() => { view3d.draw(); flat.draw(); editor.draw(); tedit.draw(); });
  }
  document.querySelectorAll('#mtabs button').forEach(b => b.addEventListener('click', () => mobileTab(b.dataset.m)));
  document.querySelectorAll('[data-tmode]').forEach(b => b.addEventListener('click', () => tedit.setMode(b.dataset.tmode)));
  document.querySelectorAll('input[name=tmap]').forEach(r => r.addEventListener('change', () => { if (r.checked) tedit.setMap(r.value); }));
  $('tundo').addEventListener('click', () => tedit.undo());
  $('tdove').addEventListener('click', () => tedit.setPts(FTM.teeth.DOVETAIL.map(p => p.slice())));
  $('treset').addEventListener('click', () => tedit.reset());
  $('ton').addEventListener('change', e => { state.tooth.on = e.target.checked; scheduleB(); });
  $('t3d').addEventListener('change', e => { state.view.teeth3d = view3d.opt.teeth = e.target.checked; view3d.draw(); autosave(); });
  document.querySelectorAll('[data-fmode]').forEach(b => b.addEventListener('click', () => flat.setMode(b.dataset.fmode)));
  $('resetsplit').addEventListener('click', () => { state.splits = {}; state.layout = {}; scheduleB(); });
  $('relayout').addEventListener('click', () => { state.layout = {}; scheduleB(); });

  // ---- save / load ----
  function adopt(s) {
    Object.keys(state).forEach(k => delete state[k]);
    Object.assign(state, DEFAULT(), migrate(s));
    view3d.setCam(s.cam);
    syncInputs(); refit = true; schedule(); tedit.fit();
  }
  $('save').addEventListener('click', () => { try { localStorage.setItem('ftm.saved', JSON.stringify(snapshot())); setStatus('saved in this browser', false); } catch (e) { setStatus('save failed: ' + e.message, true); } });
  $('load').addEventListener('click', () => { try { const s = localStorage.getItem('ftm.saved'); if (!s) return setStatus('nothing saved yet', true); adopt(JSON.parse(s)); } catch (e) { setStatus('load failed: ' + e.message, true); } });
  $('dl').addEventListener('click', () => FTM.download('flat-tube.json', JSON.stringify(snapshot(), null, 1), 'application/json'));
  $('open').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    f.text().then(t => adopt(JSON.parse(t))).catch(err => setStatus('open failed: ' + err.message, true));
    e.target.value = '';
  });
  $('reset').addEventListener('click', () => { if (confirm('Reset to defaults?')) adopt(DEFAULT()); });

  // cmd-option-{ : copy the current state (same JSON as the download button) to the clipboard
  document.addEventListener('keydown', e => {
    if (!(e.metaKey && e.altKey && e.code === 'BracketLeft')) return;
    e.preventDefault();
    const txt = JSON.stringify(snapshot(), null, 1);
    const fallback = () => { const t = document.createElement('textarea'); t.value = txt; document.body.appendChild(t); t.select(); const ok = document.execCommand('copy'); t.remove(); setStatus(ok ? 'state copied to clipboard' : 'copy failed', !ok); };
    (navigator.clipboard ? navigator.clipboard.writeText(txt).then(() => setStatus('state copied to clipboard', false)) : Promise.reject()).catch(fallback);
  });

  // ---- export ----
  const ex = (kind, ext, mime) => $('ex_' + kind).addEventListener('click', () => {
    if (!pieces.length) return setStatus('nothing to export', true);
    FTM.download('flat-tube.' + ext, FTM['to' + kind.toUpperCase()](pieces, state.out), mime);
  });
  ex('svg', 'svg', 'image/svg+xml'); ex('dxf', 'dxf', 'application/dxf'); ex('eps', 'eps', 'application/postscript');

  const redrawAll = () => { view3d.draw(); flat.draw(); editor.draw(); tedit.draw(); };
  new ResizeObserver(redrawAll).observe(document.body);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redrawAll);

  view3d.setCam(state.cam);
  syncInputs();
  editor.fit();
  recompute();
})();
