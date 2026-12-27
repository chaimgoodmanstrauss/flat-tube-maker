// Middle panel: rotatable 3D view (canvas 2D, painter's algorithm). Z is up. Also the tool for drawing the curve in
// space: its control points are dragged in the plane of the screen (turn the view to move them in depth).
window.FTM = window.FTM || {};
(function () {
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  FTM.View3D = function (canvas) {
    const cam = { yaw: -0.7, pitch: 0.55, zoom: 1 };
    const opt = { teeth: false, curv: false };
    let model = null, teeth = [], center = [0, 0, 0], R = 1, hold = false;
    let edit = null, sel = -1; // edit = { pts, change(), commit(), before() }: the drawn curve's control points

    function setModel(m) {
      model = m;
      if (!m) { draw(); return; }
      if (!hold) {
        let lo = [1e300, 1e300, 1e300], hi = [-1e300, -1e300, -1e300];
        const eat = p => { for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); } };
        m.P.forEach(eat); m.Q.forEach(r => r.forEach(eat));
        eat([0, 0, 0]);
        center = lo.map((v, k) => (v + hi[k]) / 2);
        R = Math.max(1e-6, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2);
      }
      draw();
    }

    function size() { const r = canvas.getBoundingClientRect(); return [Math.max(10, Math.round(r.width)), Math.max(10, Math.round(r.height))]; }
    function proj(W, H) {
      const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
      const D = 3.2 * R, k = Math.min(W, H) / (2.3 * R) * cam.zoom;
      return p => {
        const x = p[0] - center[0], y = p[1] - center[1], z = p[2] - center[2];
        const x1 = cy * x - sy * y, y1 = sy * x + cy * y;
        const depth = cp * y1 - sp * z, up = sp * y1 + cp * z;
        const f = D / Math.max(0.05 * D, D + depth);
        return [W / 2 + x1 * f * k, H / 2 - up * f * k, depth, x1, up];
      };
    }
    // the point in space under screen (sx, sy) at a given depth (as returned by proj)
    function unproj(W, H, sx, sy, depth) {
      const cy = Math.cos(cam.yaw), sy_ = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
      const D = 3.2 * R, k = Math.min(W, H) / (2.3 * R) * cam.zoom, f = D / Math.max(0.05 * D, D + depth);
      const x1 = (sx - W / 2) / (f * k), up = (H / 2 - sy) / (f * k);
      const y1 = cp * depth + sp * up, z = -sp * depth + cp * up;
      return [cy * x1 + sy_ * y1 + center[0], -sy_ * x1 + cy * y1 + center[1], z + center[2]];
    }

    // strip color by normal curvature: red where the strip bends one way, blue the other, gray where it is flat in space
    function curvColor(v, lit) {
      const a = Math.min(1, Math.abs(v));
      return `hsl(${v > 0 ? 8 : 215}, ${Math.round(92 * Math.sqrt(a))}%, ${Math.round((0.44 + 0.34 * lit - 0.06 * a) * 100)}%)`;
    }

    function draw() {
      const { ctx, w: W, h: H } = FTM.fitCanvas(canvas);
      ctx.fillStyle = css('--panel3d'); ctx.fillRect(0, 0, W, H);
      if (!model) return;
      const pr = proj(W, H);
      // world axes
      const L = R * 0.35, o = pr([0, 0, 0]);
      [[[L, 0, 0], '#d44', 'x'], [[0, L, 0], '#2a2', 'y'], [[0, 0, L], '#36d', 'z']].forEach(([e, c, n]) => {
        const q = pr(e); ctx.strokeStyle = c; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
        ctx.fillStyle = c; ctx.font = `11px ${getComputedStyle(document.documentElement).getPropertyValue('--cgs-font')}`; ctx.fillText(n, q[0] + 3, q[1] - 3);
      });
      const { P, Q } = model, m = Q.length, N = P.length - 1, ne = model.closed === false ? m - 1 : m;
      if (m) {
        const S = Q.map(r => r.map(pr));
        const faces = [];
        let kmax = 0;
        if (opt.curv && model.kn) { const all = model.kn.flat().map(Math.abs).sort((a, b) => a - b); kmax = all[Math.floor(0.97 * (all.length - 1))] || 0; }
        for (let j = 0; j < ne; j++) {
          const a = S[j], b = S[(j + 1) % m];
          for (let i = 0; i < N; i++) {
            const p0 = a[i], p1 = b[i], p2 = b[i + 1], p3 = a[i + 1];
            faces.push([p0, p1, p2, p3, j, (p0[2] + p1[2] + p2[2] + p3[2]) / 4, i]);
          }
        }
        // teeth: one flat polygon each, in the extension of its own strip's surface
        if (opt.teeth) for (const t of teeth) { const q = t.pts.map(pr); faces.push({ q, j: t.edge, z: q.reduce((s, p) => s + p[2], 0) / q.length }); }
        faces.sort((x, y) => (y.z === undefined ? y[5] : y.z) - (x.z === undefined ? x[5] : x.z));
        for (const f of faces) {
          if (f.q) {
            ctx.beginPath(); f.q.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath();
            ctx.fillStyle = opt.curv ? 'hsl(0,0%,80%)' : FTM.pieceColor(f.j, 0.72); ctx.fill(); ctx.strokeStyle = opt.curv ? 'hsl(0,0%,45%)' : FTM.pieceColor(f.j, 0.35); ctx.lineWidth = 0.8; ctx.stroke();
            continue;
          }
          const [p0, p1, p2, p3] = f;
          // view-space normal's component toward the viewer approximated from screen-space winding area
          const ar = Math.abs((p2[0] - p0[0]) * (p3[1] - p1[1]) - (p2[1] - p0[1]) * (p3[0] - p1[0])) / 2;
          const e1 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) * Math.hypot(p3[0] - p0[0], p3[1] - p0[1]) + 1e-9;
          const lf = Math.min(1, ar / e1), lit = 0.38 + 0.5 * lf;
          ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.lineTo(p3[0], p3[1]); ctx.closePath();
          if (opt.curv && model.kn) { const kn = model.kn[f[4]]; ctx.fillStyle = ctx.strokeStyle = curvColor(kmax ? (kn[f[6]] + kn[f[6] + 1]) / 2 / kmax : 0, lf); }
          else ctx.fillStyle = ctx.strokeStyle = FTM.pieceColor(f[4], lit);
          ctx.fill(); ctx.lineWidth = 0.6; ctx.stroke();
        }
      }
      // center curve
      const C = P.map(pr);
      ctx.strokeStyle = '#e33'; ctx.lineWidth = 2; ctx.beginPath();
      C.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke();
      ctx.fillStyle = '#2a8'; ctx.beginPath(); ctx.arc(C[0][0], C[0][1], 4, 0, 7); ctx.fill();
      ctx.fillStyle = '#e33'; ctx.beginPath(); ctx.arc(C[N][0], C[N][1], 4, 0, 7); ctx.fill();
      // drawn curve: control points, each with a drop line to the plane z = 0 to show where it is in depth
      if (edit) {
        edit.pts.forEach((p, i) => {
          const s = pr(p), g = pr([p[0], p[1], 0]);
          ctx.strokeStyle = 'rgba(120,120,120,.55)'; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
          ctx.beginPath(); ctx.moveTo(s[0], s[1]); ctx.lineTo(g[0], g[1]); ctx.stroke(); ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(120,120,120,.55)'; ctx.beginPath(); ctx.arc(g[0], g[1], 2, 0, 7); ctx.fill();
          ctx.beginPath(); ctx.arc(s[0], s[1], i === sel ? 7 : 5, 0, 7);
          ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = i === sel ? '#e33' : '#222'; ctx.lineWidth = 2; ctx.stroke();
        });
      }
    }

    const mouse = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    function hitPt(x, y) {
      if (!edit) return -1;
      const [W, H] = size(), pr = proj(W, H);
      let best = -1, bd = 12;
      edit.pts.forEach((p, i) => { const s = pr(p), d = Math.hypot(s[0] - x, s[1] - y); if (d < bd) { bd = d; best = i; } });
      return best;
    }
    function removePt(i) {
      if (!edit || edit.pts.length <= 2 || i < 0) return;
      edit.before(); edit.pts.splice(i, 1); sel = -1; edit.change(); edit.commit();
    }
    // a click in draw mode: on the curve it puts a control point in there, elsewhere it carries the curve on to that
    // spot, at the depth of the curve's last point
    function clickAdd(x, y) {
      const [W, H] = size(), pr = proj(W, H);
      let bi = -1, bd = 9;
      if (model) model.P.forEach((p, i) => { const s = pr(p), d = Math.hypot(s[0] - x, s[1] - y); if (d < bd) { bd = d; bi = i; } });
      edit.before();
      if (bi >= 0 && edit.tau) {
        const u = bi / (model.P.length - 1) * edit.tau[edit.tau.length - 1];
        let k = 0; while (k < edit.tau.length - 2 && u > edit.tau[k + 1]) k++;
        edit.pts.splice(k + 1, 0, model.P[bi].slice()); sel = k + 1;
      } else {
        const last = edit.pts[edit.pts.length - 1];
        edit.pts.push(unproj(W, H, x, y, pr(last)[2])); sel = edit.pts.length - 1;
      }
      edit.change(); edit.commit();
    }

    let op = null;
    canvas.addEventListener('contextmenu', e => { if (edit) { e.preventDefault(); removePt(hitPt(...mouse(e))); } });
    canvas.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const [x, y] = mouse(e), i = hitPt(x, y);
      if (i >= 0) {
        const [W, H] = size();
        sel = i; edit.before(); hold = true;
        op = { type: 'pt', i, depth: proj(W, H)(edit.pts[i])[2] };
      } else op = { type: 'orbit', last: [e.clientX, e.clientY], start: [e.clientX, e.clientY], moved: false };
      canvas.setPointerCapture(e.pointerId); draw();
    });
    canvas.addEventListener('pointermove', e => {
      if (!op) { if (edit) canvas.style.cursor = hitPt(...mouse(e)) >= 0 ? 'move' : ''; return; }
      if (op.type === 'pt') {
        const [W, H] = size(), [x, y] = mouse(e);
        edit.pts[op.i] = unproj(W, H, x, y, op.depth); op.moved = true; edit.change();
        return;
      }
      if (!op.moved && Math.hypot(e.clientX - op.start[0], e.clientY - op.start[1]) < 5) return;
      op.moved = true;
      cam.yaw += (e.clientX - op.last[0]) * 0.008;
      cam.pitch = Math.max(-1.55, Math.min(1.55, cam.pitch + (e.clientY - op.last[1]) * 0.008));
      op.last = [e.clientX, e.clientY]; draw();
    });
    const up = e => {
      const o = op; op = null;
      if (!o) return;
      if (o.type === 'pt') { hold = false; if (o.moved) edit.commit(); else edit.cancel(); }
      else if (!o.moved && edit && e.type === 'pointerup') clickAdd(...mouse(e));
    };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', e => {
      e.preventDefault(); cam.zoom = Math.max(0.1, Math.min(60, cam.zoom * Math.exp(-e.deltaY * 0.0015))); draw();
    }, { passive: false });
    document.addEventListener('keydown', e => {
      if (!edit || sel < 0 || !canvas.offsetParent || /input|textarea|select/i.test(document.activeElement.tagName)) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { removePt(sel); e.preventDefault(); }
    });

    return {
      draw, setModel, opt,
      setTeeth(t) { teeth = t; draw(); },
      getCam: () => ({ ...cam }), setCam(c) { if (c) Object.assign(cam, c); },
      setEdit(ed) { edit = ed; sel = -1; canvas.style.cursor = ''; draw(); },
      setView(name) { Object.assign(cam, { top: { yaw: 0, pitch: 1.55 }, front: { yaw: 0, pitch: 0 }, side: { yaw: Math.PI / 2, pitch: 0 } }[name]); draw(); },
    };
  };
})();
