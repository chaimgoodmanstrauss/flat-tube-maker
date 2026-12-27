// Curve sampling, Bishop (rotation-minimizing) frame, tube sweep, strip (s,t) coordinates in space and in the flat.
window.FTM = window.FTM || {};
(function () {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = a => Math.hypot(a[0], a[1], a[2]);
  const norm = a => { const l = len(a); return l > 1e-300 ? mul(a, 1 / l) : [0, 0, 0]; };
  FTM.vec = { sub, add, mul, dot, cross, len, norm };

  // fx,fy,fz: functions of t.  Returns {ts, P, T} with n+1 samples.
  FTM.sampleCurve = function (fx, fy, fz, t0, t1, n) {
    const ev = t => [fx(t), fy(t), fz(t)];
    const h = (t1 - t0) * 1e-5 || 1e-6;
    const ts = [], P = [], T = [];
    let prevT = null;
    for (let i = 0; i <= n; i++) {
      const t = t0 + (t1 - t0) * i / n;
      const p = ev(t);
      if (!p.every(Number.isFinite)) throw new Error(`curve not finite at t=${t.toPrecision(4)}`);
      let d = sub(ev(t + h), ev(t - h));
      if (!d.every(Number.isFinite) || len(d) < 1e-12) d = prevT || [1, 0, 0];
      const tg = norm(d);
      ts.push(t); P.push(p); T.push(tg); prevT = tg;
    }
    return { ts, P, T };
  };

  // Double-reflection rotation-minimizing frame (Wang et al. 2008). U,V span the normal plane, T x U = V.
  FTM.bishopFrame = function (P, T) {
    const n = P.length;
    const t0 = T[0];
    const ax = [Math.abs(t0[0]), Math.abs(t0[1]), Math.abs(t0[2])];
    const k = ax[0] <= ax[1] && ax[0] <= ax[2] ? 0 : ax[1] <= ax[2] ? 1 : 2;
    const e = [0, 0, 0]; e[k] = 1;
    const u = norm(sub(e, mul(t0, dot(e, t0))));
    const U = [u], V = [cross(t0, u)];
    for (let i = 0; i < n - 1; i++) {
      const v1 = sub(P[i + 1], P[i]), c1 = dot(v1, v1);
      let r = U[i], tt = T[i];
      if (c1 > 1e-24) {
        r = sub(r, mul(v1, 2 / c1 * dot(v1, r)));
        tt = sub(tt, mul(v1, 2 / c1 * dot(v1, tt)));
      }
      const v2 = sub(T[i + 1], tt), c2 = dot(v2, v2);
      if (c2 > 1e-24) r = sub(r, mul(v2, 2 / c2 * dot(v2, r)));
      // re-orthonormalize against the tangent to stop drift
      r = norm(sub(r, mul(T[i + 1], dot(r, T[i + 1]))));
      U.push(r); V.push(cross(T[i + 1], r));
    }
    return { U, V };
  };

  // Jacobian of (t,u,v) -> P + uU + vV is d + a u + b v (d = P'.T, a = U'.T, b = V'.T). Returns, per sample, the
  // half-plane {a u + b v + c < 0} of cross-section points where the tube has negative volume sign (past the center
  // of curvature), oriented so that the sample's own sign convention is positive at the origin.
  FTM.negVolume = function (P, U, V) {
    const n = P.length, d = (A, i) => { const a = A[Math.max(0, i - 1)], b = A[Math.min(n - 1, i + 1)]; return mul(sub(b, a), 1 / (Math.min(n - 1, i + 1) - Math.max(0, i - 1) || 1)); };
    const raw = [];
    for (let i = 0; i < n; i++) {
      const N = cross(U[i], V[i]);
      raw.push({ c: dot(d(P, i), N), a: dot(d(U, i), N), b: dot(d(V, i), N) });
    }
    const cs = raw.map(r => r.c).sort((x, y) => x - y), sg = cs[cs.length >> 1] >= 0 ? 1 : -1;
    return raw.map(r => ({ a: r.a * sg, b: r.b * sg, c: r.c * sg }));
  };

  // Q[k][i] = P_i + x_k U_i + y_k V_i
  FTM.sweep = function (poly, P, U, V) {
    return poly.map(([x, y]) => P.map((p, i) => [
      p[0] + x * U[i][0] + y * V[i][0],
      p[1] + x * U[i][1] + y * V[i][1],
      p[2] + x * U[i][2] + y * V[i][2]]));
  };

  function polyArea(pts) {
    let s = 0;
    for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; s += p[0] * q[1] - q[0] * p[1]; }
    return s / 2;
  }
  FTM.polyArea = polyArea;


  // If a closed polygon crosses itself, return the outline of the union of its positive-winding regions
  // (largest outer loop; dominant orientation counts as positive). Otherwise returns the input unchanged.
  FTM.resolvePolygon = function (input) {
    const n0 = input.length;
    if (n0 < 4) return input;
    const bb = FTM.bbox(input), size = Math.max(bb.w, bb.h, 1e-9);
    let pts = input.map(p => p.slice());
    if (polyArea(pts) < 0) pts.reverse();
    const n = pts.length;
    const cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    // split every edge at proper crossings
    const split = pts.map(() => []);
    let any = false;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      const a = pts[i], b = pts[(i + 1) % n], c = pts[j], d = pts[(j + 1) % n];
      const d1 = cr(a, b, c), d2 = cr(a, b, d), d3 = cr(c, d, a), d4 = cr(c, d, b);
      if (d1 * d2 < 0 && d3 * d4 < 0) {
        const t = d3 / (d3 - d4), u = d1 / (d1 - d2);
        const p = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
        split[i].push([t, p]); split[j].push([u, p]); any = true;
      }
    }
    if (!any) return input;
    const key = p => Math.round(p[0] / size * 1e8) + ',' + Math.round(p[1] / size * 1e8);
    const verts = new Map(), P = [];
    const vid = p => { const k = key(p); if (!verts.has(k)) { verts.set(k, P.length); P.push(p); } return verts.get(k); };
    const edges = [];
    for (let i = 0; i < n; i++) {
      const seq = [pts[i], ...split[i].sort((x, y) => x[0] - y[0]).map(x => x[1]), pts[(i + 1) % n]];
      for (let k = 0; k < seq.length - 1; k++) {
        const u = vid(seq[k]), v = vid(seq[k + 1]);
        if (u !== v) edges.push([u, v]);
      }
    }
    const winding = q => { // nonzero winding number of the oriented input polygon about q
      let w = 0;
      for (let i = 0; i < n; i++) {
        const a = pts[i], b = pts[(i + 1) % n];
        if (a[1] <= q[1]) { if (b[1] > q[1] && cr(a, b, q) > 0) w++; }
        else if (b[1] <= q[1] && cr(a, b, q) < 0) w--;
      }
      return w;
    };
    const out = new Map();
    for (const [u, v] of edges) {
      const a = P[u], b = P[v], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const eps = Math.min(1e-6 * size, 0.05 * L), nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const wl = winding([m[0] + eps * nx, m[1] + eps * ny]), wr = winding([m[0] - eps * nx, m[1] - eps * ny]);
      if (wl > 0 && wr <= 0) { if (!out.has(u)) out.set(u, []); out.get(u).push(v); }
    }
    // chain kept edges into loops, turning as far right as possible at shared vertices
    const loops = [];
    for (const [s0, list0] of out) {
      while (list0.length) {
        const loop = [s0]; let prev = s0, cur = list0.pop();
        for (let guard = 0; cur !== s0 && guard < 100000; guard++) {
          loop.push(cur);
          const nxt = out.get(cur);
          if (!nxt || !nxt.length) break;
          const ang = v => { const ax = P[cur][0] - P[prev][0], ay = P[cur][1] - P[prev][1], bx = P[v][0] - P[cur][0], by = P[v][1] - P[cur][1]; return Math.atan2(ax * by - ay * bx, ax * bx + ay * by); };
          let best = 0; nxt.forEach((v, i) => { if (ang(v) < ang(nxt[best])) best = i; });
          prev = cur; cur = nxt.splice(best, 1)[0];
        }
        if (cur === s0 && loop.length >= 3) loops.push(loop.map(i => P[i]));
      }
    }
    if (!loops.length) return input;
    loops.sort((x, y) => Math.abs(polyArea(y)) - Math.abs(polyArea(x)));
    return loops[0].map(p => [p[0], p[1]]);
  };

  function cumLen(r) { const S = [0]; for (let i = 0; i < r.length - 1; i++) S.push(S[i] + len(sub(r[i + 1], r[i]))); return S; }

  // Strip coordinates. s = arclength along the center curve (shared by all strips), t = signed distance along the
  // ruling from the midpoint of the polygon edge. poly must be counter-clockwise in (U,V); strip i runs from vertex
  // i+1 (t = -w/2) to vertex i (t = +w/2), so S_i(s,-w_i/2) = S_(i+1)(s,+w_(i+1)/2) and n = ds x dt points outward.
  //   space: S_i(s,t) = P(s) + (c + t e).x U(s) + (c + t e).y V(s)
  //   flat:  F_i(s,t) = m(s) + t (cos ang(s), sin ang(s)), viewed from outside (n toward the viewer), s to the right
  // Rulings are straight in both, and t is true length along them, so teeth (|t| > w/2) extend the rulings.
  FTM.buildStrips = function (poly, P, T, U, V, closed) {
    const open = closed === false, n = P.length, m = poly.length, S = cumLen(P), strips = [], ne = open ? m - 1 : m;
    // curvature vector of the center curve, dT/ds
    const K = P.map((_, k) => { const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1); return mul(sub(T[b], T[a]), 1 / ((S[b] - S[a]) || 1)); });
    for (let i = 0; i < ne; i++) {
      const a = poly[i], b = poly[(i + 1) % m], w = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], e = [(a[0] - b[0]) / w, (a[1] - b[1]) / w];
      const R3 = k => add(mul(U[k], e[0]), mul(V[k], e[1])), M3 = k => add(P[k], add(mul(U[k], c[0]), mul(V[k], c[1])));
      // develop: carry the ruling (direction ang, midpoint m) from sample to sample, using the frame halfway between
      const ang = [Math.PI / 2], mm = [[0, 0]];
      for (let k = 0; k < n - 1; k++) {
        const r0 = R3(k), r1 = R3(k + 1), nr = cross(T[k], r0);
        const th = Math.atan2(dot(cross(r0, r1), nr), dot(r0, r1));
        const d = sub(M3(k + 1), M3(k)), tm = norm(add(T[k], T[k + 1])), rm = norm(add(r0, r1));
        const ds = dot(d, tm), dt = dot(d, rm), ph = ang[k] + th / 2;
        mm.push([mm[k][0] + ds * Math.sin(ph) + dt * Math.cos(ph), mm[k][1] - ds * Math.cos(ph) + dt * Math.sin(ph)]);
        ang.push(ang[k] + th);
      }
      // normal curvature of the strip along the curve: the part of dT/ds along the strip's normal n = T x ruling
      const kn = K.map((kv, k) => dot(kv, cross(T[k], R3(k))));
      // seam[+1] / seam[-1]: the profile vertex the + / - edge runs along (shared with the neighboring strip);
      // free[sd]: that edge is an end of an open profile, with no neighbor (and so no teeth)
      strips.push({ edge: i, w, c, e, S, L: S[n - 1], ang, m: mm, P, U, V, kn,
        seam: { 1: i, '-1': (i + 1) % m }, free: { 1: open && i === 0, '-1': open && i === ne - 1 } });
    }
    return strips;
  };

  // ---- the curve drawn in space: anchors joined by cubic Bezier segments ----
  // pts[k] = anchor; tan[k] = null (smooth: its tangent handles are worked out from its neighbors) or
  // { i: [dx,dy,dz], o: [dx,dy,dz] }, the handles toward the previous and the next anchor, relative to the anchor.
  // They may differ on the two sides (a corner); both zero is a sharp corner with straight segments (a polygonal path).
  FTM.drawnHandles = function (pts, tan) {
    const n = pts.length;
    return pts.map((p, k) => {
      const t = tan && tan[k];
      if (t) return { i: t.i, o: t.o };
      const a = pts[Math.max(0, k - 1)], b = pts[Math.min(n - 1, k + 1)], d = norm(sub(b, a));
      return { i: mul(d, -len(sub(p, a)) / 3), o: mul(d, len(sub(b, p)) / 3) };
    });
  };
  // n intervals along the drawn curve, every anchor a sample. Returns { ts, P, T, seg } (seg = segment of each sample).
  FTM.sampleDrawn = function (pts, tan, n) {
    const H = FTM.drawnHandles(pts, tan), N = pts.length - 1, segs = [];
    for (let k = 0; k < N; k++) {
      const b = [pts[k], add(pts[k], H[k].o), add(pts[k + 1], H[k + 1].i), pts[k + 1]];
      segs.push({ b, L: (len(sub(b[1], b[0])) + len(sub(b[2], b[1])) + len(sub(b[3], b[2])) + len(sub(b[3], b[0]))) / 2 });
    }
    const tot = segs.reduce((s, g) => s + g.L, 0) || 1;
    const bez = (b, u) => { const v = 1 - u; return [0, 1, 2].map(c => v * v * v * b[0][c] + 3 * v * v * u * b[1][c] + 3 * v * u * u * b[2][c] + u * u * u * b[3][c]); };
    const der = (b, u) => { // direction of travel; where the speed is zero (a handle of length zero) look a little way along
      const v = 1 - u, d = [0, 1, 2].map(c => 3 * v * v * (b[1][c] - b[0][c]) + 6 * v * u * (b[2][c] - b[1][c]) + 3 * u * u * (b[3][c] - b[2][c]));
      if (len(d) > 1e-9 * (len(sub(b[3], b[0])) + 1e-12)) return norm(d);
      return norm(u < 0.5 ? sub(bez(b, u + 1e-3), bez(b, u)) : sub(bez(b, u), bez(b, u - 1e-3)));
    };
    const ts = [], P = [], T = [], seg = [];
    segs.forEach((g, k) => {
      const m = Math.max(2, Math.round(n * g.L / tot));
      for (let j = k ? 1 : 0; j <= m; j++) {
        let t = der(g.b, j / m);
        if (j === m && k < N - 1) { const t2 = der(segs[k + 1].b, 0), av = add(t, t2); if (len(av) > 1e-6) t = norm(av); } // at an anchor: between the two sides
        ts.push(k + j / m); P.push(bez(g.b, j / m)); T.push(t); seg.push(Math.min(k, N - 1));
      }
    });
    if (!P.every(p => p.every(Number.isFinite))) throw new Error('the drawn curve is not finite');
    return { ts, P, T, seg };
  };

  function at(st, s) { // sample interval and fraction for arclength s (clamped)
    const S = st.S; let lo = 0, hi = S.length - 1;
    if (s <= S[0]) return [0, 0];
    if (s >= S[hi]) return [hi - 1, 1];
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (S[mid] <= s) lo = mid; else hi = mid; }
    return [lo, (s - S[lo]) / ((S[hi] - S[lo]) || 1)];
  }
  FTM.at = at;
  FTM.flatPt = function (st, s, t) {
    const [k, u] = at(st, s), a = st.ang[k] + (st.ang[k + 1] - st.ang[k]) * u;
    const m0 = st.m[k], m1 = st.m[k + 1];
    return [m0[0] + (m1[0] - m0[0]) * u + t * Math.cos(a), m0[1] + (m1[1] - m0[1]) * u + t * Math.sin(a)];
  };
  FTM.spacePt = function (st, s, t) {
    const [k, u] = at(st, s), x = st.c[0] + t * st.e[0], y = st.c[1] + t * st.e[1];
    const p = j => add(st.P[j], add(mul(st.U[j], x), mul(st.V[j], y)));
    return add(mul(p(k), 1 - u), mul(p(k + 1), u));
  };

  function bbox(pts) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
  }
  FTM.bbox = bbox;
})();
