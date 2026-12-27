// Wiring: state, the recompute pipeline, the kit's controls, undo, save / load, export.
(function () {
  const $ = id => document.getElementById(id), SLUG = 'flat-tube-maker', g = FTM.glyphs;
  const PRESETS = [
    { key: 'spiral', name: 'Spiral', c: ['.25t cos t', '.25t sin t', '.25t', '2', '4pi'] },
    { key: 'knot', name: 'Knot', c: ['(2+cos 3t) cos 2t', '(2+cos 3t) sin 2t', 'sin 3t', '0', '2pi'] },
    { key: 'helix', name: 'Helix', c: ['3cos t', '3sin t', 't/2', '0', '6pi'] },
    { key: 'bend', name: 'Bend', c: ['2cos t', 'sin 2t', 't/3', '0', '3pi'] },
  ];
  const DEFAULT = () => ({
    v: 4,
    polygon: { pts: [0, 1, 2, 3, 4, 5].map(k => [+(0.5 * Math.cos(k * Math.PI / 3)).toFixed(3), +(0.5 * Math.sin(k * Math.PI / 3)).toFixed(3)]) },
    // the default tube (user, 2026-12-27): the spiral, drawn through 8 points, colored by normal curvature
    curve: { x: '.25t cos t', y: '.25t sin t', z: '.25t', t0: '2', t1: '4pi', n: 300, mode: 'drawn', tan: [], snap: true,
      pts: [[-0.2081, 0.4546, 0.5], [-0.8182, -0.3201, 0.8786], [0.3915, -1.1948, 1.2573], [1.5808, 0.4211, 1.6359], [-0.3371, 1.9772, 2.0057], [-2.3692, -0.2678, 2.3843], [0.1554, -2.7586, 2.763], [3.1416, 0, 3.1416]] },
    out: { scale: 1, unit: 'mm', cutLabels: true, rulings: { on: false, mode: 'score', step: 0.25 } },
    tooth: FTM.teeth.defaults(),
    view: { teeth3d: false, curv: true },
    splits: {}, // edge -> [m]: cut across the strip at s = m * toothwidth / 2
    layout: {},
  });
  // v1: "joint" (cell x in [0,1]), splits/layout by curve sample; v3: open profiles; v4: drawn curve has tangent handles
  function migrate(s) {
    if ((s.v || 1) < 2) {
      if (s.joint) s.tooth = Object.assign(FTM.teeth.defaults(), { on: s.joint.on !== false, pts: s.joint.pts.map(([x, y]) => [x - 0.5, y]) });
      delete s.joint; delete s.twist; s.splits = {}; s.layout = {};
    }
    if ((s.v || 1) < 3 && s.polygon) delete s.polygon.closed;
    s.v = 4;
    const d = DEFAULT(); // fill in what older states lack
    for (const k of ['curve', 'out', 'view', 'tooth']) s[k] = Object.assign({}, d[k], s[k]);
    s.out.rulings = Object.assign({}, d.out.rulings, s.out.rulings);
    for (const k of ['app', 'saved', 'url']) delete s[k]; // what a copied state adds
    return s;
  }
  const DEFAULT_CAM = { yaw: -0.5651953124999999, pitch: 0.8484765625000001, zoom: 1.4725150295897647 };
  let state = DEFAULT();
  try { const a = localStorage.getItem('ftm.auto'); if (a) state = Object.assign(DEFAULT(), migrate(JSON.parse(a))); } catch (e) {}

  // ---- the four drawings ----
  const view3d = FTM.View3D($('c3d'));
  let strips = [], pending = false, refit = true, model = null, pieces = [], dirtyA = true, notes = {};
  const flat = FTM.FlatView($('cflat'), {
    split(pc, s) { // snap to the nearest multiple of toothwidth/2 strictly inside the piece
      const h = state.tooth.w / 2, m = Math.round(s / h);
      if (m * h <= pc.s0 + 1e-9 || m * h >= pc.s1 - 1e-9) return;
      (state.splits[pc.edge] = state.splits[pc.edge] || []).push(m); scheduleB();
    },
    placed(pc) { state.layout[pc.key] = Object.assign({}, pc.xf); touch(); },
    hover(edge) { view3d.opt.hi = edge; view3d.draw(); },
  });
  // the profile and the tooth are drawn at one scale, so their units agree: zooming either zooms both
  const shared = { s: 0 };
  const editor = FTM.PolyEditor($('cpoly'), state, () => { schedule(); }, shared);
  const tedit = FTM.ToothEditor($('ctooth'), state, () => { scheduleB(); }, shared);
  shared.changed = () => { editor.draw(); tedit.draw(); };
  shared.fit = () => { // the largest scale at which both fit their drawings
    const f = [editor.fitScale(), tedit.fitScale()].filter(Boolean);
    if (f.length) shared.s = Math.min(...f);
    shared.changed();
  };
  // a ruler at the lower right of every drawing
  const rulerStore = { len: null }; // the profile's and the tooth's: one length
  const ruler = (canvas, key, scale, redraw, store) => FTM.Ruler(canvas, { key: 'flat-tube-maker-ruler-' + key, scale, redraw, store });
  const rulers = { poly: ruler($('cpoly'), 'edit', () => shared.s, () => shared.changed(), rulerStore), tooth: ruler($('ctooth'), 'edit', () => shared.s, () => shared.changed(), rulerStore),
    tube: ruler($('c3d'), 'tube', () => view3d.scale(), () => view3d.draw()), flat: ruler($('cflat'), 'flat', () => flat.scale, () => flat.draw()) };
  editor.overlay = rulers.poly.draw; tedit.overlay = rulers.tooth.draw; view3d.overlay = rulers.tube.draw; flat.overlay = rulers.flat.draw;

  function schedule() { dirtyA = true; scheduleB(); }
  function scheduleB() { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; recompute(); }); } }
  function note() { $('note').textContent = notes.error || notes.fit || notes.poly || ''; }

  function stageA() { // curve + profile -> 3D model and unfolded strips
    const c = state.curve, n = Math.max(2, Math.min(3000, Math.round(+c.n) || 300));
    Object.values(scrubs).forEach(sc => sc.el.classList.remove('err'));
    let cur;
    if (c.mode === 'drawn' && c.pts && c.pts.length >= 2) cur = FTM.sampleDrawn(c.pts, c.tan, n);
    else {
      const fn = {};
      for (const k of ['x', 'y', 'z', 't0', 't1']) {
        try { fn[k] = FTM.compileExpr(c[k]); } catch (e) { scrubs[k].el.classList.add('err'); throw new Error(`${k === 't0' || k === 't1' ? 't' : k}: ${e.message}`); }
      }
      const t0 = fn.t0(0), t1 = fn.t1(0);
      if (!Number.isFinite(t0) || !Number.isFinite(t1) || t0 === t1) { scrubs.t1.el.classList.add('err'); throw new Error('t needs two different ends'); }
      cur = FTM.sampleCurve(fn.x, fn.y, fn.z, t0, t1, n);
    }
    const fr = FTM.bishopFrame(cur.P, cur.T);
    const closed = state.polygon.closed !== false;
    const drawn = state.polygon.pts, res = closed ? FTM.resolvePolygon(drawn) : drawn;
    // closed: counter-clockwise, no repeated vertices: then n = ds x dt is outward on every strip. Open: as drawn.
    let poly = res.filter((p, i) => { if (!closed && i === res.length - 1) return true; const q = res[(i + 1) % res.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9; });
    if (closed && FTM.polyArea(poly) < 0) poly = poly.slice().reverse();
    if (poly.length < 2) throw new Error('The profile needs at least two different corners');
    const Q = FTM.sweep(poly, cur.P, fr.U, fr.V);
    editor.setNeg(FTM.negVolume(cur.P, fr.U, fr.V));
    strips = FTM.buildStrips(poly, cur.P, cur.T, fr.U, fr.V, closed);
    const all = strips.flatMap(st => st.kn.map(Math.abs)).sort((a, b) => a - b); // the curvature shown strongest: nearly the largest
    model = { P: cur.P, T: cur.T, U: fr.U, V: fr.V, Q, closed, kn: strips.map(st => st.kn), kmax: all[Math.floor(0.97 * (all.length - 1))] || 0, seg: cur.seg };
    notes.poly = res !== drawn ? `The profile crosses itself: its ${poly.length}-sided outline is used` : '';
  }

  function recompute() {
    try {
      if (dirtyA) { dirtyA = false; stageA(); view3d.setModel(model); }
      pieces = FTM.teeth.makePieces(strips, { splits: state.splits, tooth: state.tooth, layout: state.layout, labels: state.out.cutLabels, rulings: state.out.rulings });
      const fit = FTM.teeth.checkFit(strips, state.tooth), step = state.tooth.w / 24;
      view3d.setTeeth(pieces.flatMap(pc => pc.teeth.map(t => ({ edge: pc.edge, pts: FTM.teeth.space(strips[pc.edge], t, true, step) }))));
      notes.error = '';
      notes.fit = fit.ok || !state.tooth.on ? '' : `Teeth collide at ${fit.overlaps.length} place${fit.overlaps.length > 1 ? 's' : ''}: the tooth is too wide where it meets the edge`;
    } catch (e) {
      model = null; pieces = []; strips = []; dirtyA = true;
      view3d.setModel(null);
      notes.error = e.message;
    }
    flat.setCurv(!!state.view.curv, model && model.kmax);
    flat.setPieces(pieces, refit); refit = false;
    editor.draw(); tedit.draw(); note();
    touch();
  }

  // ---- remembered state, undo / redo: whole states, one step per pause in the changes ----
  const persist = () => JSON.stringify(state);
  const snapshot = () => Object.assign(JSON.parse(persist()), { cam: view3d.getCam() });
  let hist = [], redo = [], histT = 0, lock = false; // lock: what is on screen is the top of the history (after undo / redo)
  function settle() { clearTimeout(histT); const s = persist(); if (lock) { lock = false; hist[hist.length - 1] = s; buttons(); return; } if (s !== hist[hist.length - 1]) { hist.push(s); if (hist.length > 200) hist.shift(); redo = []; } buttons(); }
  function touch() { try { localStorage.setItem('ftm.auto', JSON.stringify(snapshot())); } catch (e) {} clearTimeout(histT); histT = setTimeout(settle, 350); }
  function buttons() { $('undo').disabled = hist.length < 2; $('redo').disabled = !redo.length; }
  function adopt(s, o = {}) {
    const cam = s.cam; s = migrate(JSON.parse(JSON.stringify(s))); delete s.cam;
    Object.keys(state).forEach(k => delete state[k]);
    Object.assign(state, DEFAULT(), s);
    if (cam && !o.keepCam) view3d.setCam(cam);
    sync(); refit = !o.keepCam; if (!o.keepCam) shared.fit(); schedule();
    if (!o.keepHist) { clearTimeout(histT); histT = setTimeout(settle, 0); }
  }
  function undo() { settle(); if (hist.length < 2) return; redo.push(hist.pop()); adopt(JSON.parse(hist[hist.length - 1]), { keepCam: true, keepHist: true }); lock = true; buttons(); }
  function redoIt() { settle(); if (!redo.length) return; const s = redo.pop(); hist.push(s); adopt(JSON.parse(s), { keepCam: true, keepHist: true }); lock = true; buttons(); }
  $('undo').onclick = () => { $('undo').blur(); undo(); };
  $('redo').onclick = () => { $('redo').blur(); redoIt(); };
  addEventListener('keydown', e => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== 'z' || /input|textarea/i.test(document.activeElement.tagName)) return;
    e.preventDefault(); if (e.shiftKey) redoIt(); else undo();
  });

  // ---- Profile ----
  const ptools = cgsUI.choices({ el: '#ptools', value: 'add', cols: 1, onPick: k => editor.setTool(k), items: [
    { key: 'add', name: 'Add a corner', tip: 'click an edge, or beyond the end (A)', icon: g.add },
    { key: 'move', name: 'Move a corner', tip: 'M', icon: g.move },
    { key: 'delete', name: 'Delete a corner', tip: 'D, or right-click', icon: g.del },
    { key: 'rotate', name: 'Turn the profile', tip: 'drag, about the dot', icon: g.rotate },
    { key: 'homothety', name: 'Turn and scale the profile', tip: 'drag, about the dot', icon: g.homothety },
    { key: 'scale', name: 'Scale the profile', tip: 'drag, about the dot', icon: g.scale } ] });
  editor.onTool = t => ptools.set(t);
  const R0 = 0.5, rnd = v => +v.toFixed(4);
  let starOn = false;
  function makeShape(first) { // a regular polygon or a star with as many points; the next change to it is the same undo step
    const n = sides.value, pts = [];
    if (!starOn) for (let k = 0; k < n; k++) pts.push([rnd(R0 * Math.cos(2 * Math.PI * k / n)), rnd(R0 * Math.sin(2 * Math.PI * k / n))]);
    else { const r = 0.05 + 0.9 * inner.value; for (let k = 0; k < 2 * n; k++) { const rad = k % 2 ? R0 * r : R0, an = Math.PI / 2 + Math.PI * k / n; pts.push([rnd(rad * Math.cos(an)), rnd(rad * Math.sin(an))]); } }
    refit = true; editor.setPolygon({ pts }); pswitch.set('open', false);
  }
  const sides = cgsUI.dialKey({ el: '#pshape', name: 'Sides', values: [3, 4, 5, 6, 7, 8, 9, 10, 12, 16, 24], value: 6, polygon: true, fmt: v => v + ' sides',
    onInput: () => makeShape() });
  const inner = cgsUI.arcKey({ el: '#pshape', name: 'Star', value: 0.39, fmt: v => 'inner radius ' + Math.round((0.05 + 0.9 * v) * 100) + '%',
    onInput: () => { starOn = true; makeShape(); } });
  const pacts = $('pacts');
  const act = (box, icon, tip, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'cgs-ib'; b.innerHTML = icon; b.dataset.tip = tip; b.setAttribute('aria-label', tip); b.onclick = e => { b.blur(); fn(e); }; box.appendChild(b); return b; };
  act(pacts, g.G('<path d="M20 5l13 7.5v15L20 35 7 27.5v-15z"/>'), 'Regular polygon', () => { starOn = false; makeShape(); });
  act(pacts, g.star, 'Star', () => { starOn = true; makeShape(); });
  act(pacts, g.segment, 'Segment: a single strip', () => { refit = true; editor.setPolygon({ pts: [[-R0, 0], [R0, 0]], closed: false }); pswitch.set('open', true); });
  const pswitch = cgsUI.switches({ el: '#pswitch', cols: 1, onToggle: (k, on) => { refit = true; editor.setClosed(!on); }, items: [
    { key: 'open', name: 'Open profile', tip: 'its two ends are free edges, without teeth', icon: g.open, on: state.polygon.closed === false } ] });

  // ---- Curve ----
  const cmode = cgsUI.choices({ el: '#cmode', value: state.curve.mode === 'drawn' ? 'drawn' : 'formula', cols: 4, onPick: k => setCurveMode(k), items: [
    { key: 'formula', name: 'Formula', tip: 'x, y, z in terms of t', icon: g.formula },
    { key: 'drawn', name: 'Draw the curve', tip: 'drag its points; click to add one, right-click to remove one', icon: g.draw } ] });
  // how far apart the curve's two ends are, as a fraction of its size (Infinity if it can't be worked out)
  function closeGap(c) {
    try {
      const f = ['x', 'y', 'z', 't0', 't1'].map(k => FTM.compileExpr(c[k])), a = f[3](0), b = f[4](0);
      if (!(Math.abs(b - a) > 1e-3)) return Infinity;
      const ev = t => [f[0](t), f[1](t), f[2](t)], p = ev(a), q = ev(b);
      let size = 0;
      for (let i = 1; i < 12; i++) { const r = ev(a + (b - a) * i / 12); size = Math.max(size, Math.hypot(r[0] - p[0], r[1] - p[1], r[2] - p[2])); }
      const gp = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) / size;
      return Number.isFinite(gp) ? gp : Infinity;
    } catch (e) { return Infinity; }
  }
  // while a number is changed: a value within reach at which the curve closes up
  function snapFor(k) {
    return (make, v, r) => {
      if (state.curve.snap === false) return null;
      const G = u => closeGap(Object.assign({}, state.curve, { [k]: make(u) }));
      let best = v, gb = G(v);
      for (let i = 0; i <= 40; i++) { const u = v - r + 2 * r * i / 40, gg = G(u); if (gg < gb) { gb = gg; best = u; } }
      let lo = best - r / 20, hi = best + r / 20; const ph = (Math.sqrt(5) - 1) / 2;
      for (let i = 0; i < 60; i++) { const a = hi - ph * (hi - lo), b = lo + ph * (hi - lo); if (G(a) < G(b)) hi = b; else lo = a; }
      const u = (lo + hi) / 2;
      return G(u) < 1e-6 && Math.abs(u - v) <= r ? u : null;
    };
  }
  const scrubs = {};
  [['x', 'x(t)'], ['y', 'y(t)'], ['z', 'z(t)'], ['t0', 't from'], ['t1', 't to']].forEach(([k, name]) => {
    scrubs[k] = FTM.Scrub($('in_' + k), { get: () => state.curve[k], set: v => { state.curve[k] = v; refit = true; presets.set(presetOf()); schedule(); }, snap: snapFor(k) });
    $('in_' + k).dataset.tip = name + ': drag a number or turn the wheel on it; click to type'; $('in_' + k).setAttribute('aria-label', name);
  });
  const presetOf = () => { const c = state.curve, p = PRESETS.find(q => q.c.join('|') === [c.x, c.y, c.z, c.t0, c.t1].join('|')); return p ? p.key : null; };
  const presets = cgsUI.choices({ el: '#presets', value: presetOf(), cols: 4, onPick: k => {
    const c = PRESETS.find(q => q.key === k).c; Object.assign(state.curve, { x: c[0], y: c[1], z: c[2], t0: c[3], t1: c[4] });
    Object.values(scrubs).forEach(sc => sc.render()); refit = true; schedule();
  }, items: PRESETS.map(p => {
    const f = p.c.map(FTM.compileExpr);
    return { key: p.key, name: p.name, icon: g.curve(FTM.sampleCurve(f[0], f[1], f[2], f[3](0), f[4](0), 90).P) };
  }) });

  // the curve drawn in space
  const curveEdit = {
    get pts() { return state.curve.pts; },
    get tan() { const c = state.curve; if (!Array.isArray(c.tan)) c.tan = []; while (c.tan.length < c.pts.length) c.tan.push(null); c.tan.length = c.pts.length; return c.tan; },
    before() {}, cancel() {},
    change() { schedule(); },
    commit() { refit = true; schedule(); },
  };
  function ptsFromModel(k) { // anchors for drawing: the current curve, sampled evenly
    const P = model ? model.P : [[0, 0, 0], [1, 0, 0], [2, 1, 0], [3, 1, 1]], out = [];
    for (let i = 0; i <= k; i++) out.push(P[Math.round(i * (P.length - 1) / k)].map(v => +v.toFixed(4)));
    return out;
  }
  function setCurveMode(m, quiet) {
    if (m === 'drawn' && !(state.curve.pts && state.curve.pts.length >= 2)) { state.curve.pts = ptsFromModel(7); state.curve.tan = []; }
    state.curve.mode = m;
    $('formulabox').hidden = m === 'drawn'; $('drawbox').hidden = m !== 'drawn';
    view3d.setEdit(m === 'drawn' ? curveEdit : null);
    if (!quiet) { refit = true; schedule(); }
  }
  act($('drawacts'), g.fromFormula, 'Start again from the formula\u2019s curve', () => {
    state.curve.mode = 'formula'; dirtyA = true; try { stageA(); } catch (e) {}
    state.curve.pts = ptsFromModel(9); state.curve.tan = []; state.curve.mode = 'drawn'; view3d.setEdit(curveEdit); refit = true; schedule();
  });
  act($('drawacts'), g.G('<path d="M6 32L20 8l14 24"/><circle cx="20" cy="8" r="3" fill="currentColor" stroke="none"/>'), 'Sharp corner at the picked point (all points if none is picked); double-click a point does the same', () => view3d.setAnchor('corner'));
  act($('drawacts'), g.G('<path d="M5 30c6-26 24-26 30 0"/><path d="M9 9h22"/><circle cx="20" cy="10.5" r="3" fill="currentColor" stroke="none"/>'), 'Smooth at the picked point (all points if none is picked). Drag a point\u2019s handles to shape it; Alt-drag moves one side only', () => view3d.setAnchor('smooth'));
  act($('drawacts'), g.top, 'Look from the top', () => view3d.setView('top'));
  act($('drawacts'), g.front, 'Look from the front', () => view3d.setView('front'));
  act($('drawacts'), g.side, 'Look from the side', () => view3d.setView('side'));
  // Normal curvature (here) and rulings (Pieces) are one tool seen in two places: the tube colored by how each strip bends,
  // the flat pieces' rulings drawn stronger where it bends more. Either switch turns both on or off.
  function setCurv(on) {
    state.view.curv = view3d.opt.curv = on; state.out.rulings.on = on;
    cview.set('curv', on); fswitch.set('rul', on); view3d.draw(); scheduleB();
  }
  const cview = cgsUI.switches({ el: '#cview', cols: 4, onToggle: (k, on) => { if (k === 'snap') { state.curve.snap = on; touch(); } else setCurv(on); }, items: [
    { key: 'snap', name: 'Snap to closed', tip: 'a number being changed jumps to a value at which the curve closes up', icon: g.snap, on: state.curve.snap !== false },
    { key: 'curv', name: 'Normal curvature', tip: 'color each strip by how sharply it bends in space, red one way, blue the other; with it, the rulings on the flat pieces, stronger where it bends more', icon: g.curvature, on: state.view.curv } ] });
  const nOf = v => Math.round(50 * Math.pow(60, v)), vOfN = n => Math.log(Math.max(50, Math.min(3000, +n || 300)) / 50) / Math.log(60);
  const samples = cgsUI.arcKey({ el: '#cview', name: 'Fineness', value: vOfN(state.curve.n), fmt: v => nOf(v) + ' steps along the curve', onInput: v => { state.curve.n = nOf(v); schedule(); } });

  // ---- Teeth ----
  const amtOf = v => +(8 * v).toFixed(1);
  let varyKey = null;
  const tswitch = cgsUI.switches({ el: '#tswitch', cols: 1, onToggle: (k, on) => { if (k === 'on') state.tooth.on = state.view.teeth3d = view3d.opt.teeth = on; else state.tooth.vary = on; view3d.draw(); scheduleB(); }, items: [
    { key: 'on', name: 'Teeth', tip: 'on the flat pieces and on the tube', icon: g.teethOn, on: state.tooth.on },
    { key: 'vary', name: 'Teeth vary with curvature', tip: 'smaller and closer where the seam bends in the flat piece; the same on both strips at a seam, so they still mesh', icon: g.vary, on: !!state.tooth.vary,
      options(body) { varyKey = cgsUI.arcKey({ el: body, name: 'How much', value: (state.tooth.varyAmt === undefined ? 2 : state.tooth.varyAmt) / 8, fmt: v => 'strength ' + amtOf(v), onInput: v => { state.tooth.varyAmt = amtOf(v); scheduleB(); } }); } } ] });
  const ttools = cgsUI.choices({ el: '#ttools', value: 'add', cols: 1, onPick: k => tedit.setMode(k), items: [
    { key: 'add', name: 'Add a corner to the tooth', tip: 'A', icon: g.add },
    { key: 'move', name: 'Move a corner', tip: 'M', icon: g.move },
    { key: 'delete', name: 'Delete a corner', tip: 'D, or right-click', icon: g.del } ] });
  tedit.onTool = t => ttools.set(t);
  const tmap = cgsUI.choices({ el: '#tmap', value: state.tooth.mode, cols: 1, onPick: k => tedit.setMap(k), items: [
    { key: 'glide', name: 'Glide', tip: 'the teeth on a strip\u2019s other edge are mirrored and shifted half a tooth', icon: g.glide },
    { key: 'rotate', name: 'Rotate', tip: 'the teeth on a strip\u2019s other edge are turned half way round', icon: g.rotateMap } ] });
  act($('tacts'), g.dovetail, 'Dovetail tooth', () => tedit.setPts(FTM.teeth.DOVETAIL.map(p => p.slice())));
  act($('tacts'), g.reset, 'Reset the tooth: shape, width, depth', () => { tedit.reset(); tmap.set(state.tooth.mode); });

  // ---- Pieces ----
  const ftools = cgsUI.choices({ el: '#ftools', value: 'move', cols: 4, onPick: k => flat.setMode(k), items: [
    { key: 'move', name: 'Move a piece', tip: '[ and ] turn it, arrow keys nudge it', icon: g.arrow },
    { key: 'split', name: 'Split a piece', tip: 'click it where it should be cut across', icon: g.split },
    { key: 'hand', name: 'Move the view', icon: cgsUI.icons.hand } ] });
  act($('facts'), g.turnL, 'Turn the picked piece left (Shift: 45\u00b0)', e => { if (!flat.rotateSel(e.shiftKey ? 45 : 5)) cgsUI.toast('Pick a piece first'); });
  act($('facts'), g.turnR, 'Turn the picked piece right (Shift: 45\u00b0)', e => { if (!flat.rotateSel(e.shiftKey ? -45 : -5)) cgsUI.toast('Pick a piece first'); });
  act($('facts'), g.restack, 'Stack all the pieces again', () => { state.layout = {}; refit = true; scheduleB(); });
  act($('facts'), g.heal, 'Undo all splits', () => { state.splits = {}; state.layout = {}; refit = true; scheduleB(); });
  const stepOf = v => +(0.05 * Math.pow(40, v)).toPrecision(2), vOfStep = s => Math.log(Math.max(0.05, Math.min(2, +s || 0.25)) / 0.05) / Math.log(40);
  let rulMode = null, rulStep = null;
  const fswitch = cgsUI.switches({ el: '#fswitch', cols: 4, onToggle: (k, on) => { if (k === 'rul') setCurv(on); else { state.out.cutLabels = on; scheduleB(); } }, items: [
    { key: 'rul', name: 'Rulings', tip: 'the lines that stay straight when a piece is bent into place, stronger where it bends more; with them, the tube colored by normal curvature', icon: g.rulings, on: state.out.rulings.on,
      options(body) {
        const row = document.createElement('div'); row.className = 'ftm-row'; body.appendChild(row);
        const ch = document.createElement('div'); row.appendChild(ch);
        rulMode = cgsUI.choices({ el: ch, value: state.out.rulings.mode, cols: 2, onPick: k => { state.out.rulings.mode = k; scheduleB(); }, items: [
          { key: 'score', name: 'Score', tip: 'edge to edge, green in the export', icon: g.score },
          { key: 'cut', name: 'Cut', tip: 'slits that stop short of the edges, red in the export', icon: g.slit } ] });
        rulStep = cgsUI.arcKey({ el: row, name: 'Spacing', value: vOfStep(state.out.rulings.step), fmt: v => 'every ' + stepOf(v) + ' units', onInput: v => { state.out.rulings.step = stepOf(v); scheduleB(); } });
      } },
    { key: 'labels', name: 'Labels', tip: 'each piece\u2019s name as lines to engrave (blue in the export)', icon: g.labels, on: state.out.cutLabels } ] });

  // ---- Export ----
  const ex = (kind, mime) => act($('exacts'), g.txt(kind.toUpperCase(), 13), 'Export the pieces as ' + kind.toUpperCase(), async () => {
    if (!pieces.length) return cgsUI.toast('Nothing to export');
    const text = FTM['to' + kind.toUpperCase()](pieces, { scale: state.out.scale, unit: state.out.unit });
    if (await cgsUI.saveFile({ slug: SLUG + '-' + kind, name: 'flat-tube.' + kind, types: [{ description: kind.toUpperCase(), accept: { [mime]: ['.' + kind] } }], blob: async () => new Blob([text], { type: mime }) })) cgsUI.toast('Exported');
  });
  ex('svg', 'image/svg+xml'); ex('dxf', 'application/dxf'); ex('eps', 'application/postscript');
  const units = cgsUI.choices({ el: '#units', value: state.out.unit, cols: 3, onPick: k => { state.out.unit = k; touch(); }, items: [
    { key: 'mm', name: 'Millimeters', icon: g.txt('mm', 14) }, { key: 'in', name: 'Inches', icon: g.txt('in', 14) }, { key: 'px', name: 'Pixels', icon: g.txt('px', 14) } ] });
  $('scale').addEventListener('input', e => { const v = +e.target.value; if (v > 0) { state.out.scale = v; touch(); } });

  // ---- File: save / load, saved tray, start again ----
  $('clear').innerHTML = g.clear;
  $('clear').onclick = () => { $('clear').blur(); adopt(Object.assign(DEFAULT(), { cam: DEFAULT_CAM })); };
  const thumb = () => { const cv = $('c3d'), t = document.createElement('canvas'); t.width = t.height = 96; const s = Math.min(cv.width, cv.height);
    t.getContext('2d').drawImage(cv, (cv.width - s) / 2, (cv.height - s) / 2, s, s, 0, 0, 96, 96); return t.toDataURL('image/jpeg', 0.8); };
  const tray = cgsUI.savedTray({ el: '#saved', key: SLUG + '-saved', apply: s => adopt(s), noun: 'tube',
    stock: (FTM.stock || []).map(k => ({ name: k.name, make: () => ({ state: k.state, thumb: k.thumb }) })), stockVersion: (FTM.stock || []).length });
  $('save').onclick = async () => {
    $('save').blur(); tray.add({ ...snapshot(), saved: new Date().toISOString() }, thumb());
    const text = JSON.stringify(snapshot(), null, 1);
    if (await cgsUI.saveFile({ slug: SLUG, name: 'flat-tube.json', types: [{ description: 'Flat Tube Maker tube', accept: { 'application/json': ['.json'] } }], blob: async () => new Blob([text], { type: 'application/json' }) })) cgsUI.toast('Saved');
  };
  $('load').onclick = () => { $('load').blur(); $('file').click(); };
  $('file').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try { const s = JSON.parse(await f.text()); if (!s || !s.polygon || !s.curve) throw 0; adopt(s); cgsUI.toast('Loaded ' + f.name); } catch (err) { cgsUI.toast('No tube in that file'); }
  };

  // every control shows the state
  function sync() {
    Object.values(scrubs).forEach(sc => sc.render());
    presets.set(presetOf()); cmode.set(state.curve.mode === 'drawn' ? 'drawn' : 'formula'); setCurveMode(state.curve.mode === 'drawn' ? 'drawn' : 'formula', true);
    state.view.teeth3d = view3d.opt.teeth = !!state.tooth.on;                       // teeth: one switch for the pieces and the tube
    state.out.rulings.on = state.view.curv = view3d.opt.curv = !!state.view.curv;   // curvature and rulings: one tool
    cview.set('snap', state.curve.snap !== false); cview.set('curv', state.view.curv);
    samples.set(vOfN(state.curve.n));
    pswitch.set('open', state.polygon.closed === false);
    tswitch.set('on', state.tooth.on); tswitch.set('vary', !!state.tooth.vary); varyKey.set((state.tooth.varyAmt === undefined ? 2 : state.tooth.varyAmt) / 8); tmap.set(state.tooth.mode);
    fswitch.set('rul', state.out.rulings.on); fswitch.set('labels', state.out.cutLabels); rulMode.set(state.out.rulings.mode); rulStep.set(vOfStep(state.out.rulings.step));
    units.set(state.out.unit); if (document.activeElement !== $('scale')) $('scale').value = state.out.scale;
  }

  // ---- the stage: the bar between the two views, the two small drawings ----
  const stage = $('stage'), v3 = $('v3d'), div = $('divider');
  const redrawAll = () => { view3d.draw(); flat.draw(); editor.draw(); tedit.draw(); };
  let ratio = +localStorage.getItem(SLUG + '-split') || 0.56;
  const setRatio = r => { ratio = Math.max(0.15, Math.min(0.85, r)); v3.style.flex = ratio + ' 1 0'; $('vflat').style.flex = (1 - ratio) + ' 1 0'; };
  setRatio(ratio);
  div.addEventListener('pointerdown', e => { div.setPointerCapture(e.pointerId); div.classList.add('on'); e.preventDefault(); });
  div.addEventListener('pointermove', e => {
    if (!div.classList.contains('on')) return;
    const r = stage.getBoundingClientRect(), col = getComputedStyle(stage).flexDirection === 'column';
    setRatio(col ? (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width); redrawAll();
  });
  const divUp = () => { div.classList.remove('on'); localStorage.setItem(SLUG + '-split', ratio); };
  div.addEventListener('pointerup', divUp); div.addEventListener('pointercancel', divUp);
  // Each small drawing has a button at its upper right that pops its tools out beside it, in one column (user, 2026-12-27).
  // Button and strip are placed from the drawing's box, so they go with it when it is moved or resized.
  const pops = [['ins_poly', 'btn_poly', 'strip_poly'], ['ins_tooth', 'btn_tooth', 'strip_tooth']].map(ids => ids.map($));
  function follow() {
    { const t = $('ins_tooth'); flat.setPad(matchMedia('(max-width: 700px)').matches || t.offsetTop > 60 ? 0 : t.offsetTop + t.offsetHeight + 14); } // the pieces are fitted under the tooth drawing while it sits at the top
    requestAnimationFrame(() => pops.forEach(([box, btn, strip]) => {
      const view = box.parentElement, t = box.offsetTop, w = box.offsetWidth;
      let l = box.offsetLeft;
      // the tools are always on the drawing's right (user, 2026-12-27: "tools on the right of the panel!"): while they are out,
      // a drawing too near the view's right edge is moved left to make room for them
      if (!strip.hidden) {
        const most = Math.max(4, view.clientWidth - strip.offsetWidth - 22 - w);
        if (l > most) { l = most; Object.assign(box.style, { left: l + 'px', right: 'auto' }); }
      }
      Object.assign(btn.style, { left: l + w - btn.offsetWidth + 12 + 'px', top: t - 12 + 'px' });
      if (strip.hidden) return;
      Object.assign(strip.style, { left: l + w + 18 + 'px', top: Math.max(4, t) + 'px', maxHeight: view.clientHeight - Math.max(4, t) - 8 + 'px' });
    }));
  }
  pops.forEach(([box, btn, strip]) => {
    const key = SLUG + '-' + strip.id;
    const set = on => { strip.hidden = !on; btn.classList.toggle('on', on); localStorage.setItem(key, on ? 1 : 0); follow(); };
    btn.onclick = () => { btn.blur(); set(strip.hidden); };
    set(localStorage.getItem(key) === '1');   // folded away until asked for; remembered
  });
  if (!matchMedia('(max-width: 700px)').matches) {
    cgsUI.resizable({ el: $('cpoly'), key: SLUG + '-profile-size', min: [140, 140], max: [900, 900], onResize: () => { shared.fit(); follow(); } });
    cgsUI.resizable({ el: $('ctooth'), key: SLUG + '-tooth-size', min: [160, 120], max: [900, 700], onResize: () => { shared.fit(); follow(); } });
  }
  // either small drawing is moved by the hand: a drag that starts well away from its path (user, 2026-12-27); its place is remembered
  function movable(box, ed, canvas, key) {
    const view = box.parentElement;
    const place = (l, t) => {
      l = Math.max(8 - box.offsetWidth + 60, Math.min(view.clientWidth - 60, l)); t = Math.max(0, Math.min(view.clientHeight - 60, t));
      Object.assign(box.style, { left: Math.round(l) + 'px', top: Math.round(t) + 'px', right: 'auto' }); follow();
    };
    try { const k = JSON.parse(localStorage.getItem(key)); if (Array.isArray(k)) place(k[0], k[1]); } catch (e) {}
    ed.onAway = (e, click) => {
      const gate = cgsUI.dragGate(e), l0 = box.offsetLeft, t0 = box.offsetTop; let from = null;
      canvas.setPointerCapture(e.pointerId);
      const move = ev => { if (!gate.go(ev)) return; if (!from) { from = gate.from; canvas.classList.add('cgs-dragging'); } place(l0 + ev.clientX - from[0], t0 + ev.clientY - from[1]); };
      const up = ev => {
        canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerup', up); canvas.removeEventListener('pointercancel', up);
        canvas.classList.remove('cgs-dragging');
        if (gate.started) localStorage.setItem(key, JSON.stringify([box.offsetLeft, box.offsetTop]));
        else if (click && ev.type === 'pointerup') click();
      };
      canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    };
    new ResizeObserver(() => { if (box.style.right === 'auto') place(box.offsetLeft, box.offsetTop); }).observe(view);
  }
  movable($('ins_poly'), editor, $('cpoly'), SLUG + '-profile-pos');
  movable($('ins_tooth'), tedit, $('ctooth'), SLUG + '-tooth-pos');
  new ResizeObserver(() => { redrawAll(); follow(); }).observe(stage);

  // ---- standards ----
  // one subpanel at a time (the kit's `single`)
  cgsUI.cpanels({ root: '#cp', key: SLUG + '-panels', defaultOpen: ['file'], single: true });
  cgsUI.fullscreen();
  const copyState = cgsUI.copyState({ name: 'Flat Tube Maker', slug: SLUG, collect: snapshot });
  // Cmd-Opt-{ copies the state too: this app's first shortcut for it (user, 2026-10-30), kept beside the standard Cmd-Opt-C
  addEventListener('keydown', e => { if (e.metaKey && e.altKey && e.code === 'BracketLeft') { e.preventDefault(); copyState(); } }, true);
  window.flatTubeMaker = { collectState: snapshot, applyState: s => adopt(s), view3d };

  view3d.setCam(state.cam || DEFAULT_CAM); delete state.cam;
  flat.setMode('move');
  sync();
  shared.fit(); follow();
  recompute();
})();
