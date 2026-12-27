// The app's own glyphs, on a 40 box with no stroke-width (the kit sets it: 1/15 of the box on a button).
window.FTM = window.FTM || {};
(function () {
  const G = p => `<svg viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const dot = (x, y, r = 3) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;
  const txt = (t, size = 15) => `<svg viewBox="0 0 40 40" aria-hidden="true"><text x="20" y="${20 + size * 0.36}" text-anchor="middle" font-size="${size}" font-weight="600" style="font-family:var(--cgs-font)" fill="currentColor">${t}</text></svg>`;
  const cube = face => { // a cube seen from a corner, one face filled
    const f = { top: 'M20 6l12 7-12 7-12-7z', front: 'M8 13l12 7v14l-12-7z', side: 'M32 13l-12 7v14l12-7z' };
    return G(`<path d="${f[face]}" fill="currentColor" fill-opacity=".45" stroke="none"/><path d="M20 6l12 7v14l-12 7-12-7V13z"/><path d="M8 13l12 7 12-7M20 20v14"/>`);
  };
  const strip = 'M5 14c9-5 21-5 30 0v12c-9-5-21-5-30 0z';
  const tooth = 'M4 27h9v-5l-4-4V9h22v9l-4 4v5h9';
  FTM.glyphs = {
    G, txt,
    add: G(dot(14, 26, 4) + '<path d="M27 7v12M21 13h12"/>'),
    move: G(dot(20, 20, 3.5) + '<path d="M20 5v8M20 27v8M5 20h8M27 20h8M16.5 8.5L20 5l3.5 3.5M16.5 31.5L20 35l3.5-3.5M8.5 16.5L5 20l3.5 3.5M31.5 16.5L35 20l-3.5 3.5"/>'),
    del: G(dot(14, 26, 4) + '<path d="M22 8l10 10M32 8L22 18"/>'),
    rotate: G('<path d="M32 20a12 12 0 1 1-4.5-9.4"/><path d="M28 4v7h-7"/>' + dot(20, 20, 2.2)),
    homothety: G('<path d="M30 22a10 10 0 1 1-4-8"/><path d="M27 8v6h-6"/><path d="M22 18l13-13M35 5h-6M35 5v6"/>'),
    scale: G('<rect x="6" y="20" width="14" height="14"/><path d="M20 20L34 6M34 6h-8M34 6v8"/>'),
    star: G('<path d="M20 5l4.4 9.6 10.4 1.2-7.7 7.1 2.1 10.3L20 28l-9.2 5.2 2.1-10.3-7.7-7.1 10.4-1.2z"/>'),
    segment: G('<path d="M8 30L32 10"/>' + dot(8, 30) + dot(32, 10)),
    open: G('<path d="M30 9H12v22h18"/>' + dot(30, 9) + dot(30, 31)),
    formula: `<svg viewBox="0 0 40 40" aria-hidden="true"><text x="20" y="26" text-anchor="middle" font-size="17" font-style="italic" font-weight="600" style="font-family:var(--cgs-font)" fill="currentColor">f(t)</text></svg>`,
    draw: G('<path d="M7 33l3-9L27 7l6 6-17 17z"/><path d="M23 11l6 6"/>'),
    fromFormula: G('<path d="M5 28c5-16 9-16 13-6"/><path d="M22 20h10M28 15l5 5-5 5"/>' + dot(5, 28, 2.4) + dot(18, 22, 2.4)),
    top: cube('top'), front: cube('front'), side: cube('side'),
    snap: G('<path d="M27 9a12 12 0 1 0 5 7"/>' + dot(31, 12, 3.4)),
    toothTube: G('<ellipse cx="20" cy="20" rx="14" ry="9"/><path d="M14 12.4v-5h5v4.7M22 28.9v5h5v-5.6"/>'),
    curvature: G('<path d="M4 30c8-22 24-22 32 0"/><circle cx="20" cy="24" r="10" stroke-dasharray="3 3.4"/>'),
    teethOn: G(`<path d="${tooth}"/><path d="M4 33h32"/>`),
    vary: G('<path d="M3 27h3v-9h8v9h3v-6h5v6h3v-4h3v4h2v-2h2v2h3"/>'),
    dovetail: G(`<path d="${tooth}"/>`),
    reset: G('<path d="M8 20a12 12 0 1 0 4-9"/><path d="M11 4v7h7"/>'),
    glide: G('<path d="M4 15h32M4 25h32"/><path d="M10 15V6l7 4.5"/><path d="M24 25v9l7-4.5"/>'),
    rotateMap: G('<path d="M4 15h32M4 25h32"/><path d="M10 15V6l7 4.5"/><path d="M31 25v9l-7-4.5"/>'),
    arrow: G('<path d="M11 6v24l6.5-5.5 4 9 4-1.8-4-9H30z"/>'),
    split: G(`<path d="${strip}"/><path d="M20 4v32" stroke-dasharray="4 4"/>`),
    heal: G(`<path d="${strip}"/><path d="M15 16l10 8M25 16l-10 8"/>`),
    restack: G('<rect x="7" y="6" width="26" height="7" rx="1.5"/><rect x="7" y="16.5" width="26" height="7" rx="1.5"/><rect x="7" y="27" width="26" height="7" rx="1.5"/>'),
    turnL: G('<path d="M9 22a11 11 0 1 0 5-9.2"/><path d="M13 5v8h8"/>'),
    turnR: G('<path d="M31 22a11 11 0 1 1-5-9.2"/><path d="M27 5v8h-8"/>'),
    rulings: G(`<path d="${strip}"/><path d="M12 11.5v12M20 10.2v12M28 11.5v12"/>`),
    score: G('<path d="M20 5v30" stroke-dasharray="1 6"/>'),
    slit: G('<path d="M20 9v22"/><path d="M12 5h16M12 35h16" stroke-opacity=".45"/>'),
    labels: G(`<path d="${strip}"/>`) .replace('</svg>', '<text x="20" y="24.5" text-anchor="middle" font-size="11" font-weight="700" stroke="none" fill="currentColor" style="font-family:var(--cgs-font)">P1</text></svg>'),
    clear: G('<path d="M10 5h13l7 7v23H10z"/><path d="M23 5v7h7"/><path d="M20 18v10M15 23h10"/>'),
    // a curve's own picture: the curve seen as the 3D view first shows it
    curve(P) {
      const cy = Math.cos(-0.7), sy = Math.sin(-0.7), cp = Math.cos(0.55), sp = Math.sin(0.55);
      const q = P.map(p => { const x1 = cy * p[0] - sy * p[1], y1 = sy * p[0] + cy * p[1]; return [x1, -(sp * y1 + cp * p[2])]; });
      const b = FTM.bbox(q), k = 30 / Math.max(b.w, b.h, 1e-9), ox = 20 - (b.x0 + b.x1) / 2 * k, oy = 20 - (b.y0 + b.y1) / 2 * k;
      return G('<path d="' + q.map((p, i) => (i ? 'L' : 'M') + (p[0] * k + ox).toFixed(1) + ' ' + (p[1] * k + oy).toFixed(1)).join('') + '"/>');
    },
  };
})();
