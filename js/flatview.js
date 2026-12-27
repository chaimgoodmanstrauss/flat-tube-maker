// Flat pieces view: the unfolded pieces in the plane. Tools: move (drag a piece; well away from every piece it is the
// hand), split (click a piece to cut it across at the nearest s = multiple of toothwidth/2), hand (drag the view).
// [ and ] turn the picked piece, the arrow keys nudge it.
window.FTM = window.FTM || {};
(function () {
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  function inPoly(p, pts) {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }
  function segDist(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
    return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
  }

  // cb: { split(piece, s), placed(piece), hover(edge | null) }
  FTM.FlatView = function (canvas, cb) {
    const host = canvas.parentElement;
    const v = { cx: 0, cy: 0, s: 10 };
    let curv = null;
    let padTop = 0; // screen px at the top kept clear when fitting (the tooth drawing sits there)
    let space = false, pieces = [], mode = 'move', sel = null, op = null, hov = null, away = true;

    const toScr = (p, W, H) => [W / 2 + (p[0] - v.cx) * v.s, H / 2 - (p[1] - v.cy) * v.s];
    const toWorld = (x, y) => { const r = canvas.getBoundingClientRect(); return [v.cx + (x - r.width / 2) / v.s, v.cy - (y - r.height / 2) / v.s]; };
    const mouse = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

    function fit() {
      const r = canvas.getBoundingClientRect();
      if (!pieces.length) return;
      const all = [];
      pieces.forEach(pc => all.push([pc.bbox.x0, pc.bbox.y0], [pc.bbox.x1, pc.bbox.y1]));
      const b = FTM.bbox(all);
      const pad = padTop < 0.5 * r.height ? padTop : 0;
      v.s = 0.88 * Math.min(r.width / Math.max(b.w, 1e-9), (r.height - pad) / Math.max(b.h, 1e-9));
      v.cx = (b.x0 + b.x1) / 2; v.cy = (b.y0 + b.y1) / 2 + pad / 2 / v.s;
      draw();
    }
    function setPieces(p, refit) { pieces = p; if (sel && !p.some(q => q.key === sel)) sel = null; if (refit) fit(); else draw(); }
    const pieceAt = w => { for (let i = pieces.length - 1; i >= 0; i--) if (inPoly(w, pieces[i].paths[0].pts)) return pieces[i]; return null; };
    // is w at least px screen pixels from every piece?
    function isAway(w, px) {
      const d = px / v.s;
      for (const pc of pieces) {
        const b = pc.bbox;
        if (w[0] < b.x0 - d || w[0] > b.x1 + d || w[1] < b.y0 - d || w[1] > b.y1 + d) continue;
        const pts = pc.paths[0].pts;
        if (inPoly(w, pts)) return false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) if (segDist(w, pts[i], pts[j]) < d) return false;
      }
      return true;
    }
    const cursor = () => { host.classList.toggle('cgs-pan', space || mode === 'hand' || (mode === 'move' && away)); };

    function draw() {
      const { ctx, w: W, h: H } = FTM.fitCanvas(canvas);
      ctx.fillStyle = css('--panel'); ctx.fillRect(0, 0, W, H);
      ctx.font = `16.5px ${getComputedStyle(document.documentElement).getPropertyValue('--cgs-font')}`;
      pieces.forEach(pc => {
        const isSel = pc.key === sel;
        for (const path of pc.paths) {
          if (path.layer === 'CENTER') continue;
          ctx.beginPath();
          path.pts.forEach((p, i) => { const s = toScr(p, W, H); i ? ctx.lineTo(s[0], s[1]) : ctx.moveTo(s[0], s[1]); });
          if (path.closed) ctx.closePath();
          if (path.layer === 'CUT') { ctx.fillStyle = FTM.pieceColor(pc.edge, 0.88); ctx.fill(); }
          const rl = path.layer === 'SCORE' || path.layer === 'SLIT';
          ctx.strokeStyle = path.layer === 'CUT' ? FTM.pieceColor(pc.edge, 0.3) : path.layer === 'OVERLAP' ? '#e60' : path.layer === 'SCORE' ? '#0a0' : path.layer === 'SLIT' ? '#e22' : '#06f';
          ctx.lineWidth = rl ? 0.8 : path.layer === 'OVERLAP' ? 1.8 : isSel ? 2.8 : 1.3;
          if (rl && curv !== null) { // stronger where the strip bends more, red one way and blue the other
            const a = curv ? Math.pow(Math.min(1, Math.abs(path.k || 0) / curv), 0.55) : 0;
            ctx.lineWidth = 0.7 + 3.2 * a; ctx.strokeStyle = `hsl(${path.k > 0 ? 4 : 222}, ${Math.round(100 * Math.min(1, 1.3 * a))}%, ${Math.round(72 - 30 * a)}%)`;
          }
          ctx.stroke();
        }
      });
      if (api.overlay) api.overlay(ctx, W, H);
    }

    canvas.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const [x, y] = mouse(e), w = toWorld(x, y), pc = pieceAt(w);
      const far = isAway(w, 20);
      if (space || mode === 'hand' || (mode === 'move' && !pc && far)) {
        op = { type: 'pan', gate: cgsUI.dragGate(e), last: null, clear: mode === 'move' && !space };
      } else if (mode === 'move' && pc) {
        sel = pc.key; op = { type: 'drag', pc, last: w }; draw();
      } else if (mode === 'split' && pc) {
        const l = pc.toLocal(w), A = pc.local.A, B = pc.local.B;
        let best = -1, bd = Infinity;
        for (let k = 0; k < A.length; k++) { const d = segDist(l, A[k], B[k]); if (d < bd) { bd = d; best = k; } }
        if (best >= 0) cb.split(pc, pc.sv[best]);
        return;
      } else return;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      if (!op) {
        const w = toWorld(...mouse(e)), pc = pieceAt(w), h = pc ? pc.edge : null;
        away = !pc && isAway(w, 20); cursor();
        if (h !== hov) { hov = h; cb.hover && cb.hover(h); }
        return;
      }
      if (op.type === 'pan') {
        if (!op.gate.go(e)) return;
        if (!op.last) { op.last = op.gate.from; host.classList.add('cgs-dragging'); }
        v.cx -= (e.clientX - op.last[0]) / v.s; v.cy += (e.clientY - op.last[1]) / v.s; op.last = [e.clientX, e.clientY];
      } else { const w = toWorld(...mouse(e)); op.pc.xf.x += w[0] - op.last[0]; op.pc.xf.y += w[1] - op.last[1]; op.last = w; op.pc.apply(); op.moved = true; }
      draw();
    });
    const up = () => {
      if (op && op.type === 'drag' && op.moved) cb.placed(op.pc);
      if (op && op.type === 'pan' && !op.gate.started && op.clear && sel) { sel = null; draw(); } // a click well away from everything lets go of the piece
      op = null; host.classList.remove('cgs-dragging');
    };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', () => { if (hov !== null) { hov = null; cb.hover && cb.hover(null); } });
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      const [x, y] = mouse(e), r = canvas.getBoundingClientRect();
      const wx = v.cx + (x - r.width / 2) / v.s, wy = v.cy - (y - r.height / 2) / v.s;
      v.s = Math.max(1e-4, v.s * Math.exp(-e.deltaY * 0.0015));
      v.cx = wx - (x - r.width / 2) / v.s; v.cy = wy + (y - r.height / 2) / v.s;
      draw();
    }, { passive: false });

    const picked = () => pieces.find(p => p.key === sel);
    function rotateSel(deg) {
      const pc = picked(); if (!pc) return false;
      pc.xf.rot += deg * Math.PI / 180; pc.apply(); cb.placed(pc); draw(); return true;
    }
    document.addEventListener('keydown', e => {
      if (/input|textarea|select/i.test(document.activeElement.tagName)) return;
      if (e.key === ' ') { space = true; cursor(); e.preventDefault(); return; }
      if (e.key === '[') rotateSel(e.shiftKey ? 45 : 5); else if (e.key === ']') rotateSel(e.shiftKey ? -45 : -5);
    });
    document.addEventListener('keyup', e => { if (e.key === ' ') { space = false; cursor(); } });
    window.addEventListener('blur', () => { space = false; cursor(); });
    // arrow keys nudge the picked piece: 1 screen px, Shift 10
    cgsUI.nudge({
      onNudge(dx, dy) { const pc = picked(); if (!pc) return false; pc.xf.x += dx / v.s; pc.xf.y -= dy / v.s; pc.apply(); draw(); },
      onEnd() { const pc = picked(); if (pc) cb.placed(pc); },
    });

    const api = {
      draw, setPieces, fit, rotateSel,
      get scale() { return v.s; },
      // curv: rulings drawn by the strip's normal curvature there (kmax = the curvature shown strongest), as the tube's colors
      setCurv(on, kmax) { curv = on ? kmax || 0 : null; draw(); },
      get picked() { return sel; },
      setPad(top) { padTop = top; },
      setMode(m) { mode = m; canvas.dataset.mode = m; cursor(); },
    };
    return api;
  };
})();
