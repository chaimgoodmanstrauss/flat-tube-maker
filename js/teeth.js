// Teeth along the seams, piece splitting, and per-piece placement. Everything is built in strip coordinates (s,t)
// (see FTM.buildStrips) and only then mapped into the flat (FTM.flatPt) or into space (FTM.spacePt).
//
// Tooth (state.tooth): pts = open path [x, y], x as a fraction of the tooth width w (|x| <= 1/2), y >= 0 in model
// units, from (-1/2, 0) to (1/2, 0). With tw = tooth.w, on strip i (width w_i):
//   + edge: tooth(x,y) -> (x tw + k tw,            w_i/2 + y)
//   - edge: tooth(x,y) -> (+-x tw + (k + 1/2) tw, -w_i/2 - y)   (+ glide, - rotate)
// Only whole cells inside the piece are used: no teeth at the strip ends or across a split.
window.FTM = window.FTM || {};
(function () {
  const TT = FTM.teeth = {};

  // default: a dovetail centered on x = 0, neck +-1/4, head +-0.45, height 0.4
  TT.DOVETAIL = [[-0.5, 0], [-0.25, 0], [-0.25, 0.1], [-0.45, 0.2], [-0.45, 0.4], [0.45, 0.4], [0.45, 0.2], [0.25, 0.1], [0.25, 0], [0.5, 0]];
  TT.OVERLAP = 0.25; // arc length of the overlap flap past a split
  TT.defaults = () => ({ on: true, w: 1, D: 0.5, mode: 'glide', pts: TT.DOVETAIL.map(p => p.slice()) });

  // ---- teeth that vary with the seam's curvature ----
  // A seam is one curve in space, but it has a different (geodesic) curvature in each of the two strips that meet
  // there. So the tooth cells are laid out per seam, not per strip: sigma(s) = integral of rho ds, with
  // rho = 1 + amount * tw * max(|kg| in either strip), and the cells are uniform in sigma. Both strips at a seam use
  // the same sigma, so cell k on one still sits exactly between cells k and k+1 of the other, however rho varies.
  // A tooth in a cell is scaled by 1/rho (at the cell's center) in height as well as width.
  function edgeKg(st, sd) { // flat (geodesic) curvature of the edge t = sd w/2, per curve sample
    const n = st.S.length, t = sd * st.w / 2, iv = [];
    const F = k => [st.m[k][0] + t * Math.cos(st.ang[k]), st.m[k][1] + t * Math.sin(st.ang[k])];
    for (let k = 0; k < n - 1; k++) { const a = F(k), b = F(k + 1); iv.push((st.ang[k + 1] - st.ang[k]) / Math.max(1e-9, Math.hypot(b[0] - a[0], b[1] - a[1]))); }
    return st.S.map((_, k) => Math.abs(k === 0 ? iv[0] : k === n - 1 ? iv[n - 2] : (iv[k - 1] + iv[k]) / 2));
  }
  TT.RHO_MAX = 6;
  TT.seamMaps = function (strips, tooth) {
    if (!tooth.vary || !strips.length) return null;
    const tw = tooth.w, amt = tooth.varyAmt === undefined ? 2 : +tooth.varyAmt, S = strips[0].S, n = S.length, by = {};
    strips.forEach(st => [1, -1].forEach(sd => { if (!st.free[sd]) (by[st.seam[sd]] = by[st.seam[sd]] || []).push(edgeKg(st, sd)); }));
    const maps = {}, r = Math.max(1, Math.round(tw / 2 / (strips[0].L / (n - 1) || 1)));
    for (const j in by) {
      let rho = S.map((_, k) => Math.min(TT.RHO_MAX, 1 + amt * tw * Math.max(...by[j].map(a => a[k]))));
      for (let pass = 0; pass < 2; pass++) { // smooth over about one tooth
        const pre = [0]; rho.forEach((v, k) => pre.push(pre[k] + v));
        rho = rho.map((_, k) => { const a = Math.max(0, k - r), b = Math.min(n - 1, k + r); return (pre[b + 1] - pre[a]) / (b + 1 - a); });
      }
      const sig = [0];
      for (let k = 1; k < n; k++) sig.push(sig[k - 1] + (S[k] - S[k - 1]) * (rho[k] + rho[k - 1]) / 2);
      maps[j] = { S, sig, rho };
    }
    return maps;
  };
  const lerpAt = (X, Y, x) => { // Y at x, X increasing
    let lo = 0, hi = X.length - 1;
    if (x <= X[0]) return Y[0]; if (x >= X[hi]) return Y[hi];
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (X[mid] <= x) lo = mid; else hi = mid; }
    return Y[lo] + (Y[hi] - Y[lo]) * (x - X[lo]) / ((X[hi] - X[lo]) || 1);
  };
  TT.sOf = (map, sig) => lerpAt(map.sig, map.S, sig);
  TT.sigOf = (map, s) => lerpAt(map.S, map.sig, s);
  TT.rhoAt = (map, s) => lerpAt(map.S, map.rho, s);

  // one tooth on side sd (+1 / -1) of a strip of width w, cell k, as (s,t) points in increasing s.
  // map (optional): the seam's { S, sig, rho } from TT.seamMaps
  TT.toothST = function (tooth, w, sd, k, map) {
    const tw = tooth.w, g = sd < 0 && tooth.mode === 'rotate' ? -1 : 1, c = (sd > 0 ? k : k + 0.5) * tw;
    let pts;
    if (map) { const sc = 1 / TT.rhoAt(map, TT.sOf(map, c)); pts = tooth.pts.map(([x, y]) => [TT.sOf(map, c + g * x * tw), sd * (w / 2 + y * sc)]); }
    else pts = tooth.pts.map(([x, y]) => [c + g * x * tw, sd * (w / 2 + y)]);
    return g < 0 ? pts.reverse() : pts;
  };
  // cells k on side sd lying wholly within [s0, s1]
  TT.cells = function (tw, sd, s0, s1, map) {
    if (map) { s0 = TT.sigOf(map, s0); s1 = TT.sigOf(map, s1); }
    const off = sd > 0 ? 0 : 0.5, out = [];
    for (let k = Math.ceil(s0 / tw + 0.5 - off - 1e-9); (k + off + 0.5) * tw <= s1 + 1e-9; k++) out.push(k);
    return out;
  };

  // Do the teeth of the two strips at each seam fit? Where a tooth joins its strip (its root, the stretch of the edge
  // between leaving and returning to y = 0) the other strip must have none. Returns { ok, seams, overlaps:[{seam,s}] }.
  TT.checkFit = function (strips, tooth) {
    const maps = TT.seamMaps(strips, tooth), by = {}, overlaps = [];
    strips.forEach(st => [1, -1].forEach(sd => {
      if (st.free[sd]) return;
      const map = maps && maps[st.seam[sd]], roots = [];
      for (const k of TT.cells(tooth.w, sd, 0, st.L, map)) {
        const p = TT.toothST(tooth, st.w, sd, k, map), up = p.map(q => Math.abs(q[1]) - st.w / 2 > 1e-12);
        const i0 = up.indexOf(true), i1 = up.lastIndexOf(true);
        if (i0 > 0 && i1 < p.length - 1) roots.push([p[i0 - 1][0], p[i1 + 1][0]]);
      }
      (by[st.seam[sd]] = by[st.seam[sd]] || []).push(roots);
    }));
    let seams = 0;
    for (const j in by) {
      if (by[j].length !== 2) continue;
      seams++;
      const [A, B] = by[j]; let b = 0;
      for (const ra of A) {
        while (b < B.length && B[b][1] <= ra[0] + 1e-9) b++;
        if (b < B.length && B[b][0] < ra[1] - 1e-9) overlaps.push({ seam: +j, s: Math.max(ra[0], B[b][0]) });
      }
    }
    return { ok: !overlaps.length, seams, overlaps };
  };

  // (s,t) polyline -> points that follow the strip: break at every curve sample and at most tw/24 apart
  function densify(st, pts, closed, step) {
    const out = [], S = st.S, m = pts.length;
    for (let j = 0; j < (closed ? m : m - 1); j++) {
      const a = pts[j], b = pts[(j + 1) % m];
      out.push(a);
      const lo = Math.min(a[0], b[0]), hi = Math.max(a[0], b[0]), us = [];
      if (hi - lo > 1e-12) for (const s of S) if (s > lo + 1e-12 && s < hi - 1e-12) us.push((s - a[0]) / (b[0] - a[0]));
      const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step);
      for (let q = 1; q < n; q++) us.push(q / n);
      us.sort((x, y) => x - y).forEach(u => out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]));
    }
    if (!closed) out.push(pts[m - 1]);
    return out.filter((p, i) => !i || Math.abs(p[0] - out[i - 1][0]) + Math.abs(p[1] - out[i - 1][1]) > 1e-12);
  }
  TT.flat = (st, pts, closed, step) => densify(st, pts, closed, step).map(p => FTM.flatPt(st, p[0], p[1]));
  TT.space = (st, pts, closed, step) => densify(st, pts, closed, step).map(p => FTM.spacePt(st, p[0], p[1]));

  // edge of a piece on side sd over [s0, s1], in increasing s
  function edgeST(st, tooth, sd, s0, s1, map) {
    const t0 = sd * st.w / 2, out = [[s0, t0]];
    if (tooth.on && !st.free[sd]) for (const k of TT.cells(tooth.w, sd, s0, s1, map)) out.push(...TT.toothST(tooth, st.w, sd, k, map));
    out.push([s1, t0]);
    return out;
  }

  const rotp = (p, c, s) => [c * p[0] - s * p[1], s * p[0] + c * p[1]];

  // strips -> pieces. ctx = { splits:{edge:[m]} (split at s = m tw/2), tooth, layout:{key:{x,y,rot}}, labels }
  // Each piece also lists its teeth as closed (s,t) polygons (pc.teeth), for the 3D view.
  TT.makePieces = function (strips, ctx) {
    const tooth = ctx.tooth, tw = tooth.w, step = tw / 24, pieces = [], maps = TT.seamMaps(strips, tooth);
    const rul = ctx.rulings && ctx.rulings.on ? ctx.rulings : null;
    strips.forEach(st => {
      const mp = sd => maps && maps[st.seam[sd]] || null;
      const L = st.L, cuts = [...new Set(ctx.splits[st.edge] || [])].map(m => m * tw / 2).filter(s => s > 1e-9 && s < L - 1e-9).sort((a, b) => a - b);
      const bounds = [0, ...cuts, L];
      // each piece that is followed by a cut overlaps the next one: its plain (tooth-free) flap runs on past the cut
      const ov = bounds.map((b, q) => q > 0 && q < bounds.length - 1 ? Math.min(TT.OVERLAP, (bounds[q + 1] - b) / 2) : 0);
      for (let q = 0; q < bounds.length - 1; q++) {
        const s0 = bounds[q], s1 = bounds[q + 1], s1e = s1 + ov[q + 1], w2 = st.w / 2;
        const label = 'P' + (st.edge + 1) + (cuts.length ? String.fromCharCode(97 + q) : '');
        const outlineST = [...edgeST(st, tooth, 1, s0, s1, mp(1)), [s1e, w2], [s1e, -w2], ...edgeST(st, tooth, -1, s0, s1, mp(-1)).reverse()];
        const teeth = [];
        [1, -1].forEach(sd => { if (!st.free[sd]) TT.cells(tw, sd, s0, s1, mp(sd)).forEach(k => teeth.push(TT.toothST(tooth, st.w, sd, k, mp(sd)))); });
        const sv = densify(st, [[s0, 0], [s1e, 0]], false, step).map(p => p[0]);
        const A = sv.map(s => FTM.flatPt(st, s, w2)), B = sv.map(s => FTM.flatPt(st, s, -w2));
        const outline = TT.flat(st, outlineST, true, step);
        // local frame: chord along +x, centered on the bbox
        const n = sv.length, m0 = FTM.flatPt(st, s0, 0), m1 = FTM.flatPt(st, sv[n - 1], 0);
        const ang = -Math.atan2(m1[1] - m0[1], m1[0] - m0[0]), ca = Math.cos(ang), sa = Math.sin(ang);
        let lo = outline.map(p => rotp(p, ca, sa));
        const bb = FTM.bbox(lo), cx = (bb.x0 + bb.x1) / 2, cy = (bb.y0 + bb.y1) / 2;
        const tf = p => { const r = rotp(p, ca, sa); return [r[0] - cx, r[1] - cy]; };
        lo = lo.map(p => [p[0] - cx, p[1] - cy]);
        const local = { outline: lo, A: A.map(tf), B: B.map(tf), w: bb.w, h: bb.h };
        local.paths = [{ layer: 'CUT', closed: true, pts: lo }];
        if (q > 0) local.paths.push({ layer: 'OVERLAP', closed: false, pts: [tf(FTM.flatPt(st, s0 + ov[q], w2)), tf(FTM.flatPt(st, s0 + ov[q], -w2))] }); // where the previous piece's flap ends
        local.paths.push({ layer: 'CENTER', closed: false, pts: sv.map(s => tf(FTM.flatPt(st, s, 0))) }); // invisible center line, SVG only
        // rulings: lines of constant s, straight in space as well as in the flat. Scored they run edge to edge; cut they
        // are slits that stop short of both edges, so the piece stays in one part.
        if (rul) {
          const rs = Math.max(+rul.step || 0.25, (s1 - s0) / 600), f = rul.mode === 'cut' ? 0.8 : 1;
          for (let j = Math.floor(s0 / rs + 1e-9) + 1; j * rs < s1 - 1e-9; j++)
          { const [k, u] = FTM.at(st, j * rs); // k: the strip's normal curvature at this ruling (how sharply it bends here)
            local.paths.push({ layer: rul.mode === 'cut' ? 'SLIT' : 'SCORE', closed: false, k: st.kn[k] * (1 - u) + st.kn[k + 1] * u, pts: [tf(FTM.flatPt(st, j * rs, w2 * f)), tf(FTM.flatPt(st, j * rs, -w2 * f))] }); }
        }
        if (ctx.labels) local.paths.push(...FTM.labelPaths(label, local.A, local.B));
        const pc = {
          key: st.edge + ':' + Math.round(s0 / (tw / 2)), edge: st.edge, s0, s1, sv, id: pieces.length, label, teeth, local,
          xf: null, rails: {}, paths: local.paths.map(p => ({ layer: p.layer, closed: p.closed, k: p.k, pts: [] })), bbox: null,
        };
        pc.apply = function () {
          const { x, y, rot: r } = pc.xf, c = Math.cos(r), s = Math.sin(r);
          const tf = p => [c * p[0] - s * p[1] + x, s * p[0] + c * p[1] + y];
          pc.local.paths.forEach((p, i) => { pc.paths[i].pts = p.pts.map(tf); });
          pc.rails = { A: pc.local.A.map(tf), B: pc.local.B.map(tf) };
          pc.bbox = FTM.bbox(pc.paths[0].pts);
        };
        pc.toLocal = function (p) {
          const { x, y, rot: r } = pc.xf, c = Math.cos(-r), s = Math.sin(-r);
          return rotp([p[0] - x, p[1] - y], c, s);
        };
        pieces.push(pc);
      }
    });
    // default placement: stack, then apply any user placements
    const gap = pieces.length ? 0.3 * (pieces.reduce((s, p) => s + p.local.h, 0) / pieces.length) + 0.05 * Math.max(...pieces.map(p => p.local.w)) : 0;
    let yc = 0;
    for (const pc of pieces) {
      const def = { x: pc.local.w / 2, y: yc + pc.local.h / 2, rot: 0 };
      yc += pc.local.h + gap;
      pc.xf = Object.assign(def, ctx.layout[pc.key] || {});
      pc.apply();
    }
    return pieces;
  };
})();
