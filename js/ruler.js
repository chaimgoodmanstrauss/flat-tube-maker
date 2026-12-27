// A ruler at the lower right of a drawing, showing a length. Its left end is a knob: grab it and pull to make the ruler
// longer or shorter; it snaps to the nearest round length (.5, 1, 2, 5, 10, 20 ...) when close to one. Left alone it is a
// round length near 80px.
//   r = FTM.Ruler(canvas, { scale() -> screen px per unit, redraw(), key, store })   then r.draw(ctx, W, H) at the end of the drawing
window.FTM = window.FTM || {};
(function () {
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const round125 = u => { // the nearest of 1, 2, 5 x 10^k
    const k = Math.pow(10, Math.floor(Math.log10(u)));
    return [0.5, 1, 2, 5, 10].map(c => c * k).reduce((a, b) => Math.abs(b - u) < Math.abs(a - u) ? b : a);
  };
  FTM.Ruler = function (canvas, o) {
    // st.len: the length the user set, in units (null: a round one near 80px). Drawings whose units agree pass the same store.
    const st = o.store || { len: null }; let drag = false, over = false, grab = 0;
    try { const v = +localStorage.getItem(o.key); if (v > 0) st.len = v; } catch (e) {}
    const size = () => { const r = canvas.getBoundingClientRect(); return [r.width, r.height]; };
    function cur(W) {
      const s = o.scale(); if (!(s > 0) || !isFinite(s)) return null;
      let L = st.len; if (L === null || L * s < 16 || L * s > W - 30) L = round125(80 / s);
      return { L, px: L * s, s };
    }
    function draw(ctx, W, H) {
      const c = cur(W); if (!c) return;
      const x1 = W - 14, x0 = x1 - c.px, y = H - 16, col = over || drag ? css('--vertex') : css('--axis');
      ctx.save(); ctx.strokeStyle = ctx.fillStyle = col; ctx.lineWidth = over || drag ? 2.5 : 1.8; ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.moveTo(x1, y - 5); ctx.lineTo(x1, y + 5); ctx.stroke();
      ctx.beginPath(); ctx.arc(x0, y, over || drag ? 6.5 : 5, 0, 7); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke(); ctx.fillStyle = col;   // the knob to grab
      ctx.font = `16.5px ${css('--cgs-font')}`; ctx.textAlign = 'right'; ctx.fillText(String(+c.L.toPrecision(3)), x1, y - 9);
      ctx.restore();
    }
    const mouse = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    function hit(e) {
      const [W, H] = size(), c = cur(W), [x, y] = mouse(e);
      return !!c && Math.hypot(x - (W - 14 - c.px), y - (H - 16)) < 14;   // on the knob at its left end
    }
    // listeners in the capture phase: the ruler takes a press on it before the drawing's own tools see it
    canvas.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !hit(e)) return;
      const [W] = size();
      grab = mouse(e)[0] - (W - 14 - cur(W).px);   // where on the knob it was caught, so the ruler doesn't jump
      e.stopImmediatePropagation(); e.preventDefault(); drag = true; canvas.setPointerCapture(e.pointerId);
    }, true);
    canvas.addEventListener('pointermove', e => {
      if (drag) {
        e.stopImmediatePropagation();
        const [W] = size(), s = o.scale(), [x] = mouse(e);
        let u = Math.max(16, Math.min(W - 30, W - 14 - (x - grab))) / s;
        const n = round125(u); if (Math.abs(n - u) * s < 10) u = n;   // close to a round length: take it
        st.len = u; o.redraw(); return;
      }
      const h = hit(e);
      if (h) { e.stopImmediatePropagation(); canvas.style.cursor = 'ew-resize'; }
      if (h !== over) { over = h; if (!h) canvas.style.cursor = ''; o.redraw(); }
    }, true);
    const up = e => { if (!drag) return; e.stopImmediatePropagation(); drag = false; try { localStorage.setItem(o.key, st.len); } catch (err) {} o.redraw(); };
    canvas.addEventListener('pointerup', up, true); canvas.addEventListener('pointercancel', up, true);
    canvas.addEventListener('pointerleave', () => { if (over) { over = false; canvas.style.cursor = ''; o.redraw(); } });
    return { draw, get length() { const c = cur(size()[0]); return c && c.L; } };
  };
})();
