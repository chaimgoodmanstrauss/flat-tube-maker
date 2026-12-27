// Left panel: polygon editor (add / move / delete vertex), fixed origin at panel center.
window.FTM = window.FTM || {};
(function () {
  FTM.fitCanvas = function (canvas) {
    const dpr = window.devicePixelRatio || 1;
    const r = canvas.getBoundingClientRect();
    const w = Math.max(10, Math.round(r.width)), h = Math.max(10, Math.round(r.height));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  };

  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  function segInter(p, q, r, s) {
    const o = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const d1 = o(p, q, r), d2 = o(p, q, s), d3 = o(r, s, p), d4 = o(r, s, q);
    return d1 * d2 < 0 && d3 * d4 < 0;
  }
  FTM.selfIntersects = function (pts, open) {
    const n = pts.length, ne = open ? n - 1 : n;
    for (let i = 0; i < ne; i++) for (let j = i + 2; j < ne; j++) {
      if (!open && i === 0 && j === n - 1) continue;
      if (segInter(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) return true;
    }
    return false;
  };

  // view: { s } pixels per unit, shared with the tooth drawing so that their units agree (view.changed() redraws both)
  FTM.PolyEditor = function (canvas, state, onChange, view) {
    view = view || { s: 160 };   // the origin is always the center of the drawing
    let sel = -1; // the picked corner: the one last pressed or added
    let neg = [], mode = 'add', hover = -1, drag = -1, xform = null, xs = null, inside = false, bad = false;
    // Resting on a corner (user, 2026-12-27): after REST_TURN ms the pointer becomes a shallow arc about the origin mark and a
    // drag turns the whole profile; after REST_HOMO ms a shallow piece of spiral, and a drag turns and scales it (homothety).
    // Moving off the corner puts things back. Before that, a drag moves the corner as ever.
    const REST_TURN = 700, REST_HOMO = 1800;
    let rest = null, restT = [], mpos = null; // rest: 'rotate' | 'homothety' while the pointer has rested on a corner
    function setRest(k) { rest = k; canvas.style.cursor = k ? 'none' : ''; draw(); }
    function restOn(i) { // the pointer came onto corner i (or left: i < 0)
      restT.forEach(clearTimeout); restT = [];
      if (rest) setRest(null);
      if (i >= 0 && mode !== 'delete' && !xform) restT = [setTimeout(() => setRest('rotate'), REST_TURN), setTimeout(() => setRest('homothety'), REST_HOMO)];
    }
    const poly = () => state.polygon;
    const isOpen = () => state.polygon.closed === false;
    const toScr = (p, W, H) => [W / 2 + p[0] * view.s, H / 2 - p[1] * view.s];
    const toWorld = (x, y, W, H) => [(x - W / 2) / view.s, -(y - H / 2) / view.s];

    function size() { const r = canvas.getBoundingClientRect(); return [r.width, r.height]; }
    function mouse(e) { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
    function hit(x, y) {
      const [W, H] = size(); const pts = poly().pts;
      for (let i = pts.length - 1; i >= 0; i--) { const s = toScr(pts[i], W, H); if (Math.hypot(s[0] - x, s[1] - y) < 11) return i; }
      return -1;
    }
    function nearestEdge(x, y) {
      const [W, H] = size(); const { pts } = poly(); const n = pts.length;
      let best = null;
      for (let j = 0; j < (isOpen() ? n - 1 : n); j++) {
        const a = toScr(pts[j], W, H), b = toScr(pts[(j + 1) % n], W, H);
        const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L2));
        const d = Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y);
        if (d < 9 && (!best || d < best.d)) best = { j, d };
      }
      return best;
    }
    // is (x, y) 20px or more from every corner and edge?
    function away(x, y) {
      const [W, H] = size(); const { pts } = poly(); const n = pts.length;
      for (let j = 0; j < n; j++) {
        const a = toScr(pts[j], W, H); if (Math.hypot(a[0] - x, a[1] - y) < 20) return false;
        if (j === n - 1 && isOpen()) break;
        const b = toScr(pts[(j + 1) % n], W, H), dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L2));
        if (Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y) < 20) return false;
      }
      return true;
    }
    function pushUndo() {} // undo is the app's: it keeps whole states
    // A new corner put down away from every edge. Closed profile: after the last corner. Open profile: it carries on from
    // the picked end (the corner last pressed or added), if that is an end; with no end picked, from the nearer end.
    function addEnd(w) {
      const pts = poly().pts, n = pts.length;
      let first = false;
      if (isOpen() && n) {
        const d = q => Math.hypot(q[0] - w[0], q[1] - w[1]);
        first = sel === 0 ? true : sel === n - 1 ? false : d(pts[0]) < d(pts[n - 1]);
      }
      if (first) { pts.unshift(w); sel = 0; } else { pts.push(w); sel = pts.length - 1; }
      return sel;
    }
    function remove(i) {
      if (poly().pts.length <= 2) return;
      pushUndo(); poly().pts.splice(i, 1); hover = -1; sel = sel === i ? -1 : sel > i ? sel - 1 : sel; onChange();
    }

    canvas.addEventListener('contextmenu', e => { e.preventDefault(); const [x, y] = mouse(e); const i = hit(x, y); if (i >= 0) remove(i); });
    canvas.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const [x, y] = mouse(e), [W, H] = size(), P = poly();
      // well away from the path the pointer is the hand, whatever tool is picked (the turn / homothety / scale tools too:
      // they work from a drag that starts on or near the path): a drag there moves the whole drawing (the app does it);
      // a click there still adds a corner with the add tool
      if (api.onAway && away(x, y)) {
        api.onAway(e, mode === 'add' && !xform ? () => { addEnd(toWorld(x, y, W, H)); onChange(); } : null);
        return;
      }
      if (xform) {
        const w = toWorld(x, y, W, H), r = Math.hypot(w[0], w[1]);
        if (r < 1e-6) return;
        pushUndo(); xs = { a: Math.atan2(w[1], w[0]), r, pts: P.pts.map(p => p.slice()) };
        canvas.setPointerCapture(e.pointerId); return;
      }
      const i = hit(x, y);
      if (rest && i >= 0) { // rested on a corner: this drag turns (or turns and scales) the whole profile about the origin
        const w = toWorld(x, y, W, H), r = Math.hypot(w[0], w[1]);
        restT.forEach(clearTimeout); restT = [];
        if (r > 1e-6) { xs = { a: Math.atan2(w[1], w[0]), r, pts: P.pts.map(p => p.slice()), kind: rest }; canvas.setPointerCapture(e.pointerId); }
        return;
      }
      restT.forEach(clearTimeout); restT = [];
      if (mode === 'delete') { if (i >= 0) remove(i); return; }
      if (mode === 'move' && i < 0) return;
      pushUndo();
      if (i >= 0) { drag = sel = i; draw(); }
      else { // add
        const w = toWorld(x, y, W, H), np = w;
        const ed = nearestEdge(x, y);
        if (ed) { P.pts.splice(ed.j + 1, 0, np); drag = sel = ed.j + 1; }
        else drag = addEnd(np);
        onChange();
      }
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      const [x, y] = mouse(e), [W, H] = size();
      mpos = [x, y];
      if (xs) {
        const kind = xs.kind || xform;
        const w = toWorld(x, y, W, H), r = Math.hypot(w[0], w[1]), da = kind === 'scale' ? 0 : Math.atan2(w[1], w[0]) - xs.a;
        const k = kind === 'rotate' ? 1 : Math.max(0.02, r / xs.r), c = Math.cos(da) * k, s = Math.sin(da) * k;
        poly().pts = xs.pts.map(p => [c * p[0] - s * p[1], s * p[0] + c * p[1]]);
        onChange();
      } else if (drag >= 0) {
        const w = toWorld(x, y, W, H);
        poly().pts[drag] = w;
        onChange();
      } else {
        const h = hit(x, y);
        canvas.classList.toggle('cgs-pan', !!api.onAway && away(x, y));
        if (h !== hover) { hover = h; restOn(h); draw(); } else if (rest) draw();
      }
    });
    const end = () => { const was = xs && xs.kind; drag = -1; xs = null; if (was) { hover = -1; setRest(null); } };
    canvas.addEventListener('pointerenter', () => { inside = true; });
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', () => { inside = false; hover = -1; if (!xs) restOn(-1); draw(); });
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      view.s = Math.max(8, Math.min(5000, view.s * Math.exp(-e.deltaY * 0.0015)));
      if (view.changed) view.changed(); else draw();
    }, { passive: false });

    document.addEventListener('keydown', e => {
      if (!inside || e.metaKey || e.ctrlKey || e.altKey || /input|textarea|select/i.test(document.activeElement.tagName)) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { if (hover >= 0) remove(hover); }
      else if (e.key === 'a') api.setTool('add', true); else if (e.key === 'm') api.setTool('move', true); else if (e.key === 'd') api.setTool('delete', true);
    });

    function draw() {
      if (!canvas.offsetParent || !(view.s > 0)) return; // not on screen (its subpanel is folded), or no scale yet
      const { ctx, w: W, h: H } = FTM.fitCanvas(canvas);
      ctx.fillStyle = css('--panel'); ctx.fillRect(0, 0, W, H);
      const ox = W / 2, oy = H / 2;
      // negative-volume region: cross-section points past the center of curvature at some sample
      if (neg.length) {
        const R = Math.hypot(W, H) / 2 / view.s, hp = neg.filter(q => q.c < R * Math.hypot(q.a, q.b));
        if (hp.length) {
          const st = 3; ctx.fillStyle = 'rgba(220,60,60,.28)';
          for (let y = 0; y < H; y += st) {
            const v = -(y + st / 2 - H / 2) / view.s;
            for (let x = 0, run = -1; x <= W; x += st) {
              let bad = false;
              if (x < W) { const u = (x + st / 2 - W / 2) / view.s; for (const q of hp) if (q.a * u + q.b * v + q.c < 0) { bad = true; break; } }
              if (bad && run < 0) run = x; else if (!bad && run >= 0) { ctx.fillRect(run, y, x - run, st); run = -1; }
            }
          }
        }
      }
      // origin
      ctx.fillStyle = css('--axis'); ctx.beginPath(); ctx.arc(ox, oy, 4, 0, 7); ctx.fill();
      // polygon: edges and vertices only
      const { pts } = poly(), n = pts.length;
      bad = FTM.selfIntersects(pts, isOpen());
      if (n) {
        const sp = pts.map(p => toScr(p, W, H));
        ctx.beginPath(); sp.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
        if (!isOpen()) ctx.closePath();
        ctx.strokeStyle = bad ? '#d33' : css('--poly'); ctx.lineWidth = 1.5; ctx.stroke();
        sp.forEach((p, i) => {
          ctx.beginPath(); ctx.arc(p[0], p[1], i === hover || i === drag ? 6 : 4, 0, 7);
          ctx.fillStyle = css('--vertex'); ctx.fill();
          if (i === sel) { ctx.beginPath(); ctx.arc(p[0], p[1], 8.5, 0, 7); ctx.strokeStyle = css('--vertex'); ctx.lineWidth = 1.5; ctx.stroke(); } // the picked corner
        });
      }
      // the pointer after resting on a corner: a shallow arc about the origin (turn), or a shallow piece of spiral (turn and scale)
      if (rest && mpos) {
        const dx = mpos[0] - ox, dy = mpos[1] - oy, R = Math.hypot(dx, dy), a0 = Math.atan2(dy, dx);
        if (R > 8) {
          const half = Math.min(0.7, 30 / R), kk = rest === 'homothety' ? 0.38 : 0, pt = t => { const r = R * Math.exp(kk * t); return [ox + r * Math.cos(a0 + t), oy + r * Math.sin(a0 + t)]; };
          const path = () => { ctx.beginPath(); for (let j = 0; j <= 16; j++) { const q = pt(-half + 2 * half * j / 16); j ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }
            for (const sg of [-1, 1]) { // an arrowhead at each end, along the curve
              const e = pt(sg * half), b = pt(sg * (half - 0.01)), ux = e[0] - b[0], uy = e[1] - b[1], l = Math.hypot(ux, uy) || 1, tx = ux / l, ty = uy / l;
              ctx.moveTo(e[0] - 8 * tx - 5 * ty, e[1] - 8 * ty + 5 * tx); ctx.lineTo(e[0], e[1]); ctx.lineTo(e[0] - 8 * tx + 5 * ty, e[1] - 8 * ty - 5 * tx);
            } };
          ctx.save(); ctx.lineCap = ctx.lineJoin = 'round';
          ctx.strokeStyle = '#fff'; ctx.lineWidth = 5; path(); ctx.stroke();
          ctx.strokeStyle = '#111'; ctx.lineWidth = 2; path(); ctx.stroke();
          ctx.restore();
        }
      }
      if (api.overlay) api.overlay(ctx, W, H);
    }

    const api = {
      draw,
      // a vertex mode and a transform tool exclude each other; either stays selected until another is chosen
      // one tool at a time: add / move / delete a vertex, or rotate / homothety / scale the whole profile about the origin
      setTool(t, tell) {
        if (t === 'add' || t === 'move' || t === 'delete') { mode = t; xform = null; } else xform = t;
        canvas.dataset.mode = xform ? 'xform' : mode;
        if (tell && api.onTool) api.onTool(t);
      },
      get bad() { return bad; },
      setNeg(h) { neg = h; },
      setPolygon(np, noUndo) { if (!noUndo) pushUndo(); state.polygon = np; sel = -1; onChange(); api.fit(); },
      setClosed(c) { pushUndo(); if (c) delete poly().closed; else poly().closed = false; onChange(); },
      // the scale at which the profile fills the drawing (null while the drawing is not on screen)
      fitScale(W0, H0) {
        const [W, H] = W0 ? [W0, H0] : size(); let mx = 0.25, my = 0.25;
        if (W < 20 || H < 20) return null;
        for (const p of poly().pts) { mx = Math.max(mx, Math.abs(p[0])); my = Math.max(my, Math.abs(p[1])); }
        return 0.8 * Math.min(W / 2 / mx, H / 2 / my);
      },
      fit() { if (view.fit) view.fit(); else { const f = api.fitScale(); if (f) view.s = f; draw(); } },
    };
    api.setTool('add');
    return api;
  };

  FTM.pieceColor = function (j, light) {
    const hue = (j * 137.5 + 20) % 360;
    return `hsl(${hue}, 60%, ${Math.round((light === undefined ? 0.6 : light) * 100)}%)`;
  };
})();
