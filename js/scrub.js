// A formula field whose numbers are changed in place. Resting on a number puts a box round it; dragging it sideways
// or turning the wheel over it changes it (Shift: ten times finer). A click anywhere in the field edits the text.
//   FTM.Scrub(el, { get() -> string, set(string), snap(make, value, radius) -> value | null })
// snap (optional) is asked, while a number is being changed, for a nearby value to jump to (make(v) = the field's
// text with v in place of the number).
window.FTM = window.FTM || {};
(function () {
  // the numbers in a formula: [{ a, b }] (b exclusive); a leading minus belongs to the number when it is a sign
  function numbers(str) {
    const out = [], re = /(\d+\.?\d*|\.\d+)/g;
    let m;
    while ((m = re.exec(str))) {
      let a = m.index; const b = a + m[0].length;
      if (/atan$/i.test(str.slice(0, a))) continue; // the 2 of atan2
      let j = a - 1; while (j >= 0 && str[j] === ' ') j--;
      if (j >= 0 && (str[j] === '-' || str[j] === '−')) {
        let q = j - 1; while (q >= 0 && str[q] === ' ') q--;
        if (q < 0 || '(,+-*/^'.includes(str[q])) a = j;
      }
      out.push({ a, b });
    }
    return out;
  }
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const val = t => parseFloat(t.replace('−', '-').replace(/\s+/g, ''));
  const decimals = t => Math.min(3, (t.split('.')[1] || '').length);

  FTM.Scrub = function (el, opt) {
    let live = null;   // the number being changed: { i, str, tok, v0, d, x0, acc }
    let editing = false, wheelT = 0;
    el.classList.add('scrub');

    function render() {
      if (editing) return;
      const str = opt.get(), toks = numbers(str);
      let h = '', at = 0;
      toks.forEach((t, i) => { h += esc(str.slice(at, t.a)) + `<span class="num${live && live.i === i ? ' on' + (live.snapped ? ' snapped' : '') : ''}" data-i="${i}">${esc(str.slice(t.a, t.b))}</span>`; at = t.b; });
      el.innerHTML = h + esc(str.slice(at)) + '&nbsp;';
    }
    function begin(i) {
      const str = opt.get(), tok = numbers(str)[i];
      if (!tok) return null;
      const text = str.slice(tok.a, tok.b);
      return { i, str, tok, v0: val(text), d: decimals(text), acc: 0 };
    }
    function apply(L, steps, fine) {
      const d = L.d + (fine ? 1 : 0), step = Math.pow(10, -L.d) * (fine ? 0.1 : 1);
      const fmt = v => { let t = v.toFixed(Math.max(d, 0)); if (+t === 0) t = t.replace('-', ''); return t; };
      const make = v => L.str.slice(0, L.tok.a) + (typeof v === 'string' ? v : fmt(v)) + L.str.slice(L.tok.b);
      let v = L.v0 + steps * step, out = fmt(v);
      L.snapped = false;
      if (opt.snap) {
        const sv = opt.snap(v => make(String(v)), v, 1.5 * step);
        if (sv !== null && sv !== undefined) { out = String(+sv.toFixed(8)); L.snapped = true; }
      }
      opt.set(make(out)); render();
    }

    el.addEventListener('pointerdown', e => {
      if (editing || e.button !== 0) return;
      const n = e.target.closest('.num');
      live = n ? begin(+n.dataset.i) : null;
      if (live) { live.x0 = e.clientX; live.moved = false; }
      el._down = [e.clientX, e.clientY];
      el.setPointerCapture(e.pointerId); e.preventDefault();
    });
    el.addEventListener('pointermove', e => {
      if (!live || live.x0 === undefined) return;
      const dx = e.clientX - live.x0;
      if (!live.moved && Math.abs(dx) < 4) return;
      live.moved = true;
      apply(live, Math.round(dx / 6), e.shiftKey);
    });
    const up = e => {
      const L = live, moved = L && L.moved;
      if (L && L.x0 !== undefined) { live = null; render(); }
      if (e.type === 'pointerup' && !moved && el._down) startEdit();
      el._down = null;
    };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', e => {
      const n = e.target.closest && e.target.closest('.num');
      if (editing || !n) return;
      e.preventDefault();
      if (!live || live.i !== +n.dataset.i || live.x0 !== undefined) { live = begin(+n.dataset.i); if (!live) return; }
      live.acc -= e.deltaY;
      const steps = Math.trunc(live.acc / 30);
      if (steps !== live.steps) { live.steps = steps; apply(live, steps, e.shiftKey); }
      clearTimeout(wheelT); wheelT = setTimeout(() => { if (live && live.x0 === undefined) { live = null; render(); } }, 700);
    }, { passive: false });

    function startEdit() {
      editing = true;
      const inp = document.createElement('input');
      inp.value = opt.get(); inp.spellcheck = false; inp.autocomplete = 'off'; inp.className = 'scrubedit';
      el.innerHTML = ''; el.appendChild(inp); inp.focus();
      const done = keep => { if (!editing) return; editing = false; if (keep) opt.set(inp.value); render(); };
      inp.addEventListener('input', () => opt.set(inp.value));
      inp.addEventListener('blur', () => done(true));
      const before = opt.get();
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') inp.blur(); else if (e.key === 'Escape') { inp.value = before; opt.set(before); inp.blur(); } e.stopPropagation(); });
    }

    render();
    return { render, el };
  };
  FTM.Scrub.numbers = numbers;
})();
